/// <reference lib="webworker" />
import loadHighs from "highs";
import wasmUrl from "highs/runtime?url";
import {
  Engine,
  WholeCellSim,
  emptyPerturbation,
  moduleOfGene,
  type DataBundle,
  type Perturbation,
} from "@syn3a/engine";
import type {
  CellState,
  Comparison,
  ExperimentNode,
  GeneInspection,
  GeneLevels,
  PathwayInspection,
} from "./types";

let eng: Engine;
let nextId = 1;
const exps = new Map<string, { node: ExperimentNode; sim: WholeCellSim }>();
let current = "";
let pwRx: { id: string; name: string; idx: number[] }[] = [];
let refPathwayFlux: Record<string, number> = {};

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

function nodeOf(id: string): ExperimentNode {
  const e = exps.get(id)!;
  const s = e.sim.samples[e.sim.samples.length - 1];
  return {
    ...e.node,
    t: e.sim.state.t,
    perturbation: clone(e.sim.perturbation),
    growthRatio: s ? s.muRatio : 1,
    phase: s ? s.phase : "growing",
  };
}

function newExperiment(label: string, sim: WholeCellSim, parent: string | null, by = "human") {
  const id = `exp${nextId++}`;
  exps.set(id, {
    node: { id, parent, label, createdBy: by, t: 0, perturbation: emptyPerturbation(), growthRatio: 1, phase: "growing" },
    sim,
  });
  return id;
}

function cellState(id = current): CellState {
  const { sim, node } = exps.get(id)!;
  if (!sim.samples.length) sim.step(1 / 60); // prime a 1-second step so a sample exists
  const sample = sim.samples[sim.samples.length - 1];
  const st = eng.steady(sim.perturbation);
  const fluxes = sim.fluxes();
  const pathwayFlux: CellState["pathwayFlux"] = {};
  for (const p of pwRx) {
    let f = 0;
    for (const j of p.idx) f += Math.abs(sim_flux(sim, j));
    pathwayFlux[p.id] = { flux: f, ref: refPathwayFlux[p.id] ?? 0 };
  }
  return {
    experimentId: id,
    label: node.label,
    t: sim.state.t,
    perturbation: clone(sim.perturbation),
    sample,
    steady: {
      status: st.status,
      growth: st.growth,
      growthRatio: st.growthRatio,
      doublingTimeH: st.doublingTimeH,
      viable: st.viable,
      blockedModules: st.blockedModules,
      atpSupplyRatio: st.atpSupplyRatio,
      disabledReactions: st.disabledReactions,
      unmodeled: st.unmodeled,
    },
    fluxes,
    pathwayFlux,
    modules: sim.moduleStatus(),
    totalProtein: sample.totalProtein,
  };
}

function sim_flux(sim: WholeCellSim, j: number) {
  return (sim as unknown as { lastFlux: Float64Array }).lastFlux[j];
}

function levels(sim: WholeCellSim): GeneLevels {
  const n = sim.kg.length;
  const out: GeneLevels = { locus: [], mrna: [], protein: [], rel: [] };
  for (let i = 0; i < n; i++) {
    out.locus.push(sim.kg[i].rec.locus);
    out.mrna.push(sim.state.m[i] * sim.state.V);
    out.protein.push(sim.state.p[i] * sim.state.V);
    out.rel.push(sim.rel(i));
  }
  return out;
}

function gprString(n: unknown): string {
  if (n === null || n === undefined) return "";
  if (typeof n === "string") return n;
  const [op, ...k] = n as [string, ...unknown[]];
  return "(" + k.map(gprString).join(` ${op} `) + ")";
}

