import type { Highs } from "highs";
import { FbaLp, PfbaLp } from "./fba";
import { gprActive } from "./gpr";
import type {
  GeneRecord,
  MediaRecord,
  ModelData,
  PathwayRecord,
  Perturbation,
  SteadyState,
} from "./types";
import { emptyPerturbation } from "./types";

export interface DataBundle {
  model: ModelData;
  genes: GeneRecord[];
  pathways: PathwayRecord[];
  media: MediaRecord[];
}

/**
 * Functional-category -> machinery module. iMB155 only covers 155 metabolic genes; the remaining
 * genes are mapped to coarse machinery modules. A knocked-out gene in a *critical* module blocks it
 * (modelling assumption, not measured): translation / transcription / proteostasis block growth,
 * replication blocks division, division blocks septation.
 */
export const MODULE_OF_CATEGORY: Record<string, string> = {
  Translation: "translation",
  "Ribosome biogenesis": "translation",
  Transcription: "transcription",
  "DNA replication": "replication",
  "Cell division": "division",
  "Chromosome segregation": "division",
  "Protein export": "proteostasis",
  "Protein folding": "proteostasis",
};
export const GROWTH_CRITICAL_MODULES = ["translation", "transcription", "proteostasis"];

export function moduleOfGene(g: GeneRecord): string | null {
  if (g.type === "tRNA" || g.type === "rRNA") return "translation";
  return MODULE_OF_CATEGORY[g.category] ?? null;
}

const LETHAL_RATIO = 0.01;

export class Engine {
  readonly model: ModelData;
  readonly genes: GeneRecord[];
  readonly pathways: PathwayRecord[];
  readonly media: MediaRecord[];
  readonly rxnIndex = new Map<string, number>();
  readonly geneByAny = new Map<string, GeneRecord>();
  readonly lp: FbaLp;
  private pfbaLp?: PfbaLp;
  private highs: Highs;
  /** wild-type reference solution */
  ref: { growth: number; v: Float64Array; atpProd: number };

  constructor(highs: Highs, data: DataBundle) {
    this.highs = highs;
    this.model = data.model;
    this.genes = data.genes;
    this.pathways = data.pathways;
    this.media = data.media;
    data.model.reactions.forEach((r, i) => this.rxnIndex.set(r.id, i));
    for (const g of data.genes) {
      this.geneByAny.set(g.mm.toLowerCase(), g);
      this.geneByAny.set(g.locus.toLowerCase(), g);
      if (g.symbol) this.geneByAny.set(g.symbol.toLowerCase(), g);
    }
    this.lp = new FbaLp(highs, data.model);
    this.ref = { growth: 0, v: new Float64Array(data.model.reactions.length), atpProd: 0 };
    const wt = this.solveBounds(data.model.reactions.map((r) => r.lb), data.model.reactions.map((r) => r.ub), {}, true);
    this.ref = { growth: wt.growth, v: wt.v, atpProd: this.atpProduction(wt.v) };
  }

  dispose() {
    this.lp.dispose();
    this.pfbaLp?.dispose();
  }

  // ------------------------------------------------------------------ resolvers
  resolveGene(id: string): GeneRecord | undefined {
    return this.geneByAny.get(id.trim().toLowerCase());
  }

  resolveKnockouts(ids: string[]): { mm: Set<string>; genes: GeneRecord[]; unknown: string[] } {
    const mm = new Set<string>();
    const genes: GeneRecord[] = [];
    const unknown: string[] = [];
    for (const id of ids) {
      const g = this.resolveGene(id);
      if (!g) unknown.push(id);
      else {
        mm.add(g.mm);
        genes.push(g);
      }
    }
    return { mm, genes, unknown };
  }

  /** reaction indices targeted by a pathway id/name or reaction id */
  resolveTarget(key: string): number[] {
    const direct = this.rxnIndex.get(key);
    if (direct !== undefined) return [direct];
    const k = key.trim().toLowerCase();
    const pw = this.pathways.find((p) => p.id === k || p.name.toLowerCase() === k);
    if (pw) return pw.reactions.map((r) => this.rxnIndex.get(r)!).filter((j) => j !== undefined);
    return [];
  }

  exchangeFor(compound: string): number | undefined {
    const c = compound.replace(/^M_/, "");
    for (const cand of [`EX_${c}`, `EX_${c}_e`, c]) {
      const j = this.rxnIndex.get(cand);
      if (j !== undefined && this.model.reactions[j].id.startsWith("EX_")) return j;
    }
    return undefined;
  }

