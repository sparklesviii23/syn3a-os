import { moduleOfGene, type GeneRecord } from "@syn3a/engine";
import type { Data } from "../../data";
import type { Tone } from "./format";

export interface SearchField {
  text: string;
  w: number;
  /** allow in-order character matching (only sensible for short names, never for prose) */
  fz?: boolean;
}

export interface GeneEntry {
  rec: GeneRecord;
  label: string;
  module: string | null;
  fields: SearchField[];
}

interface Index {
  entries: GeneEntry[];
  byAny: Map<string, GeneEntry>;
}

const cache = new WeakMap<Data, Index>();

export function geneLabel(rec: GeneRecord): string {
  const sym = (rec.symbol ?? "").split(";")[0].trim();
  return sym || rec.locus;
}

export function geneIndex(data: Data): Index {
  const hit = cache.get(data);
  if (hit) return hit;
  const entries: GeneEntry[] = [];
  const byAny = new Map<string, GeneEntry>();
  for (const rec of data.genes) {
    const fields: SearchField[] = [];
    const syms = (rec.symbol ?? "").split(";").map((s) => s.trim().toLowerCase()).filter(Boolean);
    for (const s of syms) fields.push({ text: s, w: 1, fz: true });
    fields.push({ text: rec.locus.toLowerCase(), w: 0.95 }, { text: rec.mm.toLowerCase(), w: 0.95 });
    const num = rec.locus.split("_")[1];
    if (num) fields.push({ text: num, w: 0.9 });
    if (rec.product) fields.push({ text: rec.product.toLowerCase(), w: 0.55 });
    if (rec.category) fields.push({ text: rec.category.toLowerCase(), w: 0.35 });
    const entry: GeneEntry = { rec, label: geneLabel(rec), module: moduleOfGene(rec), fields };
    entries.push(entry);
    for (const k of [...syms, rec.locus.toLowerCase(), rec.mm.toLowerCase(), (rec.protein_id ?? "").toLowerCase()]) {
      if (k && !byAny.has(k)) byAny.set(k, entry);
    }
  }
  const idx = { entries, byAny };
  cache.set(data, idx);
  return idx;
}

export function resolveGene(data: Data | null, id: string): GeneEntry | undefined {
  if (!data) return undefined;
  return geneIndex(data).byAny.get(id.trim().toLowerCase());
}

/** What the model can say about a gene: real FBA phenotype, coarse module assumption, or nothing. */
export function geneKind(e: GeneEntry): { text: string; tone: Tone; detail: string } {
  const r = e.rec;
  if (r.in_imb155) {
    const detail =
      r.fba_growth_ratio != null
        ? `iMB155 metabolic gene; single knockout leaves ${(r.fba_growth_ratio * 100).toFixed(0)}% of WT growth`
        : "iMB155 metabolic gene with an FBA phenotype";
    return { text: "iMB155", tone: "info", detail };
  }
  if (e.module) {
    return {
      text: `module · ${e.module}`,
      tone: "warn",
      detail: `Not in iMB155. Mapped to the coarse "${e.module}" machinery module (modelling assumption, not a measured phenotype).`,
    };
  }
  return { text: "unmodeled", tone: "mute", detail: "Neither an iMB155 gene nor linked to a machinery module." };
}

// ---------------------------------------------------------------- fuzzy scoring (0 = no match)

function scoreToken(tok: string, text: string, fz: boolean): number {
  if (!text) return 0;
  if (text === tok) return 100;
  if (text.startsWith(tok)) return 85;
  const i = text.indexOf(tok);
  if (i >= 0) {
    const wordStart = /[\s_\-/;(),.]/.test(text[i - 1]);
    return (wordStart ? 70 : 50) - Math.min(i, 20) * 0.3;
  }
  if (fz && tok.length >= 3 && text.length <= 32) {
    let j = 0;
    let gaps = 0;
    let last = -1;
    for (let k = 0; k < text.length && j < tok.length; k++) {
      if (text[k] !== tok[j]) continue;
      if (j === 0 && k > 0 && /[a-z0-9]/.test(text[k - 1])) continue; // first letter must start a word
      if (last >= 0 && k - last > 1) gaps++;
      last = k;
      j++;
    }
    if (j === tok.length) return Math.max(14, 30 - gaps * 5);
  }
  return 0;
}

/** every token must match at least one field; score is the mean best-field score */
export function scoreFields(tokens: string[], fields: SearchField[]): number {
  if (!tokens.length) return 1;
  let total = 0;
  for (const tok of tokens) {
    let best = 0;
    for (const f of fields) {
      const s = scoreToken(tok, f.text, !!f.fz) * f.w;
      if (s > best) best = s;
    }
    if (best < 12) return 0;
    total += best;
  }
  return total / tokens.length;
}