const handlers: Record<string, (...a: any[]) => unknown> = {
  async init(base: string) {
    const get = async (f: string) => (await fetch(`${base}/data/${f}`)).json();
    const [model, genes, pathways, media] = await Promise.all(
      ["model.json", "genes.json", "pathways.json", "media.json"].map(get),
    );
    const highs = await loadHighs({ locateFile: () => wasmUrl });
    eng = new Engine(highs, { model, genes, pathways, media } as DataBundle);
    pwRx = eng.pathways.map((p) => ({ id: p.id, name: p.name, idx: p.reactions.map((r) => eng.rxnIndex.get(r)!) }));
    for (const p of pwRx) refPathwayFlux[p.id] = p.idx.reduce((a, j) => a + Math.abs(eng.ref.v[j]), 0);
    const sim = new WholeCellSim(eng);
    current = newExperiment("baseline", sim, null);
    return {
      kind: "browser",
      model: model.id,
      counts: {
        reactions: model.reactions.length,
        metabolites: model.metabolites.length,
        imb155Genes: model.genes.length,
        genes: genes.length,
      },
      wtGrowthPerH: eng.ref.growth,
      capabilities: { mcs: false, lean: false, agents: false },
    };
  },
  getState: () => cellState(),
  setPerturbation(p: Perturbation) {
    exps.get(current)!.sim.setPerturbation(p);
    return cellState();
  },
  run(minutes: number, dtMin = 1) {
    exps.get(current)!.sim.run(minutes, dtMin);
    return cellState();
  },
  reset() {
    exps.get(current)!.sim.reset();
    return cellState();
  },
  getLevels: () => levels(exps.get(current)!.sim),
  fork(label: string) {
    const parent = current;
    const sim = exps.get(parent)!.sim.fork();
    const id = newExperiment(label, sim, parent);
    current = id;
    return nodeOf(id);
  },
  checkout(id: string) {
    if (!exps.has(id)) throw new Error(`unknown experiment ${id}`);
    current = id;
    return cellState();
  },
  listExperiments: () => [...exps.keys()].map(nodeOf),
  compare(a: string, b: string): Comparison {
    const A = exps.get(a), B = exps.get(b);
    if (!A || !B) throw new Error("unknown experiment");
    const pa = A.sim.perturbation, pb = B.sim.perturbation;
    const ka = new Set(pa.knockouts), kb = new Set(pb.knockouts);
    const diffMap = (x: Record<string, number>, y: Record<string, number>) => {
      const out: Record<string, [number | null, number | null]> = {};
      for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (x[k] !== y[k]) out[k] = [x[k] ?? null, y[k] ?? null];
      return out;
    };
    const fa = A.sim.fluxes(), fb = B.sim.fluxes();
    const changes = [...new Set([...Object.keys(fa), ...Object.keys(fb)])]
      .map((r) => ({ rxn: r, a: fa[r] ?? 0, b: fb[r] ?? 0, delta: (fb[r] ?? 0) - (fa[r] ?? 0) }))
      .sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))
      .slice(0, 15);
    const sa = A.sim.samples.at(-1), sb = B.sim.samples.at(-1);
    return {
      a, b,
      perturbationDiff: {
        knockouts: { onlyA: [...ka].filter((x) => !kb.has(x)), onlyB: [...kb].filter((x) => !ka.has(x)) },
        media: diffMap(pa.media, pb.media),
        stimulate: diffMap(pa.stimulate, pb.stimulate),
      },
      growth: [sa?.mu ?? 0, sb?.mu ?? 0],
      atpAdp: [sa?.atpAdp ?? 0, sb?.atpAdp ?? 0],
      phase: [sa?.phase ?? "", sb?.phase ?? ""],
      topFluxChanges: changes,
    };
  },
  inspectGene(id: string): GeneInspection {
    const g = eng.resolveGene(id);
    if (!g) throw new Error(`unknown gene ${id}`);
    const sim = exps.get(current)!.sim;
    const fl = sim.fluxes();
    const { sequence: _s, ...rest } = g;
    const lvl = sim.geneLevel(g.mm);
    return {
      gene: rest,
      knockedOut: sim.perturbation.knockouts.some((k) => eng.resolveGene(k)?.mm === g.mm),
      module: moduleOfGene(g),
      level: lvl ? { mrna: lvl.mrna, protein: lvl.protein, relative: lvl.relative } : null,
      reactions: g.reactions.map((rid) => {
        const r = eng.model.reactions[eng.rxnIndex.get(rid)!];
        return { id: rid, name: r.name, flux: fl[rid] ?? 0, refFlux: eng.ref.v[eng.rxnIndex.get(rid)!], pathway: r.pathway, gpr: gprString(r.gpr) };
      }),
      singleKnockoutGrowthRatio: g.fba_growth_ratio,
      alphafold: g.alphafold
        ? {
            ...g.alphafold,
            entryUrl: `https://alphafold.ebi.ac.uk/entry/${g.alphafold.uniprot}`,
            apiUrl: `https://alphafold.ebi.ac.uk/api/prediction/${g.alphafold.uniprot}`,
          }
        : null,
    };
  },
  inspectPathway(id: string): PathwayInspection {
    const key = id.toLowerCase();
    const p = eng.pathways.find((x) => x.id === key || x.name.toLowerCase() === key);
    if (!p) throw new Error(`unknown pathway ${id}`);
    const fl = exps.get(current)!.sim.fluxes();
    return {
      id: p.id,
      name: p.name,
      genes: p.genes,
      reactions: p.reactions.map((rid) => {
        const j = eng.rxnIndex.get(rid)!;
        const r = eng.model.reactions[j];
        return { id: rid, name: r.name, flux: fl[rid] ?? 0, refFlux: eng.ref.v[j], genes: r.genes };
      }),
      totalFlux: p.reactions.reduce((a, r) => a + Math.abs(fl[r] ?? 0), 0),
      refTotalFlux: refPathwayFlux[p.id] ?? 0,
    };
  },
  pfba: (p: Perturbation) => {
    const r = eng.pfba(p);
    return { growth: r.growth, fluxes: r.fluxes };
  },
  fva: (p: Perturbation, frac?: number, rxns?: string[]) => eng.fva(p, frac, rxns),
};

self.onmessage = async (ev: MessageEvent) => {
  const { id, method, args } = ev.data as { id: number; method: string; args: unknown[] };
  try {
    const result = await handlers[method](...args);
    (self as unknown as Worker).postMessage({ id, result });
  } catch (e) {
    (self as unknown as Worker).postMessage({ id, error: (e as Error).message });
  }
};
