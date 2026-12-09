"""Python port of the TS engine (packages/engine/src/engine.ts): same semantics, same numbers."""
from __future__ import annotations

import math
from typing import Iterable

import numpy as np

from .data import Bundle
from .fba import FbaLp, PfbaLp

MODULE_OF_CATEGORY = {
    "Translation": "translation",
    "Ribosome biogenesis": "translation",
    "Transcription": "transcription",
    "DNA replication": "replication",
    "Cell division": "division",
    "Chromosome segregation": "division",
    "Protein export": "proteostasis",
    "Protein folding": "proteostasis",
}
GROWTH_CRITICAL_MODULES = ["translation", "transcription", "proteostasis"]
LETHAL_RATIO = 0.01


def module_of_gene(g: dict) -> str | None:
    if g["type"] in ("tRNA", "rRNA"):
        return "translation"
    return MODULE_OF_CATEGORY.get(g["category"])


def gpr_active(node, ko: set[str]) -> bool:
    if node is None:
        return True
    if isinstance(node, str):
        return node not in ko
    op, *kids = node
    return all(gpr_active(k, ko) for k in kids) if op == "and" else any(gpr_active(k, ko) for k in kids)


def gpr_capacity(node, rel) -> float:
    if node is None:
        return 1.0
    if isinstance(node, str):
        return max(0.0, rel(node))
    op, *kids = node
    vals = [gpr_capacity(k, rel) for k in kids]
    return min(vals) if op == "and" else sum(vals) / len(vals)


def gpr_string(node) -> str:
    if node is None:
        return ""
    if isinstance(node, str):
        return node
    op, *kids = node
    return "(" + f" {op} ".join(gpr_string(k) for k in kids) + ")"


def empty_perturbation() -> dict:
    return {"knockouts": [], "media": {}, "stimulate": {}}


