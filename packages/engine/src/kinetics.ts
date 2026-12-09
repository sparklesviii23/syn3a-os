import { Engine, moduleOfGene, GROWTH_CRITICAL_MODULES } from "./engine";
import { gprCapacity } from "./gpr";
import type { GeneRecord, Perturbation } from "./types";
import { emptyPerturbation } from "./types";

/**
 * Coarse whole-cell dynamics coupled to iMB155 FBA ("dynamic FBA + expression"). NOT the full
 * Luthey-Schulten CME-ODE model. All kinetic constants below are documented modelling assumptions.
 *
 * Per CDS gene i (concentrations per initial cell volume):
 *   dm_i/dt = a_i * phi_tx * stim_i - (d_m + mu) m_i
 *   dp_i/dt = b_i * m_i * phi_tl   - (d_p + mu) p_i
 * a_i, b_i are calibrated so that WT steady state reproduces measured mRNA / protein copy numbers.
 * Enzyme capacity of reaction j:  cap_j = H * |v_ref_j| * gprCapacity(rel)   (H = headroom)
 * Growth: mu = min(mu_FBA(caps), mu0 * phi_tl). Cell volume V' = mu V, divides at 2 V0 if the
 * replication and division modules are functional.
 */
export const KINETIC_PARAMS = {
  mrnaHalfLifeMin: 5,
  proteinHalfLifeH: 24,
  headroom: 3,
  atp0mM: 3.0,
  adp0mM: 1.0,
  atpTauMin: 0.5,
  repairRate: 1.2, // 1/h
  damageRate: 0.8, // 1/h at zero energy
  lysisIntegrity: 0.3,
  v0: 1,
};

export type Phase = "growing" | "dividing" | "stressed" | "arrested" | "starving" | "lysed";

export interface Sample {
  t: number; // minutes
  mu: number; // 1/h
  muRatio: number;
  volume: number; // relative to V0
  radiusNm: number;
  atp: number;
  adp: number;
  atpAdp: number;
  atpSupplyRatio: number;
  integrity: number;
  dna: number;
  generation: number;
  phase: Phase;
  phiTl: number;
  phiTx: number;
  totalProtein: number;
}

export interface SimState {
  t: number;
  V: number;
  dna: number;
  generation: number;
  atp: number;
  integrity: number;
  m: Float64Array;
  p: Float64Array;
  lowEnergyMin: number;
}

interface KineticGene {
  rec: GeneRecord;
  m0: number;
  p0: number;
  a: number;
  b: number;
  module: string | null;
}

export class WholeCellSim {
  readonly kg: KineticGene[];
  private byMM = new Map<string, number>();
  private moduleIdx: Record<string, number[]> = {};
  private mu0: number;
  state: SimState;
  perturbation: Perturbation = emptyPerturbation();
  private koSet = new Set<string>(); // MM ids
  private koIdx = new Set<number>();
  samples: Sample[] = [];
  private lastFlux: Float64Array;
  private lastMuFba: number;
  private lastAtpRatio = 1;
  private stimGene = new Map<number, number>();

  constructor(readonly eng: Engine) {
    const P = KINETIC_PARAMS;
    this.mu0 = eng.ref.growth;
    const dm = Math.LN2 / (P.mrnaHalfLifeMin / 60);
    const dp = Math.LN2 / P.proteinHalfLifeH;
    this.kg = [];
    for (const g of eng.genes) {
      if (g.type !== "CDS") continue;
      const m0 = Math.max(g.mrna_copies, 0.02);
      const p0 = Math.max(g.protein_copies ?? 1, 1);
      const a = m0 * (dm + this.mu0);
      const b = (p0 * (dp + this.mu0)) / m0;
      const i = this.kg.length;
      this.kg.push({ rec: g, m0, p0, a, b, module: moduleOfGene(g) });
      this.byMM.set(g.mm, i);
      const mod = moduleOfGene(g);
      if (mod) (this.moduleIdx[mod] ??= []).push(i);
    }
    this.state = this.initialState();
    this.lastFlux = Float64Array.from(eng.ref.v);
    this.lastMuFba = this.mu0;
  }

  initialState(): SimState {
    return {
      t: 0,
      V: 1,
      dna: 1,
      generation: 0,
      atp: KINETIC_PARAMS.atp0mM,
      integrity: 1,
      m: Float64Array.from(this.kg, (k) => k.m0),
      p: Float64Array.from(this.kg, (k) => k.p0),
      lowEnergyMin: 0,
    };
  }

  reset() {
    this.state = this.initialState();
    this.samples = [];
    this.lastFlux = Float64Array.from(this.eng.ref.v);
    this.lastMuFba = this.mu0;
  }

