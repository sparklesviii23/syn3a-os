"""Persistent HiGHS LPs over the iMB155 stoichiometric matrix (S v = 0, lb <= v <= ub)."""
from __future__ import annotations

import highspy
import numpy as np

INF = highspy.kHighsInf


class FbaLp:
    def __init__(self, model: dict, sense: str = "max"):
        rx = model["reactions"]
        self.n = len(rx)
        self.met_index = {m["id"]: i for i, m in enumerate(model["metabolites"])}
        self.m = len(self.met_index)
        self.obj_j = next(j for j, r in enumerate(rx) if r["id"] == model["objective"])
        lp = highspy.HighsLp()
        lp.num_col_, lp.num_row_ = self.n, self.m
        self.cost = np.zeros(self.n)
        self.cost[self.obj_j] = 1.0
        lp.col_cost_ = self.cost.copy()
        self.lb = np.array([r["lb"] for r in rx], float)
        self.ub = np.array([r["ub"] for r in rx], float)
        lp.col_lower_, lp.col_upper_ = self.lb.copy(), self.ub.copy()
        lp.row_lower_ = np.zeros(self.m)
        lp.row_upper_ = np.zeros(self.m)
        start, idx, val = [0], [], []
        for r in rx:
            for k, c in r["s"].items():
                idx.append(self.met_index[k])
                val.append(c)
            start.append(len(idx))
        lp.a_matrix_.format_ = highspy.MatrixFormat.kColwise
        lp.a_matrix_.start_ = np.array(start, np.int32)
        lp.a_matrix_.index_ = np.array(idx, np.int32)
        lp.a_matrix_.value_ = np.array(val)
        lp.sense_ = highspy.ObjSense.kMaximize if sense == "max" else highspy.ObjSense.kMinimize
        self.h = highspy.Highs()
        self.h.setOptionValue("output_flag", False)
        self.h.passModel(lp)

    def set_bounds(self, lb, ub):
        diff = np.nonzero((lb != self.lb) | (ub != self.ub))[0]
        for j in diff:
            self.h.changeColBounds(int(j), float(lb[j]), float(ub[j]))
        self.lb = np.array(lb, float)
        self.ub = np.array(ub, float)

    def set_objective(self, c: dict[int, float]):
        new = np.zeros(self.n)
        for j, v in c.items():
            new[j] = v
        for j in np.nonzero(new != self.cost)[0]:
            self.h.changeColCost(int(j), float(new[j]))
        self.cost = new

    def solve(self):
        self.h.run()
        st = self.h.getModelStatus()
        if st == highspy.HighsModelStatus.kOptimal:
            x = np.array(self.h.getSolution().col_value)
            return "optimal", float(self.h.getInfo().objective_function_value), x
        if st in (highspy.HighsModelStatus.kInfeasible, highspy.HighsModelStatus.kUnboundedOrInfeasible):
            return "infeasible", float("nan"), np.zeros(self.n)
        return "error", float("nan"), np.zeros(self.n)


class PfbaLp:
    """min sum(f + r)  s.t. S(f - r) = 0, v_obj >= target; reversible reactions split."""

    def __init__(self, model: dict):
        rx = model["reactions"]
        n = self.n = len(rx)
        met = {m["id"]: i for i, m in enumerate(model["metabolites"])}
        m = len(met)
        self.obj_j = next(j for j, r in enumerate(rx) if r["id"] == model["objective"])
        lp = highspy.HighsLp()
        lp.num_col_, lp.num_row_ = 2 * n, m + 1
        # tiny deterministic per-reaction weights break ties between alternate minimum-flux optima
        lp.col_cost_ = np.array([1 + 1e-6 * ((((i % n) * 2654435761) % 1000) / 1000) for i in range(2 * n)])
        lp.col_lower_ = np.zeros(2 * n)
        lp.col_upper_ = np.zeros(2 * n)
        lp.row_lower_ = np.zeros(m + 1)
        up = np.zeros(m + 1)
        up[m] = INF
        lp.row_upper_ = up
        start, idx, val = [0], [], []
        for k in range(2):
            for j, r in enumerate(rx):
                for mm, c in r["s"].items():
                    idx.append(met[mm])
                    val.append(c if k == 0 else -c)
                if j == self.obj_j:
                    idx.append(m)
                    val.append(1.0 if k == 0 else -1.0)
                start.append(len(idx))
        lp.a_matrix_.format_ = highspy.MatrixFormat.kColwise
        lp.a_matrix_.start_ = np.array(start, np.int32)
        lp.a_matrix_.index_ = np.array(idx, np.int32)
        lp.a_matrix_.value_ = np.array(val)
        lp.sense_ = highspy.ObjSense.kMinimize
        self.h = highspy.Highs()
        self.h.setOptionValue("output_flag", False)
        self.h.passModel(lp)
        self.m = m

    def solve(self, lb, ub, target):
        n = self.n
        for j in range(n):
            lo, hi = lb[j], ub[j]
            if lo >= 0:
                f = (lo, hi); r = (0.0, 0.0)
            elif hi <= 0:
                f = (0.0, 0.0); r = (-hi, -lo)
            else:
                f = (0.0, hi); r = (0.0, -lo)
            self.h.changeColBounds(j, f[0], f[1])
            self.h.changeColBounds(n + j, r[0], r[1])
        self.h.changeRowBounds(self.m, target, INF)
        self.h.run()
        if self.h.getModelStatus() != highspy.HighsModelStatus.kOptimal:
            return "infeasible", float("nan"), np.zeros(n)
        c = np.array(self.h.getSolution().col_value)
        return "optimal", float(self.h.getInfo().objective_function_value), c[:n] - c[n:]