  // ------------------------------------------------------------------ bounds
  buildBounds(p: Perturbation, koMM: Set<string>) {
    const rx = this.model.reactions;
    const n = rx.length;
    const lb = Float64Array.from(rx.map((r) => r.lb));
    const ub = Float64Array.from(rx.map((r) => r.ub));
    const disabled: string[] = [];
    if (koMM.size) {
      rx.forEach((r, j) => {
        if (r.gpr && !gprActive(r.gpr, koMM)) {
          lb[j] = 0;
          ub[j] = 0;
          disabled.push(r.id);
        }
      });
    }
    for (const [compound, uptake] of Object.entries(p.media)) {
      const j = this.exchangeFor(compound);
      if (j === undefined) continue;
      lb[j] = -Math.max(0, uptake);
      if (ub[j] < 0) ub[j] = 0;
    }
    return { lb, ub, disabled, n };
  }

  /** throttles (<1) always apply in full; upregulation (>1) is a forced minimum flux scaled by `scaleUp` in [0,1] */
  applyStimulation(lb: Float64Array, ub: Float64Array, stim: Record<string, number>, scaleUp: number) {
    for (const [key, mult] of Object.entries(stim)) {
      const m = mult > 1 ? 1 + (mult - 1) * scaleUp : mult;
      for (const j of this.resolveTarget(key)) {
        const v = this.ref.v[j] ?? 0;
        if (Math.abs(v) < 1e-9) continue;
        if (m < 1) {
          if (v > 0) ub[j] = Math.min(ub[j], m * v);
          else lb[j] = Math.max(lb[j], m * v);
        } else if (m > 1) {
          if (v > 0) lb[j] = Math.max(lb[j], Math.min(ub[j], m * v));
          else ub[j] = Math.min(ub[j], Math.max(lb[j], m * v));
        }
      }
    }
  }

  /**
   * Solve max growth for given bounds + stimulation. Forced upregulation that the nutrients cannot support is backed off
   * by bisection to the largest feasible fraction (`scale`, 1 = fully applied, 0 = none). Fluxes are canonicalised with
   * pFBA (minimum total |flux| at the optimal growth) so alternate optima never make displayed fluxes jump.
   */
  solveBounds(lb0: ArrayLike<number>, ub0: ArrayLike<number>, stim: Record<string, number>, canonical = true) {
    const objJ = this.rxnIndex.get(this.model.objective)!;
    const hasUp = Object.values(stim).some((m) => m > 1);
    const attempt = (scaleUp: number) => {
      const l = Float64Array.from(lb0);
      const u = Float64Array.from(ub0);
      if (Object.keys(stim).length) this.applyStimulation(l, u, stim, scaleUp);
      this.lp.setBounds(l, u);
      return { r: this.lp.solve(), l, u };
    };
    let a = attempt(1);
    let scale = 1;
    if (a.r.status !== "optimal" && hasUp) {
      scale = 0;
      let best = attempt(0);
      if (best.r.status === "optimal") {
        let lo = 0, hi = 1;
        for (let i = 0; i < 8; i++) {
          const mid = (lo + hi) / 2;
          const t = attempt(mid);
          if (t.r.status === "optimal") { best = t; lo = mid; scale = mid; } else hi = mid;
        }
      }
      a = best;
    }
    if (a.r.status !== "optimal") {
      return { status: a.r.status, growth: 0, v: new Float64Array(this.model.reactions.length), scale };
    }
    const growth = a.r.x[objJ];
    let v = a.r.x;
    if (canonical && growth > 1e-9) {
      this.pfbaLp ??= new PfbaLp(this.highs, this.model);
      const p = this.pfbaLp.solve(a.l, a.u, growth * (1 - 1e-9) - 1e-12);
      if (p.status === "optimal") v = p.x;
    }
    return { status: "optimal" as const, growth, v, scale };
  }

  // ------------------------------------------------------------------ steady state
  private blockedModules(genes: GeneRecord[]): string[] {
    const mods = new Set<string>();
    for (const g of genes) {
      const m = moduleOfGene(g);
      if (m) mods.add(m);
    }
    return [...mods];
  }

  private solveRaw(p: Perturbation, canonical = true) {
    const { mm } = this.resolveKnockouts(p.knockouts);
    const { lb, ub } = this.buildBounds(p, mm);
    return this.solveBounds(lb, ub, p.stimulate, canonical);
  }

  atpProduction(v: Float64Array): number {
    let prod = 0;
    this.model.reactions.forEach((r, j) => {
      const c = r.s["atp_c"];
      if (c) prod += Math.max(0, c * v[j]);
    });
    return prod;
  }

