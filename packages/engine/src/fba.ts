import type { Highs, Model as HModel } from "highs";
import type { ModelData } from "./types";

type HighsLike = Highs;

const OPT = 7; // highs.constants.modelStatus.optimal
const INFEAS = 8;

export interface LpResult {
  status: "optimal" | "infeasible" | "error";
  objective: number;
  x: Float64Array;
}

/**
 * Persistent HiGHS LP over the iMB155 stoichiometric matrix:  S v = 0,  lb <= v <= ub.
 * Bounds and objective are mutable; the simplex basis is retained between solves (warm start).
 */
export class FbaLp {
  readonly n: number;
  readonly m: number;
  private model: HModel;
  private lb: Float64Array;
  private ub: Float64Array;
  private cost: Float64Array;
  private highs: HighsLike;

  constructor(highs: HighsLike, readonly data: ModelData, sense: "max" | "min" = "max") {
    this.highs = highs;
    const rx = data.reactions;
    const n = (this.n = rx.length);
    const metIdx = new Map(data.metabolites.map((m, i) => [m.id, i]));
    const m = (this.m = data.metabolites.length);
    const starts = new Int32Array(n + 1);
    const idx: number[] = [];
    const val: number[] = [];
    rx.forEach((r, j) => {
      for (const [met, c] of Object.entries(r.s)) {
        const i = metIdx.get(met);
        if (i === undefined) throw new Error(`unknown metabolite ${met} in ${r.id}`);
        idx.push(i);
        val.push(c);
      }
      starts[j + 1] = idx.length;
    });
    this.lb = Float64Array.from(rx.map((r) => r.lb));
    this.ub = Float64Array.from(rx.map((r) => r.ub));
    this.cost = new Float64Array(n);
    const obj = rx.findIndex((r) => r.id === data.objective);
    this.cost[obj] = 1;
    this.model = highs.createModel({
      numCols: n,
      numRows: m,
      sense: sense === "max" ? highs.constants.objectiveSense.maximize : highs.constants.objectiveSense.minimize,
      colCost: this.cost,
      colLower: this.lb,
      colUpper: this.ub,
      rowLower: new Float64Array(m),
      rowUpper: new Float64Array(m),
      matrix: {
        format: "csc",
        numRows: m,
        numCols: n,
        starts,
        indices: Int32Array.from(idx),
        values: Float64Array.from(val),
      },
    }) as unknown as HModel;
    this.model.options.set({ output_flag: false, presolve: "on" });
  }

  setBounds(lb: ArrayLike<number>, ub: ArrayLike<number>) {
    for (let j = 0; j < this.n; j++) {
      if (lb[j] !== this.lb[j] || ub[j] !== this.ub[j]) {
        this.lb[j] = lb[j];
        this.ub[j] = ub[j];
        this.model.changeColBounds(j, lb[j], ub[j]);
      }
    }
  }

  setBound(j: number, lo: number, hi: number) {
    if (lo !== this.lb[j] || hi !== this.ub[j]) {
      this.lb[j] = lo;
      this.ub[j] = hi;
      this.model.changeColBounds(j, lo, hi);
    }
  }

  setObjective(c: ArrayLike<number> | Map<number, number>) {
    const next = new Float64Array(this.n);
    if (c instanceof Map) c.forEach((v, k) => (next[k] = v));
    else for (let j = 0; j < this.n; j++) next[j] = c[j];
    for (let j = 0; j < this.n; j++) {
      if (next[j] !== this.cost[j]) {
        this.cost[j] = next[j];
        this.model.changeColCost(j, next[j]);
      }
    }
  }

  solve(): LpResult {
    this.model.run();
    const st = this.model.getModelStatus();
    if (st === OPT) {
      const sol = this.model.getSolution();
      return { status: "optimal", objective: this.model.getObjectiveValue(), x: Float64Array.from(sol.colValue) };
    }
    return { status: st === INFEAS || st === 9 ? "infeasible" : "error", objective: NaN, x: new Float64Array(this.n) };
  }

