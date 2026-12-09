import type { Data } from "../../data";
import { mulberry32, randDir, gauss } from "./common";
import { modelIndex } from "./selection";

export interface NetNode {
  id: string;
  name: string;
  external: boolean;
  deg: number;
  u: [number, number, number];
  pathway: string;
}
export interface NetEdge {
  rxn: string;
  a: number;
  /** -1 = membrane port (exchange) at `bPos` */
  b: number;
  aPos: [number, number, number];
  bPos: [number, number, number];
  ctrl: [number, number, number];
  pathway: string;
  /** +1 if forward flux runs a -> b */
  dir: 1 | -1;
}
export interface Network {
  nodes: NetNode[];
  edges: NetEdge[];
  nodeIndex: Map<string, number>;
  rxnEdges: Map<string, number[]>;
  metEdges: Map<string, number[]>;
  hubs: number[];
}

const CURRENCY = new Set([
  "h_c", "h_e", "h2o_c", "h2o_e", "atp_c", "adp_c", "pi_c", "pi_e", "ppi_c", "amp_c", "nad_c", "nadh_c", "nadp_c", "nadph_c",
  "coa_c", "co2_c", "co2_e", "o2_c", "o2_e", "gtp_c", "gdp_c", "nh4_c", "nh3_c", "nh3_e", "na1_c", "na1_e", "k_c", "k_e", "mg2_c", "mg2_e",
  "ca2_c", "ca2_e", "cl_c", "cl_e", "fe2_c", "fe2_e",
]);

const cache = new WeakMap<object, Network>();

