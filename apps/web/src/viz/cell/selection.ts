import type { GeneRecord, ModelData, Reaction } from "@syn3a/engine";
import type { Selection } from "../../contracts";
import type { Data } from "../../data";
import { isStructuralRibosomeGene } from "./common";
import type { World } from "./population";
import { emptySets, type SelSets } from "./vizState";

interface ModelIndex { rxnById: Map<string, Reaction>; metToRxns: Map<string, string[]>; pathName2Id: Map<string, string> }
const idxCache = new WeakMap<ModelData, ModelIndex>();
export function modelIndex(data: Data): ModelIndex {
  let m = idxCache.get(data.model);
  if (m) return m;
  const rxnById = new Map<string, Reaction>();
  const metToRxns = new Map<string, string[]>();
  for (const r of data.model.reactions) {
    rxnById.set(r.id, r);
    for (const k of Object.keys(r.s)) {
      let l = metToRxns.get(k);
      if (!l) metToRxns.set(k, (l = []));
      l.push(r.id);
    }
  }
  const pathName2Id = new Map(data.pathways.map((p) => [p.name, p.id]));
  m = { rxnById, metToRxns, pathName2Id };
  idxCache.set(data.model, m);
  return m;
}

export function resolveGene(data: Data, id: string): GeneRecord | undefined {
  return data.geneByMM.get(id) ?? data.geneByLocus.get(id) ?? data.genes.find((g) => g.symbol && g.symbol.toLowerCase() === id.toLowerCase());
}

function addReaction(out: SelSets, mi: ModelIndex, world: World, rid: string, withGenes = true) {
  const r = mi.rxnById.get(rid);
  if (!r) return;
  out.reactions.add(rid);
  for (const k of Object.keys(r.s)) out.metabolites.add(k);
  const pid = mi.pathName2Id.get(r.pathway);
  if (pid) out.pathways.add(pid);
  if (withGenes) for (const g of r.genes) { const i = world.idxByMM.get(g); if (i !== undefined) out.genes.add(i); }
}

export function resolveSelection(sel: Selection | null, data: Data, world: World): SelSets {
  const out = emptySets();
  if (!sel) return out;
  const mi = modelIndex(data);
  if (sel.kind === "gene") {
    const g = resolveGene(data, sel.id);
    if (!g) return out;
    const i = world.idxByMM.get(g.mm);
    if (i !== undefined) out.genes.add(i);
    if (isStructuralRibosomeGene(g)) out.structural = true;
    for (const rid of g.reactions) addReaction(out, mi, world, rid, false);
  } else if (sel.kind === "pathway") {
    const p = data.pathways.find((x) => x.id === sel.id || x.name === sel.id);
    if (!p) return out;
    out.pathways.add(p.id);
    if (p.id === "translation") out.structural = true;
    for (const gid of p.genes) { const i = world.idxByMM.get(gid); if (i !== undefined) out.genes.add(i); }
    for (const rid of p.reactions) addReaction(out, mi, world, rid, false);
  } else if (sel.kind === "reaction") {
    addReaction(out, mi, world, sel.id);
  } else if (sel.kind === "metabolite") {
    out.metabolites.add(sel.id);
    for (const rid of mi.metToRxns.get(sel.id) ?? []) addReaction(out, mi, world, rid);
    out.metabolites.add(sel.id);
  }
  return out;
}

export function resolveProbes(p: { genes: string[]; reactions: string[]; pathways: string[] }, data: Data, world: World): SelSets {
  const out = emptySets();
  const mi = modelIndex(data);
  for (const gid of p.genes) {
    const g = resolveGene(data, gid);
    const i = g ? world.idxByMM.get(g.mm) : undefined;
    if (g && i !== undefined) {
      out.genes.add(i);
      if (isStructuralRibosomeGene(g)) out.structural = true;
    }
  }
  for (const rid of p.reactions) {
    addReaction(out, mi, world, rid);
  }
  for (const pid of p.pathways) {
    const pw = data.pathways.find((x) => x.id === pid || x.name === pid);
    if (!pw) continue;
    out.pathways.add(pw.id);
    for (const gid of pw.genes) { const i = world.idxByMM.get(gid); if (i !== undefined) out.genes.add(i); }
    for (const rid of pw.reactions) out.reactions.add(rid);
  }
  return out;
}
