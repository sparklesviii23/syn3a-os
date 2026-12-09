/** Shared data contracts. JSON files are produced by server/scripts/build_data.py. */

/** gene id, or ["and"|"or", ...children] */
export type GprNode = string | GprList;
export interface GprList extends Array<GprNode> {}

export interface Reaction {
  id: string;
  name: string;
  /** metabolite id -> stoichiometric coefficient */
  s: Record<string, number>;
  lb: number;
  ub: number;
  gpr: GprNode | null;
  genes: string[];
  pathway: string;
}

export interface Metabolite {
  id: string;
  name: string;
  formula: string;
  comp: string;
}

export interface ModelData {
  id: string;
  objective: string;
  wt_growth: number;
  metabolites: Metabolite[];
  reactions: Reaction[];
  genes: string[];
}

export interface GeneRecord {
  locus: string; // JCVISYN3A_0001
  mm: string; // MMSYN1_0001 (iMB155 gene id)
  symbol: string;
  type: string; // CDS | tRNA | rRNA | ncRNA | tmRNA
  product: string;
  start: number;
  end: number;
  strand: number;
  category: string;
  annotation_confidence: string;
  rast_subsystem: string;
  protein_id: string;
  aa_length: number;
  sequence: string | null;
  mrna_copies: number;
  protein_copies: number | null;
  in_imb155: boolean;
  fba_growth_ratio: number | null;
  alphafold: { uniprot: string; similarity: number; organism: string } | null;
  reactions: string[];
}

export interface PathwayRecord {
  id: string;
  name: string;
  reactions: string[];
  genes: string[];
}

export interface MediaRecord {
  rxn: string;
  met: string;
  compound: string;
  name: string;
  lb: number;
  ub: number;
}

export interface Perturbation {
  /** gene ids in any accepted spelling (MMSYN1_0451, JCVISYN3A_0451, symbol) */
  knockouts: string[];
  /** compound id (glc__D or glc__D_e) -> maximal uptake rate, mmol/gDW/h (0 = depleted) */
  media: Record<string, number>;
  /** pathway id / name or reaction id -> multiplier */
  stimulate: Record<string, number>;
}

export const emptyPerturbation = (): Perturbation => ({ knockouts: [], media: {}, stimulate: {} });

export interface FluxSolution {
  status: "optimal" | "infeasible" | "error";
  growth: number;
  /** fluxes indexed like ModelData.reactions */
  v: Float64Array;
}

export interface SteadyState {
  status: "optimal" | "infeasible" | "error";
  growth: number;
  growthRatio: number;
  doublingTimeH: number | null;
  viable: boolean;
  /** machinery modules (non-metabolic) that are knocked out -> growth forced to 0 */
  blockedModules: string[];
  atpProduction: number;
  atpSupplyRatio: number;
  fluxes: Record<string, number>;
  disabledReactions: string[];
  knockouts: string[];
  unmodeled: string[]; // knocked-out genes with no modeled phenotype
  /** fraction of requested forced up-regulation the nutrients can support (1 = fully applied) */
  stimulationScale: number;
}