export function buildNetwork(data: Data): Network {
  const hit = cache.get(data.model);
  if (hit) return hit;
  const mi = modelIndex(data);
  const r = mulberry32(4242);
  const metById = new Map(data.model.metabolites.map((m) => [m.id, m]));
  const pw2id = mi.pathName2Id;

  interface RawEdge { rxn: string; a: string; b: string | null; pathway: string }
  const raw: RawEdge[] = [];
  const degree = new Map<string, number>();
  const pwVotes = new Map<string, Map<string, number>>();
  const vote = (met: string, pid: string) => {
    let m = pwVotes.get(met);
    if (!m) pwVotes.set(met, (m = new Map()));
    m.set(pid, (m.get(pid) ?? 0) + 1);
  };
  for (const rx of data.model.reactions) {
    if (rx.pathway === "Biomass") continue;
    const pid = pw2id.get(rx.pathway) ?? "unclear";
    const subs: string[] = [], prods: string[] = [];
    for (const [m, c] of Object.entries(rx.s)) {
      if (CURRENCY.has(m)) continue;
      (c < 0 ? subs : prods).push(m);
    }
    if (rx.id.startsWith("EX_")) {
      const m = Object.keys(rx.s)[0];
      if (!m || CURRENCY.has(m)) continue;
      raw.push({ rxn: rx.id, a: m, b: null, pathway: pid });
      degree.set(m, (degree.get(m) ?? 0) + 1);
      vote(m, pid);
      continue;
    }
    if (!subs.length || !prods.length) continue;
    const n = Math.min(6, Math.max(subs.length, prods.length));
    for (let i = 0; i < n; i++) {
      const a = subs[i % subs.length], b = prods[i % prods.length];
      if (a === b) continue;
      raw.push({ rxn: rx.id, a, b, pathway: pid });
      degree.set(a, (degree.get(a) ?? 0) + 1);
      degree.set(b, (degree.get(b) ?? 0) + 1);
      vote(a, pid); vote(b, pid);
    }
  }
  const ids = [...degree.keys()];
  const nodeIndex = new Map(ids.map((id, i) => [id, i]));
  const pathIds = data.pathways.map((p) => p.id);
  const domPw = (met: string) => {
    let best = "unclear", bv = -1;
    for (const [p, v] of pwVotes.get(met) ?? []) if (v > bv) { bv = v; best = p; }
    return best;
  };
  // pathway anchors on a fibonacci sphere
  const anchors = new Map<string, [number, number, number]>();
  pathIds.forEach((p, i) => {
    const k = i + 0.5, n = pathIds.length;
    const phi = Math.acos(1 - (2 * k) / n), th = Math.PI * (1 + Math.sqrt(5)) * k;
    anchors.set(p, [0.5 * Math.sin(phi) * Math.cos(th), 0.5 * Math.sin(phi) * Math.sin(th), 0.5 * Math.cos(phi)]);
  });
  const nn = ids.length;
  const P = new Float32Array(nn * 3);
  const ext = ids.map((id) => metById.get(id)?.comp === "e" || id.endsWith("_e"));
  const dom = ids.map(domPw);
  for (let i = 0; i < nn; i++) {
    const a = anchors.get(dom[i]) ?? [0, 0, 0];
    if (ext[i]) {
      const d = randDir(r);
      const base = a;
      const bl = Math.hypot(base[0], base[1], base[2]) || 1;
      P[i * 3] = (base[0] / bl) * 0.9 + d[0] * 0.2; P[i * 3 + 1] = (base[1] / bl) * 0.9 + d[1] * 0.2; P[i * 3 + 2] = (base[2] / bl) * 0.9 + d[2] * 0.2;
    } else {
      P[i * 3] = a[0] + gauss(r) * 0.2; P[i * 3 + 1] = a[1] + gauss(r) * 0.2; P[i * 3 + 2] = a[2] + gauss(r) * 0.2;
    }
  }
  const E = raw.filter((e) => e.b !== null).map((e) => [nodeIndex.get(e.a)!, nodeIndex.get(e.b!)!] as const);
  // exchange: pull the external node toward the shell only (handled by projection)
  const L = 0.13;
  const D = new Float32Array(nn * 3);
  const iters = 280;
  for (let it = 0; it < iters; it++) {
    const temp = 0.05 * (1 - it / iters) + 0.002;
    D.fill(0);
    for (let i = 0; i < nn; i++) {
      for (let j = i + 1; j < nn; j++) {
        const dx = P[i * 3] - P[j * 3], dy = P[i * 3 + 1] - P[j * 3 + 1], dz = P[i * 3 + 2] - P[j * 3 + 2];
        const d2 = dx * dx + dy * dy + dz * dz + 1e-5;
        const f = (L * L) / d2;
        D[i * 3] += dx * f; D[i * 3 + 1] += dy * f; D[i * 3 + 2] += dz * f;
        D[j * 3] -= dx * f; D[j * 3 + 1] -= dy * f; D[j * 3 + 2] -= dz * f;
      }
    }
    for (const [i, j] of E) {
      const dx = P[i * 3] - P[j * 3], dy = P[i * 3 + 1] - P[j * 3 + 1], dz = P[i * 3 + 2] - P[j * 3 + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-5;
      const f = (d / L) * 0.55;
      D[i * 3] -= dx * f; D[i * 3 + 1] -= dy * f; D[i * 3 + 2] -= dz * f;
      D[j * 3] += dx * f; D[j * 3 + 1] += dy * f; D[j * 3 + 2] += dz * f;
    }
    for (let i = 0; i < nn; i++) {
      const a = anchors.get(dom[i]) ?? [0, 0, 0];
      D[i * 3] += (a[0] - P[i * 3]) * 0.18; D[i * 3 + 1] += (a[1] - P[i * 3 + 1]) * 0.18; D[i * 3 + 2] += (a[2] - P[i * 3 + 2]) * 0.18;
      const dl = Math.hypot(D[i * 3], D[i * 3 + 1], D[i * 3 + 2]) || 1;
      const cap = Math.min(dl, temp * 8) / dl;
      P[i * 3] += D[i * 3] * cap * temp * 6; P[i * 3 + 1] += D[i * 3 + 1] * cap * temp * 6; P[i * 3 + 2] += D[i * 3 + 2] * cap * temp * 6;
      const rr = Math.hypot(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]) || 1;
      const target = ext[i] ? 0.93 : Math.min(rr, 0.78);
      const k = ext[i] ? target / rr : target / rr;
      P[i * 3] *= k; P[i * 3 + 1] *= k; P[i * 3 + 2] *= k;
    }
  }
  // fit internal nodes into radius 0.8
  let maxR = 0.01;
  for (let i = 0; i < nn; i++) if (!ext[i]) maxR = Math.max(maxR, Math.hypot(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]));
  const fit = 0.8 / maxR;
  const nodes: NetNode[] = ids.map((id, i) => {
    const m = metById.get(id);
    const k = ext[i] ? 1 : fit;
    return {
      id, name: m?.name ?? id, external: ext[i], deg: degree.get(id) ?? 1,
      u: [P[i * 3] * k, P[i * 3 + 1] * k, P[i * 3 + 2] * k], pathway: dom[i],
    };
  });
  const edges: NetEdge[] = [];
  const rxnEdges = new Map<string, number[]>();
  const metEdges = new Map<string, number[]>();
  const push = (rxn: string, mets: string[], e: NetEdge) => {
    const idx = edges.length;
    edges.push(e);
    let l = rxnEdges.get(rxn);
    if (!l) rxnEdges.set(rxn, (l = []));
    l.push(idx);
    for (const m of mets) {
      let q = metEdges.get(m);
      if (!q) metEdges.set(m, (q = []));
      q.push(idx);
    }
  };
  for (const e of raw) {
    const ai = nodeIndex.get(e.a)!;
    const A = nodes[ai].u;
    if (e.b === null) {
      const l = Math.hypot(A[0], A[1], A[2]) || 1;
      const B: [number, number, number] = [(A[0] / l) * 1.2, (A[1] / l) * 1.2, (A[2] / l) * 1.2];
      const rx = mi.rxnById.get(e.rxn)!;
      // exchange reaction A_e <=> : s[A_e] = -1, positive flux = secretion (node -> port), negative = uptake
      const sc = rx.s[e.a] ?? -1;
      push(e.rxn, [e.a], { rxn: e.rxn, a: ai, b: -1, aPos: A, bPos: B, ctrl: [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2], pathway: e.pathway, dir: sc < 0 ? 1 : -1 });
      continue;
    }
    const bi = nodeIndex.get(e.b)!;
    const B = nodes[bi].u;
    const mid: [number, number, number] = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2];
    const dv = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    const rd = randDir(r);
    const cx = dv[1] * rd[2] - dv[2] * rd[1], cy = dv[2] * rd[0] - dv[0] * rd[2], cz = dv[0] * rd[1] - dv[1] * rd[0];
    const cl = Math.hypot(cx, cy, cz) || 1;
    const bulge = 0.025 + r() * 0.05;
    push(e.rxn, [e.a, e.b], { rxn: e.rxn, a: ai, b: bi, aPos: A, bPos: B, ctrl: [mid[0] + (cx / cl) * bulge, mid[1] + (cy / cl) * bulge, mid[2] + (cz / cl) * bulge], pathway: e.pathway, dir: 1 });
  }
  const hubs = nodes.map((n, i) => i).sort((a, b) => nodes[b].deg - nodes[a].deg).slice(0, 14);
  const net: Network = { nodes, edges, nodeIndex, rxnEdges, metEdges, hubs };
  cache.set(data.model, net);
  return net;
}

export function networkAnchor(data: Data, kind: "reaction" | "metabolite", id: string): [number, number, number] | null {
  const net = buildNetwork(data);
  if (kind === "metabolite") {
    const i = net.nodeIndex.get(id);
    return i === undefined ? null : net.nodes[i].u;
  }
  const es = net.rxnEdges.get(id);
  if (!es || !es.length) return null;
  const e = net.edges[es[0]];
  return e.ctrl;
}