  setPerturbation(p: Perturbation) {
    const { unknown } = this.eng.resolveKnockouts(p.knockouts);
    if (unknown.length) throw new Error(`unknown gene(s): ${unknown.join(", ")}`);
    this.perturbation = {
      knockouts: [...p.knockouts],
      media: { ...p.media },
      stimulate: { ...p.stimulate },
    };
    const { mm } = this.eng.resolveKnockouts(p.knockouts);
    this.koSet = mm;
    this.koIdx = new Set();
    for (const g of mm) {
      const i = this.byMM.get(g);
      if (i !== undefined) this.koIdx.add(i);
    }
    // expression multipliers for stimulated pathways
    this.stimGene.clear();
    for (const [key, mult] of Object.entries(p.stimulate)) {
      for (const j of this.eng.resolveTarget(key)) {
        for (const g of this.eng.model.reactions[j].genes) {
          const i = this.byMM.get(g);
          if (i !== undefined) this.stimGene.set(i, Math.max(this.stimGene.get(i) ?? 1, mult) );
        }
      }
    }
  }

  fork(): WholeCellSim {
    const s = new WholeCellSim(this.eng);
    s.state = {
      ...this.state,
      m: Float64Array.from(this.state.m),
      p: Float64Array.from(this.state.p),
    };
    s.setPerturbation(this.perturbation);
    s.samples = this.samples.slice();
    s.lastFlux = Float64Array.from(this.lastFlux);
    s.lastMuFba = this.lastMuFba;
    return s;
  }

  rel(i: number) {
    return this.state.p[i] / this.kg[i].p0;
  }

  private moduleCapacity(mod: string): number {
    const idx = this.moduleIdx[mod];
    if (!idx || !idx.length) return 1;
    let min = Infinity;
    for (const i of idx) min = Math.min(min, this.rel(i));
    return Math.max(0, Math.min(1, min));
  }

  private nonProteinModuleBlocked(mod: string): boolean {
    // tRNA / rRNA genes (not in kg) that are knocked out
    for (const mm of this.koSet) {
      const g = this.eng.resolveGene(mm);
      if (g && g.type !== "CDS" && moduleOfGene(g) === mod) return true;
    }
    return false;
  }

  moduleStatus() {
    const out: Record<string, number> = {};
    for (const mod of ["translation", "transcription", "replication", "division", "proteostasis"]) {
      out[mod] = this.nonProteinModuleBlocked(mod) ? 0 : this.moduleCapacity(mod);
    }
    return out;
  }

