"""Exact (rational) Farkas / weak-duality certificates that a knockout set forces biomass flux <= 0,
plus Lean 4 emission and verification.

Pipeline: (1) float LP with HiGHS -> optimal basis (or dual ray if infeasible); (2) exact dual y from the basis
over Q (python-flint); (3) exact weak-duality bound checked in Fractions; (4) integer-scaled certificate
emitted as a Lean file that imports Syn3a.Farkas and is checked by the Lean kernel (`decide`)."""
from __future__ import annotations

import hashlib
import json
import re
import shutil
import subprocess
from dataclasses import dataclass
from fractions import Fraction
from math import lcm
from pathlib import Path

import flint
import highspy
import numpy as np

from .engine import Engine, empty_perturbation

LEAN_DIR = Path(__file__).resolve().parents[2] / "lean"


def q(x: float) -> Fraction:
    return Fraction(repr(float(x)))


def fq(x: Fraction):
    return flint.fmpq(x.numerator, x.denominator)


@dataclass
class Certificate:
    genes: list[str]
    lethal: bool
    kind: str  # "farkas-dual" | "infeasible-farkas" | "none"
    t: int
    y: dict[int, Fraction]  # metabolite row -> exact multiplier
    bound: Fraction | None
    max_biomass: Fraction | None
    lo: list[Fraction]
    hi: list[Fraction]
    message: str


def _exact_bound(eng: Engine, y: dict[int, Fraction], t: int, lo, hi):
    """bound = sum_j max_{v_j in [lo_j,hi_j]} d_j v_j with d = t e_obj - S^T y   (exact)"""
    n = eng.n
    d = [Fraction(0)] * n
    d[eng.obj_j] += t
    for j, r in enumerate(eng.rx):
        acc = Fraction(0)
        for met, c in r["s"].items():
            i = eng.lp.met_index[met]
            yi = y.get(i)
            if yi:
                acc += q(c) * yi
        d[j] -= acc
    total = Fraction(0)
    for j in range(n):
        if d[j] > 0:
            total += d[j] * hi[j]
        elif d[j] < 0:
            total += d[j] * lo[j]
    return total, d


def _sparsify(eng: Engine, y: dict[int, Fraction], t: int, lo, hi) -> dict[int, Fraction]:
    """greedily drop multipliers while the exact weak-duality bound stays valid (smaller Lean certificate)"""
    need = (lambda b: b <= 0) if t > 0 else (lambda b: b < 0)
    cur = dict(y)
    for i in sorted(cur, key=lambda k: abs(cur[k])):
        trial = {k: v for k, v in cur.items() if k != i}
        b, _ = _exact_bound(eng, trial, t, lo, hi)
        if need(b):
            cur = trial
    return cur


def _basis_duals(eng: Engine) -> dict[int, Fraction] | None:
    h = eng.lp.h
    basis = h.getBasis()
    m, n = eng.lp.m, eng.n
    B = highspy.HighsBasisStatus
    rows_eq: list[list[tuple[int, Fraction]]] = []  # each basic var -> equation sum_i coef*y_i = rhs
    rhs: list[Fraction] = []
    for j in range(n):
        if basis.col_status[j] == B.kBasic:
            eq = [(eng.lp.met_index[met], q(c)) for met, c in eng.rx[j]["s"].items()]
            rows_eq.append(eq)
            rhs.append(Fraction(1 if j == eng.obj_j else 0))
    for i in range(m):
        if basis.row_status[i] == B.kBasic:
            rows_eq.append([(i, Fraction(1))])
            rhs.append(Fraction(0))
    if len(rows_eq) != m:
        return None
    M = flint.fmpq_mat(m, m)
    for k, eq in enumerate(rows_eq):
        for i, c in eq:
            M[k, i] = fq(c)
    b = flint.fmpq_mat(m, 1, [fq(r) for r in rhs])
    try:
        y = M.solve(b)
    except Exception:
        return None
    out = {}
    for i in range(m):
        v = y[i, 0]
        if v != 0:
            out[i] = Fraction(int(v.p), int(v.q))
    return out


def _rationalize_ray(eng: Engine, ray: np.ndarray, lo, hi):
    for sign in (1, -1):
        for den in (10**3, 10**4, 10**6, 10**8, 10**10):
            y = {}
            for i, v in enumerate(ray):
                if abs(v) > 1e-9:
                    f = Fraction(float(sign * v)).limit_denominator(den)
                    if f:
                        y[i] = f
            bound, _ = _exact_bound(eng, y, 0, lo, hi)
            if bound < 0:
                return y, bound
    return None, None