  steady(p: Perturbation = emptyPerturbation()): SteadyState {
    const { mm, genes, unknown } = this.resolveKnockouts(p.knockouts);
    if (unknown.length) throw new Error(`unknown gene(s): ${unknown.join(", ")}`);
    const { disabled } = this.buildBounds(p, mm);
    const blocked = this.blockedModules(genes).filter((m) => GROWTH_CRITICAL_MODULES.includes(m));
    const sol = this.solveRaw(p);
    let growth = sol.status === "optimal" ? sol.growth : 0;
    if (blocked.length) growth = 0;
    const unmodeled = genes.filter((g) => !g.in_imb155 && !moduleOfGene(g)).map((g) => g.locus);
    const ratio = this.ref.growth ? growth / this.ref.growth : 0;
    const fluxes: Record<string, number> = {};
    this.model.reactions.forEach((r, j) => {
      if (Math.abs(sol.v[j]) > 1e-9) fluxes[r.id] = sol.v[j];
    });
    const atp = sol.status === "optimal" ? this.atpProduction(sol.v) : 0;
    return {
      status: sol.status,
      growth,
      growthRatio: ratio,
      doublingTimeH: growth > 1e-9 ? Math.LN2 / growth : null,
      viable: ratio >= LETHAL_RATIO,
      blockedModules: blocked,
      atpProduction: atp,
      atpSupplyRatio: this.ref.atpProd ? Math.min(1.5, atp / this.ref.atpProd) : 0,
      fluxes: blocked.length ? {} : fluxes,
      disabledReactions: disabled,
      knockouts: genes.map((g) => g.mm),
      unmodeled,
      stimulationScale: sol.scale,
    };
  }

  /** parsimonious FBA at >= frac of optimum growth */
  pfba(p: Perturbation = emptyPerturbation(), frac = 1): { growth: number; fluxes: Record<string, number>; totalFlux: number } {
    const { mm } = this.resolveKnockouts(p.knockouts);
    const { lb, ub } = this.buildBounds(p, mm);
    if (Object.keys(p.stimulate).length) this.applyStimulation(lb, ub, p.stimulate, 1);
    this.lp.setBounds(lb, ub);
    const opt = this.lp.solve();
    const objJ = this.rxnIndex.get(this.model.objective)!;
    if (opt.status !== "optimal") return { growth: 0, fluxes: {}, totalFlux: 0 };
    this.pfbaLp ??= new PfbaLp(this.highs, this.model);
    const r = this.pfbaLp.solve(lb, ub, frac * opt.x[objJ] - 1e-9);
    const fluxes: Record<string, number> = {};
    this.model.reactions.forEach((rx, j) => {
      if (Math.abs(r.x[j]) > 1e-9) fluxes[rx.id] = r.x[j];
    });
    return { growth: r.x[objJ], fluxes, totalFlux: r.objective };
  }

  /** Flux variability at >= frac of optimum growth. */
  fva(p: Perturbation = emptyPerturbation(), frac = 0.9, rxns?: string[]) {
    const { mm } = this.resolveKnockouts(p.knockouts);
    const { lb, ub } = this.buildBounds(p, mm);
    const objJ = this.rxnIndex.get(this.model.objective)!;
    this.lp.setBounds(lb, ub);
    const opt = this.lp.solve();
    if (opt.status !== "optimal") return {} as Record<string, [number, number]>;
    const lb2 = Float64Array.from(lb);
    lb2[objJ] = Math.max(lb[objJ], frac * opt.x[objJ] - 1e-9);
    this.lp.setBounds(lb2, ub);
    const out: Record<string, [number, number]> = {};
    const ids = rxns ?? this.model.reactions.map((r) => r.id);
    for (const id of ids) {
      const j = this.rxnIndex.get(id);
      if (j === undefined) continue;
      this.lp.setObjective(new Map([[j, 1]]));
      const hi = this.lp.solve();
      this.lp.setObjective(new Map([[j, -1]]));
      const lo = this.lp.solve();
      out[id] = [lo.status === "optimal" ? -lo.objective : NaN, hi.status === "optimal" ? hi.objective : NaN];
    }
    this.lp.setObjective(new Map([[objJ, 1]]));
    return out;
  }

  /** Single knockout of every iMB155 gene. Returns gene -> growth ratio. */
  singleKnockouts(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const g of this.model.genes) {
      out[g] = this.steady({ knockouts: [g], media: {}, stimulate: {} }).growthRatio;
    }
    return out;
  }

  isLethal(gids: string[]): boolean {
    return !this.steady({ knockouts: gids, media: {}, stimulate: {} }).viable;
  }
}