  dispose() {
    this.model.dispose();
  }
}

/**
 * Parsimonious FBA helper: minimise total |flux| with objective fixed at >= frac * optimum.
 * Reversible reactions are split v = f - r, f,r >= 0.
 */
export class PfbaLp {
  private model: HModel;
  readonly n: number;
  private lb: Float64Array;
  private ub: Float64Array;
  private objRow: number;
  private objJ: number;
  private inf: number;

  constructor(highs: HighsLike, readonly data: ModelData) {
    const rx = data.reactions;
    const n = (this.n = rx.length);
    this.inf = highs.infinity;
    const metIdx = new Map(data.metabolites.map((m, i) => [m.id, i]));
    const m = data.metabolites.length;
    this.objJ = rx.findIndex((r) => r.id === data.objective);
    this.objRow = m; // extra row: v_obj >= target
    const starts = new Int32Array(2 * n + 1);
    const idx: number[] = [];
    const val: number[] = [];
    for (let k = 0; k < 2; k++) {
      rx.forEach((r, j) => {
        for (const [met, c] of Object.entries(r.s)) {
          idx.push(metIdx.get(met)!);
          val.push(k === 0 ? c : -c);
        }
        if (j === this.objJ) {
          idx.push(this.objRow);
          val.push(k === 0 ? 1 : -1);
        }
        starts[k * n + j + 1] = idx.length;
      });
    }
    this.lb = new Float64Array(2 * n);
    this.ub = new Float64Array(2 * n);
    this.model = highs.createModel({
      numCols: 2 * n,
      numRows: m + 1,
      sense: highs.constants.objectiveSense.minimize,
      // tiny deterministic per-reaction weights break ties between alternate minimum-flux optima
      colCost: Float64Array.from({ length: 2 * n }, (_, i) => 1 + 1e-6 * (((i % n) * 2654435761) % 1000) / 1000),
      colLower: this.lb,
      colUpper: this.ub,
      rowLower: new Float64Array(m + 1),
      rowUpper: Float64Array.from({ length: m + 1 }, (_, i) => (i < m ? 0 : highs.infinity)),
      matrix: {
        format: "csc",
        numRows: m + 1,
        numCols: 2 * n,
        starts,
        indices: Int32Array.from(idx),
        values: Float64Array.from(val),
      },
    }) as unknown as HModel;
    this.model.options.set({ output_flag: false, presolve: "on" });
  }

  solve(lb: ArrayLike<number>, ub: ArrayLike<number>, target: number): LpResult {
    const n = this.n;
    for (let j = 0; j < n; j++) {
      const lo = lb[j];
      const hi = ub[j];
      let fl: number, fu: number, rl: number, ru: number;
      if (lo >= 0) {
        fl = lo; fu = hi; rl = 0; ru = 0;
      } else if (hi <= 0) {
        fl = 0; fu = 0; rl = -hi; ru = -lo;
      } else {
        fl = 0; fu = hi; rl = 0; ru = -lo;
      }
      if (fl !== this.lb[j] || fu !== this.ub[j]) {
        this.lb[j] = fl; this.ub[j] = fu;
        this.model.changeColBounds(j, fl, fu);
      }
      if (rl !== this.lb[n + j] || ru !== this.ub[n + j]) {
        this.lb[n + j] = rl; this.ub[n + j] = ru;
        this.model.changeColBounds(n + j, rl, ru);
      }
    }
    this.model.changeRowBounds(this.objRow, target, this.inf);
    this.model.run();
    const st = this.model.getModelStatus();
    if (st !== OPT) return { status: st === INFEAS ? "infeasible" : "error", objective: NaN, x: new Float64Array(n) };
    const c = this.model.getSolution().colValue;
    const x = new Float64Array(n);
    for (let j = 0; j < n; j++) x[j] = c[j] - c[n + j];
    return { status: "optimal", objective: this.model.getObjectiveValue(), x };
  }

  dispose() {
    this.model.dispose();
  }
}
