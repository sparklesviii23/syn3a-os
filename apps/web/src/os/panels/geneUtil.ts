import { useMemo } from "react";
import { GROWTH_CRITICAL_MODULES, moduleOfGene, type GeneRecord } from "@syn3a/engine";
import { useStore } from "../../store";
import type { Data } from "../../data";
import type { Tone } from "./ui";

/** growth ratio below this is treated as lethal (same cut-off the engine uses for `viable`) */
export const LETHAL_RATIO = 0.01;
export const IMPAIRED_RATIO = 0.95;

export type FbaClass = "lethal" | "impaired" | "neutral";

export interface Phenotype {
  /** single-KO FBA result (only genes in iMB155) */
  fba: { ratio: number; cls: FbaClass } | null;
  /** machinery module assigned by functional category (modelling assumption) */
  module: string | null;
  moduleEffect: "growth" | "cycle" | null;
  /** FBA-lethal, or in a growth-critical machinery module */
  essential: boolean;
  /** has any modelled phenotype at all */
  modeled: boolean;
}

export const fbaTone: Record<FbaClass, Tone> = { lethal: "danger", impaired: "amber", neutral: "emerald" };

export const MODULE_ASSUMPTION =
  "Modelling assumption, not measured biology. iMB155 only covers 155 metabolic genes. Every other gene is mapped by functional category to a coarse machinery module: " +
  "knocking out a gene in translation (incl. tRNA, rRNA, ribosome biogenesis), transcription or proteostasis (protein export, folding) forces growth to 0; " +
  "replication or division genes block the cell cycle. Genes in neither iMB155 nor a module have no phenotype in this model.";

export const UNMODELED_NOTE =
  "No modeled phenotype: the gene is not in iMB155 and is not assigned to a machinery module, so knocking it out changes nothing in this model. " +
  "This is a limit of the model, not evidence that the gene is dispensable in the real cell.";

const cache = new WeakMap<GeneRecord, Phenotype>();

export function phenotype(g: GeneRecord): Phenotype {
  const hit = cache.get(g);
  if (hit) return hit;
  const fba =
    g.in_imb155 && g.fba_growth_ratio !== null && g.fba_growth_ratio !== undefined
      ? {
          ratio: g.fba_growth_ratio,
          cls: (g.fba_growth_ratio < LETHAL_RATIO ? "lethal" : g.fba_growth_ratio < IMPAIRED_RATIO ? "impaired" : "neutral") as FbaClass,
        }
      : null;
  const module = moduleOfGene(g);
  const moduleEffect = module ? (GROWTH_CRITICAL_MODULES.includes(module) ? "growth" : "cycle") : null;
  const p: Phenotype = {
    fba,
    module,
    moduleEffect,
    essential: fba?.cls === "lethal" || moduleEffect === "growth",
    modeled: fba !== null || module !== null,
  };
  cache.set(g, p);
  return p;
}

/** colour of the dot that summarises a gene's modelled phenotype */
export function phenoTone(p: Phenotype): Tone {
  if (p.fba?.cls === "lethal" || p.moduleEffect === "growth") return "danger";
  if (p.fba?.cls === "impaired" || p.moduleEffect === "cycle") return "amber";
  if (p.fba) return "emerald";
  return "dim";
}

export function geneName(g: GeneRecord): string {
  return g.symbol || g.mm;
}

/* ------------------------------------------------------------------ search index */

export interface GeneIdx {
  g: GeneRecord;
  hay: string;
  keys: string[];
  order: number;
}

const idxCache = new WeakMap<GeneRecord[], GeneIdx[]>();

export function buildIndex(genes: GeneRecord[]): GeneIdx[] {
  const hit = idxCache.get(genes);
  if (hit) return hit;
  const idx = genes.map((g, order) => {
    const keys = [g.symbol, g.locus, g.mm, g.protein_id, g.mm.replace("MMSYN1_", ""), g.locus.replace("JCVISYN3A_", "")]
      .filter(Boolean)
      .map((s) => s.toLowerCase());
    return {
      g,
      order,
      keys,
      hay: [...keys, g.product, g.category, g.rast_subsystem].join(" ").toLowerCase(),
    };
  });
  idxCache.set(genes, idx);
  return idx;
}

/** token-AND search over symbol, locus tag, MMSYN1 id, protein id, product, category. Exact id matches rank first. */
export function searchIndex(idx: GeneIdx[], query: string, limit = Infinity): GeneIdx[] {
  const q = query.trim().toLowerCase();
  if (!q) return limit < idx.length ? idx.slice(0, limit) : idx;
  const toks = q.split(/\s+/).filter(Boolean);
  const scored: { r: GeneIdx; s: number }[] = [];
  for (const r of idx) {
    let ok = true;
    for (const t of toks) {
      if (!r.hay.includes(t)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    let s = 3;
    if (r.keys.some((k) => k === q)) s = 0;
    else if (r.keys.some((k) => k.startsWith(q))) s = 1;
    else if (r.g.product.toLowerCase().startsWith(q)) s = 2;
    scored.push({ r, s });
  }
  scored.sort((a, b) => a.s - b.s || a.r.order - b.r.order);
  const out = scored.map((x) => x.r);
  return limit < out.length ? out.slice(0, limit) : out;
}

/* ------------------------------------------------------------------ gene id resolution */

const symCache = new WeakMap<Data, Map<string, string>>();

export function resolveMM(data: Data | null, id: string): string {
  if (!data) return id;
  const g = data.geneByMM.get(id) ?? data.geneByLocus.get(id);
  if (g) return g.mm;
  let m = symCache.get(data);
  if (!m) {
    m = new Map();
    for (const x of data.genes) if (x.symbol) m.set(x.symbol.toLowerCase(), x.mm);
    symCache.set(data, m);
  }
  return m.get(id.toLowerCase()) ?? id;
}

export function geneOf(data: Data | null, id: string): GeneRecord | undefined {
  return data?.geneByMM.get(resolveMM(data, id));
}

/** MMSYN1 ids of the genes currently knocked out. Re-renders only when the knockout list changes. */
export function useKnockedOut(): ReadonlySet<string> {
  const key = useStore((s) => (s.state ? s.state.perturbation.knockouts.join("|") : ""));
  const data = useStore((s) => s.data);
  return useMemo(() => new Set(key ? key.split("|").map((id) => resolveMM(data, id)) : []), [key, data]);
}

/** Stable string signature of the whole perturbation; changes only when the user changes something. */
export function usePerturbationKey(): string {
  return useStore((s) => (s.state ? JSON.stringify(s.state.perturbation) : ""));
}

export function selectGene(mm: string) {
  useStore.getState().select({ kind: "gene", id: mm });
}
export function selectPathway(id: string) {
  useStore.getState().select({ kind: "pathway", id });
}
