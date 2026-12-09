"""Exact minimal cut set (synthetic lethality) search by lazy hitting-set dualization.

Lethal(K): max biomass flux under the gene knockout set K is ~0 (<= LETHAL_ABS).
Lethality is monotone in K, so minimal cut sets = minimal hitting sets of the family
  { genes(support(v)) : v viable flux vector }  (Berge / Haus-Klamt-Stephen duality).
We enumerate them lazily: at each node K (non-lethal) an LP returns a viable flux vector v; any cut set
C ⊇ K must knock out at least one reaction active in v, i.e. contain a gene occurring in the GPR of an
active reaction of v. Branching on exactly those genes (depth <= max_card) is therefore exhaustive, and
every lethal leaf is verified minimal by LP (all one-smaller subsets non-lethal). No heuristics decide
completeness; the support-minimising pFBA vector only keeps the branching factor small.
"""
from __future__ import annotations

import time
from itertools import combinations
from typing import Callable

import numpy as np

from .engine import Engine, gpr_active

LETHAL_ABS = 1e-7


def gpr_genes(node, out: set[str] | None = None) -> set[str]:
    out = set() if out is None else out
    if node is None:
        return out
    if isinstance(node, str):
        out.add(node)
    else:
        for k in node[1:]:
            gpr_genes(k, out)
    return out


class McsSolver:
    def __init__(self, eng: Engine):
        self.eng = eng
        self.cache: dict[frozenset, tuple[bool, np.ndarray | None]] = {}
        self.lp_solves = 0
        self.rx_genes = [gpr_genes(r["gpr"]) for r in eng.rx]

    def lethal(self, ko: frozenset) -> bool:
        return self._eval(ko)[0]

    def _eval(self, ko: frozenset):
        hit = self.cache.get(ko)
        if hit is not None:
            return hit
        self.lp_solves += 1
        growth, x = self.eng.growth_with_ko(set(ko))
        if x is None or growth <= LETHAL_ABS:
            res = (True, None)
        else:
            res = (False, x)
        self.cache[ko] = res
        return res

    def sparse_viable(self, ko: frozenset) -> np.ndarray:
        """a viable flux vector with minimal total |flux| (small support => small branching)"""
        eng = self.eng
        lb, ub = eng.ko_bounds(set(ko))
        if eng._pfba is None:
            from .fba import PfbaLp

            eng._pfba = PfbaLp(eng.model)
        target = max(LETHAL_ABS * 10, 1e-3 * eng.ref_growth)
        st, _, v = eng._pfba.solve(lb, ub, target)
        self.lp_solves += 1
        return v if st == "optimal" else self._eval(ko)[1]

    def single_lethal(self) -> list[str]:
        return [g for g in self.eng.model["genes"] if self.lethal(frozenset([g]))]

    def search(self, max_card: int, candidates: set[str], deadline: float | None = None,
               progress: Callable[[int], None] | None = None) -> list[frozenset]:
        found: list[frozenset] = []
        visited: set[frozenset] = set()
        eng = self.eng

        def kill_set(K: frozenset, v: np.ndarray) -> list[str]:
            gs: set[str] = set()
            for j in np.nonzero(np.abs(v) > 1e-9)[0]:
                if eng.rx[j]["gpr"] is not None:
                    gs |= self.rx_genes[j]
            return sorted((gs & candidates) - K)

        def rec(K: frozenset):
            if K in visited:
                return
            visited.add(K)
            if deadline is not None and time.time() > deadline:
                raise TimeoutError
            if any(f <= K for f in found):
                return
            lethal, _ = self._eval(K)
            if lethal:
                if K and all(not self.lethal(K - {g}) for g in K):
                    found.append(K)
                    if progress:
                        progress(len(found))
                return
            if len(K) >= max_card:
                return
            v = self.sparse_viable(K)
            for g in kill_set(K, v):
                rec(K | {g})

        rec(frozenset())
        return found


def find_minimal_cut_sets(eng: Engine, max_card: int = 3, target_pathway: str | None = None,
                          time_limit: float | None = None, progress=None) -> dict:
    if not 1 <= max_card <= 6:
        raise ValueError("max_cardinality must be between 1 and 6")
    t0 = time.time()
    s = McsSolver(eng)
    singles = s.single_lethal()
    cands = set(eng.model["genes"]) - set(singles)
    note = None
    if target_pathway:
        pw = next((p for p in eng.pathways if p["id"] == target_pathway.lower() or p["name"].lower() == target_pathway.lower()), None)
        if pw is None:
            raise ValueError(f"unknown pathway {target_pathway}")
        cands &= set(pw["genes"])
        note = f"candidate genes restricted to pathway '{pw['name']}' ({len(cands)} non-essential genes)"
    exact = True
    try:
        sets = s.search(max_card, cands, deadline=(t0 + time_limit) if time_limit else None, progress=progress)
    except TimeoutError:
        sets, exact = [], False
        note = (note or "") + " time limit reached: result incomplete"
    out_sets = sorted(
        ({"genes": sorted(k), "size": len(k), "verified": True} for k in sets),
        key=lambda d: (d["size"], d["genes"]),
    )
    return {
        "maxCardinality": max_card,
        "sets": out_sets,
        "singleEssential": singles,
        "lpSolves": s.lp_solves,
        "seconds": time.time() - t0,
        "exact": exact,
        "note": note,
        "candidateGenes": len(cands),
    }


def brute_force_mcs(eng: Engine, max_card: int, candidates: set[str]) -> list[frozenset]:
    """reference enumerator for tests"""
    s = McsSolver(eng)
    found: list[frozenset] = []
    for k in range(2, max_card + 1):
        for comb in combinations(sorted(candidates), k):
            K = frozenset(comb)
            if any(f <= K for f in found):
                continue
            if s.lethal(K):
                found.append(K)
    return found
