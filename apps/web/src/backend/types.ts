/**
 * Backend contract shared by the UI. Two implementations exist:
 *  - BrowserBackend : Web Worker running the TS engine (HiGHS WASM). Public-web mode, zero setup.
 *  - RemoteBackend  : WebSocket/REST client of the local FastAPI station (COBRApy + MCS + Lean + MCP).
 * The JSON shapes below are ALSO what the REST API and MCP tools return (see server/).
 */
import type { Perturbation, Sample } from "@syn3a/engine";

export type { Perturbation, Sample };

export interface BackendInfo {
  kind: "browser" | "remote";
  model: string;
  counts: { reactions: number; metabolites: number; imb155Genes: number; genes: number };
  wtGrowthPerH: number;
  capabilities: { mcs: boolean; lean: boolean; agents: boolean };
}

export interface SteadySummary {
  status: "optimal" | "infeasible" | "error";
  growth: number;
  growthRatio: number;
  doublingTimeH: number | null;
  viable: boolean;
  blockedModules: string[];
  atpSupplyRatio: number;
  disabledReactions: string[];
  unmodeled: string[];
}

export interface CellState {
  experimentId: string;
  label: string;
  /** simulated minutes since experiment start */
  t: number;
  perturbation: Perturbation;
  /** latest dynamic sample (growth, ATP/ADP, volume, integrity, phase...) */
  sample: Sample;
  /** FBA steady state for the current perturbation (what the cell converges to) */
  steady: SteadySummary;
  /** current non-zero reaction fluxes, mmol/gDW/h */
  fluxes: Record<string, number>;
  /** sum |flux| per pathway id, and the same for wild type */
  pathwayFlux: Record<string, { flux: number; ref: number }>;
  /** machinery module capacities 0..1: translation, transcription, replication, division, proteostasis */
  modules: Record<string, number>;
  totalProtein: number;
}

export interface GeneLevels {
  /** arrays aligned with the CDS genes in genes.json order (type === "CDS") */
  locus: string[];
  mrna: number[];
  protein: number[];
  /** protein relative to wild type */
  rel: number[];
}

export interface ExperimentNode {
  id: string;
  parent: string | null;
  label: string;
  createdBy: "human" | "agent" | string;
  t: number;
  perturbation: Perturbation;
  growthRatio: number;
  phase: string;
}

export interface GeneInspection {
  gene: Record<string, unknown>; // genes.json record (without sequence unless includeSequence)
  knockedOut: boolean;
  module: string | null;
  level: { mrna: number; protein: number; relative: number } | null;
  reactions: { id: string; name: string; flux: number; refFlux: number; pathway: string; gpr: string }[];
  singleKnockoutGrowthRatio: number | null;
  alphafold: { uniprot: string; similarity: number; organism: string; entryUrl: string; apiUrl: string } | null;
}

export interface PathwayInspection {
  id: string;
  name: string;
  reactions: { id: string; name: string; flux: number; refFlux: number; genes: string[] }[];
  genes: string[];
  totalFlux: number;
  refTotalFlux: number;
}

export interface Comparison {
  a: string;
  b: string;
  perturbationDiff: { knockouts: { onlyA: string[]; onlyB: string[] }; media: Record<string, [number | null, number | null]>; stimulate: Record<string, [number | null, number | null]> };
  growth: [number, number];
  atpAdp: [number, number];
  phase: [string, string];
  topFluxChanges: { rxn: string; a: number; b: number; delta: number }[];
}

export interface McsResult {
  maxCardinality: number;
  sets: { genes: string[]; size: number; verified: boolean }[];
  singleEssential: string[];
  lpSolves: number;
  seconds: number;
  exact: boolean;
  note?: string;
}

export interface LeanResult {
  genes: string[];
  lethal: boolean;
  certificate: "farkas-dual" | "infeasible-farkas" | "none";
  leanSource: string;
  verified: boolean | null; // null = Lean toolchain not available (certificate checked exactly in Python only)
  checker: string; // e.g. "lean 4.x" or "python-fractions"
  message: string;
  bound: string; // exact rational upper bound proven for biomass flux
}

export type AgentEvent = {
  id: string;
  ts: number;
  agent: string;
  tool: string;
  args: unknown;
  summary: string;
  genes?: string[];
  reactions?: string[];
  pathways?: string[];
  hypothesis?: { id: string; parent?: string | null; text: string; status?: "open" | "supported" | "refuted" };
  experimentId?: string;
  paused?: boolean;
};

export interface Backend {
  readonly kind: "browser" | "remote";
  init(): Promise<BackendInfo>;
  getState(): Promise<CellState>;
  /** replace the current perturbation (absolute, not incremental) */
  setPerturbation(p: Perturbation): Promise<CellState>;
  /** advance the whole-cell simulation by `minutes` of simulated time (dtMin per outer step) */
  run(minutes: number, dtMin?: number): Promise<CellState>;
  reset(): Promise<CellState>;
  getLevels(): Promise<GeneLevels>;
  fork(label: string): Promise<ExperimentNode>;
  checkout(id: string): Promise<CellState>;
  listExperiments(): Promise<ExperimentNode[]>;
  compare(a: string, b: string): Promise<Comparison>;
  inspectGene(id: string): Promise<GeneInspection>;
  inspectPathway(id: string): Promise<PathwayInspection>;
  /** FBA/pFBA/FVA utilities (steady state, independent of the dynamic sim) */
  pfba(p: Perturbation): Promise<{ growth: number; fluxes: Record<string, number> }>;
  fva(p: Perturbation, frac?: number, rxns?: string[]): Promise<Record<string, [number, number]>>;
  /** heavy compute: remote only (browser backend rejects with code "NEEDS_LOCAL") */
  findMinimalCutSets(maxCardinality: number, targetPathway?: string, onProgress?: (n: number) => void): Promise<McsResult>;
  proveMcsLean(genes: string[]): Promise<LeanResult>;
  /** agent telemetry + state-change pushes (remote only; browser backend never emits agent events) */
  subscribe(cb: (e: BackendEvent) => void): () => void;
  agentControl?(action: "pause" | "resume" | "fork", agent?: string): Promise<void>;
}

export type BackendEvent =
  | { type: "agent"; event: AgentEvent }
  | { type: "state"; state: CellState }
  | { type: "experiments"; nodes: ExperimentNode[] }
  | { type: "connection"; connected: boolean };

export class NeedsLocalError extends Error {
  code = "NEEDS_LOCAL";
  constructor(what: string) {
    super(`${what} needs the local research station (run: syn3a serve). Public web mode only runs FBA + kinetics.`);
  }
}
