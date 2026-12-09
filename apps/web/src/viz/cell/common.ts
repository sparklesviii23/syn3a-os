import type { GeneRecord } from "@syn3a/engine";

/** 1 scene unit = 20 nm. Cell radius at V0 (200 nm) = 10 units. */
export const UNIT_NM = 20;
export const R0_UNITS = 10;
/** coordinates are generated for a cell at V = 2 V0 (radius 12.6 units); smaller cells show a thinned subset */
export const R_GEN = R0_UNITS * Math.cbrt(2);
export const GENOME_BP = 543379;

export const GENE_TEX_W = 512;
/** reserved gene-texture slot: "ribosome structural components selected" (rRNA / ribosomal proteins) */
export const STRUCT_SLOT = 511;

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export type Rng = () => number;
export function gauss(r: Rng) {
  const u = Math.max(1e-9, r());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}
export function randDir(r: Rng): [number, number, number] {
  const z = r() * 2 - 1;
  const t = r() * Math.PI * 2;
  const s = Math.sqrt(1 - z * z);
  return [s * Math.cos(t), s * Math.sin(t), z];
}
export function randInBall(r: Rng, radius = 1): [number, number, number] {
  const d = randDir(r);
  const k = Math.cbrt(r()) * radius;
  return [d[0] * k, d[1] * k, d[2] * k];
}

export type Group =
  | "translation" | "transcription" | "dna" | "membrane" | "carbon" | "nucleotide"
  | "lipid" | "cofactor" | "proteostasis" | "metabolism" | "unknown";

export function groupOf(g: GeneRecord): Group {
  const c = g.category || "";
  if (/^(Glucose|Carbon source)/.test(c)) return "carbon";
  if (/Nucleotide/.test(c)) return "nucleotide";
  if (/^Lipid/.test(c)) return "lipid";
  if (/^Cofactor/.test(c)) return "cofactor";
  if (/Transport|Efflux|Lipoprotein|Protein export/.test(c)) return "membrane";
  if (/Translation|Ribosome|tRNA modification|rRNA modification/.test(c) || /ribosom|tRNA|rRNA/i.test(g.type)) return "translation";
  if (/Transcription|^RNA|Regulation/.test(c)) return "transcription";
  if (/DNA|Chromosome|Cell division/.test(c)) return "dna";
  if (/Proteolysis|Protein folding/.test(c)) return "proteostasis";
  if (/Metabolic|Redox/.test(c)) return "metabolism";
  return "unknown";
}

/** desaturated Goodsell / cryo-ET tones (sRGB 0..1) */
export const GROUP_COLOR: Record<Group, [number, number, number]> = {
  translation: [0.37, 0.56, 0.72],
  transcription: [0.55, 0.48, 0.70],
  dna: [0.76, 0.63, 0.35],
  membrane: [0.71, 0.44, 0.50],
  carbon: [0.82, 0.54, 0.34],
  nucleotide: [0.55, 0.69, 0.43],
  lipid: [0.79, 0.72, 0.35],
  cofactor: [0.37, 0.69, 0.63],
  proteostasis: [0.42, 0.71, 0.55],
  metabolism: [0.63, 0.65, 0.54],
  unknown: [0.53, 0.58, 0.63],
};

const PATHWAY_COLORS: Record<string, string> = {
  exchange: "#cfe3ff",
  transport: "#38e1ff",
  "nucleotide-salvage": "#b48cff",
  translation: "#ff6fb5",
  "glucose-transport-catabolism": "#ffb547",
  proteolysis: "#7dffa0",
  "cofactor-transport-and-salvage": "#3dffb0",
  "lipid-salvage-and-biogenesis": "#e6ff5a",
  "non-enzymatic-pooled": "#9fb4c4",
  "metabolic-process": "#ff8f5a",
  "carbon-source-transport-catabolism": "#ffd24a",
  regulation: "#c8c8ff",
  "redox-homeostasis": "#ff5d73",
  unclear: "#a0a8b0",
  biomass: "#ffffff",
};
export function pathwayColor(id: string): [number, number, number] {
  const hex = PATHWAY_COLORS[id] ?? "#9fb4c4";
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function isMembraneGene(g: GeneRecord): boolean {
  if (g.type !== "CDS") return false;
  if (/Excinuclease/i.test(g.product)) return false;
  if (/(transporter|permease|PTS|efflux|channel|exporter|importer)/i.test(g.product)) return true;
  return /Protein export|Lipoprotein/.test(g.category);
}
export function isRibosomalProtein(g: GeneRecord): boolean {
  return /^(50S|30S) ribosomal protein/.test(g.product);
}
export function isStructuralRibosomeGene(g: GeneRecord): boolean {
  return isRibosomalProtein(g) || g.type === "rRNA";
}