class Engine:
    def __init__(self, bundle: Bundle):
        self.bundle = bundle
        self.model = bundle.model
        self.genes = bundle.genes
        self.pathways = bundle.pathways
        self.media = bundle.media
        self.rx = self.model["reactions"]
        self.rxn_index = {r["id"]: j for j, r in enumerate(self.rx)}
        self.n = len(self.rx)
        self.gene_by_any: dict[str, dict] = {}
        for g in self.genes:
            self.gene_by_any[g["mm"].lower()] = g
            self.gene_by_any[g["locus"].lower()] = g
            if g["symbol"]:
                self.gene_by_any[g["symbol"].lower()] = g
        self.gene_by_mm = {g["mm"]: g for g in self.genes}
        self.lp = FbaLp(self.model)
        self.obj_j = self.lp.obj_j
        self.base_lb = np.array([r["lb"] for r in self.rx], float)
        self.base_ub = np.array([r["ub"] for r in self.rx], float)
        self._pfba = None
        self.ref_v = np.zeros(self.n)
        wt = self.solve_bounds(self.base_lb, self.base_ub, {}, True)
        self.ref_growth: float = wt[1]
        self.ref_v: np.ndarray = wt[2]
        self.ref_atp: float = self.atp_production(self.ref_v)
        self.atp_coef = np.array([r["s"].get("atp_c", 0.0) for r in self.rx])
        self.pathway_rx = {p["id"]: [self.rxn_index[r] for r in p["reactions"]] for p in self.pathways}
        self.ref_pathway_flux = {pid: float(np.abs(self.ref_v[idx]).sum()) for pid, idx in self.pathway_rx.items()}

    # ---------------------------------------------------------------- resolvers
    def resolve_gene(self, gid: str) -> dict | None:
        return self.gene_by_any.get(gid.strip().lower())

    def resolve_knockouts(self, ids: Iterable[str]):
        mm: set[str] = set()
        genes: list[dict] = []
        unknown: list[str] = []
        for i in ids:
            g = self.resolve_gene(i)
            if g is None:
                unknown.append(i)
            else:
                mm.add(g["mm"])
                genes.append(g)
        return mm, genes, unknown

    def resolve_target(self, key: str) -> list[int]:
        if key in self.rxn_index:
            return [self.rxn_index[key]]
        k = key.strip().lower()
        for p in self.pathways:
            if p["id"] == k or p["name"].lower() == k:
                return [self.rxn_index[r] for r in p["reactions"]]
        return []

    def exchange_for(self, compound: str) -> int | None:
        c = compound[2:] if compound.startswith("M_") else compound
        for cand in (f"EX_{c}", f"EX_{c}_e", c):
            j = self.rxn_index.get(cand)
            if j is not None and self.rx[j]["id"].startswith("EX_"):
                return j
        return None

    # ---------------------------------------------------------------- bounds
    def disabled_reactions(self, ko_mm: set[str]) -> list[int]:
        if not ko_mm:
            return []
        return [j for j, r in enumerate(self.rx) if r["gpr"] is not None and not gpr_active(r["gpr"], ko_mm)]

    def build_bounds(self, p: dict, ko_mm: set[str]):
        lb, ub = self.base_lb.copy(), self.base_ub.copy()
        disabled = self.disabled_reactions(ko_mm)
        for j in disabled:
            lb[j] = ub[j] = 0.0
        for compound, uptake in p.get("media", {}).items():
            j = self.exchange_for(compound)
            if j is None:
                continue
            lb[j] = -max(0.0, uptake)
            if ub[j] < 0:
                ub[j] = 0.0
        return lb, ub, disabled

    def apply_stimulation(self, lb, ub, stim: dict, scale_up: float):
        """throttles (<1) always apply in full; up-regulation (>1) is a forced minimum flux scaled by scale_up in [0,1]"""
        for key, mult in stim.items():
            m = 1 + (mult - 1) * scale_up if mult > 1 else mult
            for j in self.resolve_target(key):
                v = self.ref_v[j]
                if abs(v) < 1e-9:
                    continue
                if m < 1:
                    if v > 0:
                        ub[j] = min(ub[j], m * v)
                    else:
                        lb[j] = max(lb[j], m * v)
                elif m > 1:
                    if v > 0:
                        lb[j] = max(lb[j], min(ub[j], m * v))
                    else:
                        ub[j] = min(ub[j], max(lb[j], m * v))

    def solve_bounds(self, lb0, ub0, stim: dict, canonical: bool = True):
        """max growth for given bounds + stimulation. Forced up-regulation the nutrients cannot support is backed off by
        bisection to the largest feasible fraction `scale`. Fluxes are canonicalised with pFBA. -> (status, growth, v, scale)"""
        has_up = any(m > 1 for m in stim.values())

        def attempt(scale_up):
            l, u = np.array(lb0, float), np.array(ub0, float)
            if stim:
                self.apply_stimulation(l, u, stim, scale_up)
            self.lp.set_bounds(l, u)
            st, _, x = self.lp.solve()
            return st, x, l, u

        a = attempt(1.0)
        scale = 1.0
        if a[0] != "optimal" and has_up:
            scale = 0.0
            best = attempt(0.0)
            if best[0] == "optimal":
                lo, hi = 0.0, 1.0
                for _ in range(8):
                    mid = (lo + hi) / 2
                    t = attempt(mid)
                    if t[0] == "optimal":
                        best, lo, scale = t, mid, mid
                    else:
                        hi = mid
            a = best
        if a[0] != "optimal":
            return a[0], 0.0, np.zeros(self.n), scale
        growth = float(a[1][self.obj_j])
        v = a[1]
        if canonical and growth > 1e-9:
            if self._pfba is None:
                self._pfba = PfbaLp(self.model)
            st2, _, pv = self._pfba.solve(a[2], a[3], growth * (1 - 1e-9) - 1e-12)
            if st2 == "optimal":
                v = pv
        return "optimal", growth, v, scale

    def _solve_raw(self, p: dict):
        mm, _, _ = self.resolve_knockouts(p.get("knockouts", []))
        lb, ub, _ = self.build_bounds(p, mm)
        st, growth, v, scale = self.solve_bounds(lb, ub, p.get("stimulate", {}), True)
        return growth, v, st, scale

    def atp_production(self, v: np.ndarray) -> float:
        total = 0.0
        for j, r in enumerate(self.rx):
            c = r["s"].get("atp_c")
            if c:
                total += max(0.0, c * v[j])
        return total

    # ---------------------------------------------------------------- steady state
    def steady(self, p: dict | None = None, include_fluxes: bool = True) -> dict:
        p = p or empty_perturbation()
        mm, genes, unknown = self.resolve_knockouts(p.get("knockouts", []))
        if unknown:
            raise ValueError(f"unknown gene(s): {', '.join(unknown)}")
        _, _, disabled = self.build_bounds(p, mm)
        mods = sorted({module_of_gene(g) for g in genes if module_of_gene(g)})
        blocked = [m for m in mods if m in GROWTH_CRITICAL_MODULES]
        growth, v, status, scale = self._solve_raw(p)
        if status != "optimal":
            growth = 0.0
        if blocked:
            growth = 0.0
        unmodeled = [g["locus"] for g in genes if not g["in_imb155"] and not module_of_gene(g)]
        ratio = growth / self.ref_growth if self.ref_growth else 0.0
        atp = self.atp_production(v) if status == "optimal" else 0.0
        fluxes = {}
        if include_fluxes and not blocked:
            fluxes = {self.rx[j]["id"]: float(v[j]) for j in np.nonzero(np.abs(v) > 1e-9)[0]}
        return {
            "status": status,
            "growth": float(growth),
            "growthRatio": float(ratio),
            "doublingTimeH": (math.log(2) / growth) if growth > 1e-9 else None,
            "viable": bool(ratio >= LETHAL_RATIO),
            "blockedModules": blocked,
            "atpProduction": float(atp),
            "atpSupplyRatio": float(min(1.5, atp / self.ref_atp)) if self.ref_atp else 0.0,
            "fluxes": fluxes,
            "disabledReactions": [self.rx[j]["id"] for j in disabled],
            "knockouts": [g["mm"] for g in genes],
            "unmodeled": unmodeled,
            "stimulationScale": scale,
        }

    def pfba(self, p: dict | None = None, frac: float = 1.0) -> dict:
        p = p or empty_perturbation()
        mm, _, _ = self.resolve_knockouts(p.get("knockouts", []))
        lb, ub, _ = self.build_bounds(p, mm)
        if p.get("stimulate"):
            self.apply_stimulation(lb, ub, p["stimulate"], 1.0)
        self.lp.set_bounds(lb, ub)
        st, _, x = self.lp.solve()
        if st != "optimal":
            return {"growth": 0.0, "fluxes": {}, "totalFlux": 0.0}
        if self._pfba is None:
            self._pfba = PfbaLp(self.model)
        st2, obj, v = self._pfba.solve(lb, ub, frac * x[self.obj_j] - 1e-9)
        fluxes = {self.rx[j]["id"]: float(v[j]) for j in np.nonzero(np.abs(v) > 1e-9)[0]}
        return {"growth": float(v[self.obj_j]), "fluxes": fluxes, "totalFlux": float(obj)}

    def fva(self, p: dict | None = None, frac: float = 0.9, rxns: list[str] | None = None) -> dict:
        p = p or empty_perturbation()
        mm, _, _ = self.resolve_knockouts(p.get("knockouts", []))
        lb, ub, _ = self.build_bounds(p, mm)
        self.lp.set_bounds(lb, ub)
        st, opt, x = self.lp.solve()
        if st != "optimal":
            return {}
        lb2 = lb.copy()
        lb2[self.obj_j] = max(lb[self.obj_j], frac * x[self.obj_j] - 1e-9)
        self.lp.set_bounds(lb2, ub)
        out = {}
        for rid in rxns or [r["id"] for r in self.rx]:
            j = self.rxn_index.get(rid)
            if j is None:
                continue
            self.lp.set_objective({j: 1.0})
            s1, hi, _ = self.lp.solve()
            self.lp.set_objective({j: -1.0})
            s2, lo, _ = self.lp.solve()
            out[rid] = [(-lo if s2 == "optimal" else float("nan")), (hi if s1 == "optimal" else float("nan"))]
        self.lp.set_objective({self.obj_j: 1.0})
        return out

    def single_knockouts(self) -> dict[str, float]:
        return {g: self.steady({"knockouts": [g], "media": {}, "stimulate": {}}, include_fluxes=False)["growthRatio"] for g in self.model["genes"]}

    # ---------------------------------------------------------------- low-level for MCS / certificates
    def ko_bounds(self, ko_mm: set[str]):
        lb, ub, _ = self.build_bounds(empty_perturbation(), ko_mm)
        return lb, ub

    def growth_with_ko(self, ko_mm: set[str]):
        lb, ub = self.ko_bounds(ko_mm)
        self.lp.set_bounds(lb, ub)
        st, _, x = self.lp.solve()
        if st != "optimal":
            return 0.0, None
        return float(x[self.obj_j]), x