def make_certificate(eng: Engine, genes: list[str]) -> Certificate:
    mm, gl, unknown = eng.resolve_knockouts(genes)
    if unknown:
        raise ValueError(f"unknown gene(s): {', '.join(unknown)}")
    names = sorted(g["mm"] for g in gl)
    lb, ub = eng.ko_bounds(mm)
    lo = [q(x) for x in lb]
    hi = [q(x) for x in ub]
    eng.lp.set_bounds(lb, ub)
    h = eng.lp.h
    st, obj, x = eng.lp.solve()
    if st == "optimal":
        if obj > 1e-7:
            return Certificate(names, False, "none", 1, {}, None, Fraction(obj).limit_denominator(10**9), lo, hi,
                               f"not lethal: maximum biomass flux is {obj:.6g} /h ({obj / eng.ref_growth:.1%} of wild type)")
        y = _basis_duals(eng)
        if y is None:
            return Certificate(names, True, "none", 1, {}, None, Fraction(0), lo, hi, "could not extract an exact basis (degenerate); no certificate")
        bound, _ = _exact_bound(eng, y, 1, lo, hi)
        if bound > 0:
            return Certificate(names, True, "none", 1, {}, bound, None, lo, hi,
                               f"exact dual bound {float(bound):.3g} > 0: float optimum was not exactly zero; no certificate")
        y = _sparsify(eng, y, 1, lo, hi)
        bound, _ = _exact_bound(eng, y, 1, lo, hi)
        return Certificate(names, True, "farkas-dual", 1, y, bound, bound, lo, hi,
                           "exact dual solution y found: biomass <= 0 for every feasible flux")
    # infeasible: Farkas ray
    _status, has, ray = h.getDualRay()
    if has:
        y, bound = _rationalize_ray(eng, np.array(ray), lo, hi)
        if y is not None:
            y = _sparsify(eng, y, 0, lo, hi)
            bound, _ = _exact_bound(eng, y, 0, lo, hi)
            return Certificate(names, True, "infeasible-farkas", 0, y, bound, None, lo, hi,
                               "the knockout makes the model infeasible (e.g. forced maintenance flux cannot be met): Farkas witness found")
    return Certificate(names, True, "none", 0, {}, None, None, lo, hi, "infeasible, but no exact Farkas witness could be extracted")


# ----------------------------------------------------------------------------- Lean emission
def emit_lean(eng: Engine, cert: Certificate, name: str) -> tuple[str, dict]:
    """integer-scaled certificate restricted to the support rows/columns"""
    rows_used = sorted(cert.y)
    mets = [m["id"] for m in eng.model["metabolites"]]
    cols = {eng.obj_j}
    row_entries: dict[int, dict[int, Fraction]] = {i: {} for i in rows_used}
    for j, r in enumerate(eng.rx):
        for met, c in r["s"].items():
            i = eng.lp.met_index[met]
            if i in row_entries:
                row_entries[i][j] = q(c)
                cols.add(j)
    cols_sorted = sorted(cols)
    cidx = {j: k for k, j in enumerate(cols_sorted)}
    n = len(cols_sorted)
    L = 1
    for j in cols_sorted:
        L = lcm(L, cert.lo[j].denominator, cert.hi[j].denominator)
    # row scaling
    rscale = {}
    for i in rows_used:
        s = 1
        for c in row_entries[i].values():
            s = lcm(s, c.denominator)
        rscale[i] = s
    yp = {i: cert.y[i] / rscale[i] for i in rows_used}  # multiplier for the scaled row
    D = 1
    for v in yp.values():
        D = lcm(D, v.denominator)
    t_int = D * cert.t
    y_int = {i: int(yp[i] * D) for i in rows_used}
    rows_int = []
    rows_sparse = []
    for i in rows_used:
        row = [0] * n
        sp = []
        for j, c in sorted(row_entries[i].items()):
            row[cidx[j]] = int(c * rscale[i])
            sp.append((cidx[j], int(c * rscale[i])))
        rows_int.append(row)
        rows_sparse.append(sp)
    lo_int = [int(cert.lo[j] * L) for j in cols_sorted]
    hi_int = [int(cert.hi[j] * L) for j in cols_sorted]
    # python-side integer check mirroring Lean's `check`
    d = [t_int if k == cidx[eng.obj_j] else 0 for k in range(n)]
    for r, i in zip(rows_int, rows_used):
        for k in range(n):
            d[k] -= y_int[i] * r[k]
    bsum = sum((d[k] * hi_int[k] if d[k] >= 0 else d[k] * lo_int[k]) for k in range(n))
    ok = bsum <= 0 if t_int > 0 else bsum <= -1
    lits = lambda xs: "[" + ", ".join(str(x) for x in xs) + "]"
    ko_comment = ", ".join(cert.genes)
    rx_names = ", ".join(eng.rx[j]["id"] for j in cols_sorted)
    met_names = ", ".join(mets[i] for i in rows_used)
    digest = hashlib.sha256(json.dumps([rows_int, lo_int, hi_int, t_int, [y_int[i] for i in rows_used]]).encode()).hexdigest()[:12]
    src = f"""import Syn3a.Farkas
open Syn3a

set_option maxHeartbeats 4000000
set_option maxRecDepth 100000

/-!
# Lethality certificate for knockout set {{{ko_comment}}} (model iMB155)

Scaling: flux `v_j = w_j / (L * N)` with `L = {L}`; rows are the mass-balance equations of the metabolites
`{met_names}` multiplied by integer row scales; columns are the reactions
`{rx_names}`
(column order = this list; the objective column is `{eng.rx[eng.obj_j]['id']}`). Reactions disabled by the
knockout (GPR evaluates to false) have bounds `[0, 0]`. Dropping all other mass-balance rows only enlarges
the feasible set, so the bound below also holds for the full network.
Certificate kind: {cert.kind}; exact weak-duality bound (scaled) = {bsum}.
-/

noncomputable section

/-- mass-balance rows as sparse `(column, coefficient)` lists -/
def sparseRows : List (List (Nat × Int)) :=
  [{(',' + chr(10) + '   ').join('[' + ', '.join(f'({a}, {b})' for a, b in sp) + ']' for sp in rows_sparse)}]

def net : Net :=
  {{ n := {n}
   , rows := sparseRows.map (densify {n})
   , lo := ({lits(lo_int)} : List Int)
   , hi := ({lits(hi_int)} : List Int)
   , obj := {cidx[eng.obj_j]} }}

def cert : Cert := {{ t := {t_int}, y := ({lits([y_int[i] for i in rows_used])} : List Int) }}

/-- the kernel evaluates the dual bound exactly (no compiled code, no `native_decide`) -/
theorem cert_ok : check net cert = true := by decide +kernel

/-- every flux satisfying the (scaled) mass balances and bounds has non-positive biomass flux -/
theorem biomass_flux_le_zero (w : List Int) (N : Int) (h : Feasible net w N) :
    dot (unit net.n net.obj) w ≤ 0 := sound net cert cert_ok w N h

end

#print axioms biomass_flux_le_zero
"""
    info = {"name": name, "rows": len(rows_used), "cols": n, "scaledBound": str(bsum), "pythonCheck": ok, "digest": digest}
    return src, info