  /** one outer step of dtMin minutes */
  step(dtMin = 1): Sample {
    const P = KINETIC_PARAMS;
    const st = this.state;
    const eng = this.eng;
    const dtH = dtMin / 60;
    const mods = this.moduleStatus();
    const phiTl = mods.translation;
    const phiTx = mods.transcription;

    // ---- enzyme capacities -> FBA
    // dynamic mode: a deleted gene's enzyme persists until diluted/degraded, so no hard GPR knockout here
    const { lb, ub } = eng.buildBounds(this.perturbation, new Set());
    const rx = eng.model.reactions;
    rx.forEach((r, j) => {
      if (!r.gpr) return;
      const vref = Math.abs(eng.ref.v[j]);
      if (vref < 1e-9) return;
      const cap = gprCapacity(r.gpr, (g) => {
        const i = this.byMM.get(g);
        return i === undefined ? 1 : this.rel(i);
      });
      if (cap >= 0.999) return; // at (or numerically at) WT level: no enzyme limitation
      const lim = P.headroom * vref * cap < 1e-7 ? 0 : P.headroom * vref * cap;
      if (eng.ref.v[j] > 0) ub[j] = Math.min(ub[j], lim);
      else lb[j] = Math.max(lb[j], -lim);
    });
    // stimulation (throttle clamps / forced up-regulation with feasibility back-off) + pFBA-canonical fluxes
    const sol = eng.solveBounds(lb, ub, this.perturbation.stimulate, true);
    const objJ = eng.rxnIndex.get(eng.model.objective)!;
    const muFba = sol.status === "optimal" ? sol.growth : 0;
    const flux = sol.status === "optimal" ? sol.v : new Float64Array(rx.length);
    const blocked = GROWTH_CRITICAL_MODULES.some((m) => mods[m] <= 1e-3);
    let mu = blocked ? 0 : Math.min(muFba, this.mu0 * Math.max(phiTl, 0));
    if (st.integrity < P.lysisIntegrity) mu = 0;
    this.lastFlux = flux;
    this.lastMuFba = muFba;

    // ---- energy and membrane
    const atpProd = sol.status === "optimal" ? eng.atpProduction(flux) : 0;
    const supply = eng.ref.atpProd ? Math.min(1, atpProd / eng.ref.atpProd) : 0;
    const feasible = sol.status === "optimal";
    const atpTarget = feasible ? P.atp0mM * (0.15 + 0.85 * supply) : P.atp0mM * 0.05;
    const k = 1 - Math.exp(-dtMin / P.atpTauMin);
    st.atp += (atpTarget - st.atp) * k;
    const adp = P.atp0mM + P.adp0mM - st.atp;
    const energy = Math.max(0, Math.min(1, feasible ? supply : 0));
    const dI = P.repairRate * energy * (1 - st.integrity) - P.damageRate * (1 - energy) ** 2 * st.integrity;
    st.integrity = Math.max(0, Math.min(1, st.integrity + dI * dtH));
    st.lowEnergyMin = energy < 0.3 ? st.lowEnergyMin + dtMin : 0;

    // ---- expression ODE (exact exponential update for linear ODEs, sub-stepped)
    const dm = Math.LN2 / (P.mrnaHalfLifeMin / 60);
    const dp = Math.LN2 / P.proteinHalfLifeH;
    const sub = 4;
    const h = dtH / sub;
    for (let s = 0; s < sub; s++) {
      for (let i = 0; i < this.kg.length; i++) {
        const g = this.kg[i];
        const ko = this.koIdx.has(i);
        const stim = this.stimGene.get(i) ?? 1;
        const synM = ko ? 0 : g.a * phiTx * stim;
        const kmM = dm + mu;
        const mNew = synM / kmM + (st.m[i] - synM / kmM) * Math.exp(-kmM * h);
        const synP = ko ? 0 : g.b * st.m[i] * phiTl;
        const kpP = dp + mu;
        st.p[i] = synP / kpP + (st.p[i] - synP / kpP) * Math.exp(-kpP * h);
        st.m[i] = mNew;
      }
    }

    // ---- growth, replication, division
    st.V *= Math.exp(mu * dtH);
    if (mods.replication > 0.5 && !this.nonProteinModuleBlocked("replication") && mu > 0) st.dna *= Math.exp(mu * dtH); // uncapped so division carries the overshoot (V/dna stays 1)
    let dividing = st.V > 1.7;
    if (st.V >= 2 && st.dna >= 1.999 && mods.division > 0.5 && !this.nonProteinModuleBlocked("division")) {
      st.V /= 2;
      st.dna /= 2;
      st.generation++;
      dividing = false;
    }
    st.t += dtMin;

    let phase: Phase;
    if (st.integrity < P.lysisIntegrity) phase = "lysed";
    else if (mu < 0.05 * this.mu0 && st.lowEnergyMin > 5) phase = "starving";
    else if (mu < 0.05 * this.mu0) phase = "arrested";
    else if (mu < 0.7 * this.mu0 || st.integrity < 0.8) phase = "stressed";
    else phase = dividing ? "dividing" : "growing";

    let tot = 0;
    for (let i = 0; i < st.p.length; i++) tot += st.p[i];
    const sample: Sample = {
      t: st.t,
      mu,
      muRatio: mu / this.mu0,
      volume: st.V,
      radiusNm: 200 * Math.cbrt(st.V),
      atp: st.atp,
      adp,
      atpAdp: st.atp / Math.max(adp, 1e-6),
      atpSupplyRatio: supply,
      integrity: st.integrity,
      dna: Math.min(2, st.dna),
      generation: st.generation,
      phase,
      phiTl,
      phiTx,
      totalProtein: tot * st.V,
    };
    this.lastAtpRatio = supply;
    this.samples.push(sample);
    return sample;
  }

  run(minutes: number, dtMin = 1): Sample[] {
    const out: Sample[] = [];
    const n = Math.round(minutes / dtMin);
    for (let i = 0; i < n; i++) out.push(this.step(dtMin));
    return out;
  }

  fluxes(): Record<string, number> {
    const out: Record<string, number> = {};
    this.eng.model.reactions.forEach((r, j) => {
      if (Math.abs(this.lastFlux[j]) > 1e-9) out[r.id] = this.lastFlux[j];
    });
    return out;
  }

  geneLevel(mm: string): { mrna: number; protein: number; relative: number } | undefined {
    const i = this.byMM.get(mm);
    if (i === undefined) return undefined;
    return { mrna: this.state.m[i] * this.state.V, protein: this.state.p[i] * this.state.V, relative: this.rel(i) };
  }
}