def lean_available() -> str | None:
    if shutil.which("lake") is None or not LEAN_DIR.exists():
        return None
    try:
        out = subprocess.run(["lake", "env", "lean", "--version"], cwd=LEAN_DIR, capture_output=True, text=True, timeout=60)
        if out.returncode == 0:
            return out.stdout.strip().splitlines()[0]
    except Exception:
        pass
    return None


def run_lean(src: str, name: str, timeout: int = 300) -> tuple[bool, str]:
    LEAN_DIR.joinpath("Certs").mkdir(exist_ok=True)
    f = LEAN_DIR / "Certs" / f"{name}.lean"
    f.write_text(src)
    subprocess.run(["lake", "build", "Syn3a"], cwd=LEAN_DIR, capture_output=True, text=True, timeout=timeout)
    p = subprocess.run(["lake", "env", "lean", f"Certs/{name}.lean"], cwd=LEAN_DIR, capture_output=True, text=True, timeout=timeout)
    return p.returncode == 0 and "error" not in p.stdout.lower(), (p.stdout + p.stderr).strip()


def prove_mcs_lean(eng: Engine, genes: list[str]) -> dict:
    cert = make_certificate(eng, genes)
    base = {"genes": cert.genes, "lethal": cert.lethal}
    if cert.kind == "none":
        return {**base, "certificate": "none", "leanSource": "", "verified": None, "checker": "none",
                "message": cert.message, "bound": "n/a"}
    name = "Cert_" + hashlib.sha256(",".join(cert.genes).encode()).hexdigest()[:10]
    src, info = emit_lean(eng, cert, name)
    ver = lean_available()
    if not info["pythonCheck"]:
        return {**base, "certificate": "none", "leanSource": src, "verified": None, "checker": "python-fractions",
                "message": "internal error: scaled integer certificate failed the Python check", "bound": info["scaledBound"]}
    if ver is None:
        return {**base, "certificate": cert.kind, "leanSource": src, "verified": None,
                "checker": "python-fractions (Lean toolchain not found)",
                "message": cert.message + " Exact rational check passed in Python; Lean toolchain unavailable, certificate not kernel-checked.",
                "bound": info["scaledBound"]}
    ok, log = run_lean(src, name)
    return {**base, "certificate": cert.kind, "leanSource": src, "verified": ok, "checker": ver,
            "message": (cert.message + " " + ("Lean kernel accepted the certificate." if ok else "Lean REJECTED the certificate:\n" + log[-600:])),
            "bound": f"scaled weak-duality bound = {info['scaledBound']} (<= {'0' if cert.t else '-1'} required)", "leanLog": log[-1500:]}
