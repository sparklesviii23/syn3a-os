import * as THREE from "three";
import type { GeneRecord } from "@syn3a/engine";
import {
  GROUP_COLOR, R_GEN, gauss, groupOf, isMembraneGene, isRibosomalProtein, mulberry32, randDir, randInBall, type Group, type Rng,
} from "./common";
import { ENZYME_VARIANTS, enzymeGeometry, ribosomeGeometry, sweepTube, transporterGeometry, trnaGeometry, type TubeOut } from "./geoms";
import { buildGenome, type GenomeModel } from "./genome";

export interface GeneInfo {
  idx: number;
  /** index among CDS genes (levels arrays), -1 for RNA genes */
  cds: number;
  rec: GeneRecord;
  group: Group;
}

export interface InstPop {
  name: string;
  n: number;
  geometry: THREE.BufferGeometry; // InstancedBufferGeometry
  /** same instance buffers, cheaper base mesh (used by the translucent glass pass) */
  glassGeometry: THREE.BufferGeometry;
  iPos: Float32Array;
  iOff: Float32Array;
  iData: Float32Array; // x scale, y rand, z gene, w seed
  /** pick radius in world units (before per-instance scale) */
  pickR: number;
}

export interface World {
  genes: GeneInfo[];
  idxByMM: Map<string, number>;
  genome: GenomeModel;
  enzymes: InstPop[];
  ribosomes: InstPop;
  trna: InstPop;
  transporters: InstPop;
  strands: THREE.BufferGeometry;
  strandGene: Int16Array;
  strandAnchor: Float32Array;
  strandSeed: Float32Array;
  /** per gene: instance count (enzymes+strands+transporters) for quick checks */
  polysomeGenes: Set<number>;
}

class Packer {
  private grid = new Map<number, number[]>();
  private xs: number[] = [];
  private cell = 1.8;
  private key(ix: number, iy: number, iz: number) { return ((ix + 100) * 256 + (iy + 100)) * 256 + (iz + 100); }
  free(p: [number, number, number], r: number, k = 0.88): boolean {
    const c = this.cell;
    const ix = Math.floor(p[0] / c), iy = Math.floor(p[1] / c), iz = Math.floor(p[2] / c);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) {
      const l = this.grid.get(this.key(ix + a, iy + b, iz + d));
      if (!l) continue;
      for (const i of l) {
        const dx = this.xs[i * 4] - p[0], dy = this.xs[i * 4 + 1] - p[1], dz = this.xs[i * 4 + 2] - p[2];
        const rr = (this.xs[i * 4 + 3] + r) * k;
        if (dx * dx + dy * dy + dz * dz < rr * rr) return false;
      }
    }
    return true;
  }
  add(p: [number, number, number], r: number) {
    const i = this.xs.length / 4;
    this.xs.push(p[0], p[1], p[2], r);
    const k = this.key(Math.floor(p[0] / this.cell), Math.floor(p[1] / this.cell), Math.floor(p[2] / this.cell));
    let l = this.grid.get(k);
    if (!l) this.grid.set(k, (l = []));
    l.push(i);
  }
}

function randQuat(r: Rng): [number, number, number, number] {
  const a = gauss(r), b = gauss(r), c = gauss(r), d = gauss(r);
  const l = Math.hypot(a, b, c, d) || 1;
  return [a / l, b / l, c / l, d / l];
}
function quatFromTo(a: THREE.Vector3, b: THREE.Vector3): [number, number, number, number] {
  const q = new THREE.Quaternion().setFromUnitVectors(a, b);
  return [q.x, q.y, q.z, q.w];
}

interface Buf {
  pos: number[]; off: number[]; rot: number[]; dat: number[]; col: number[];
}
const newBuf = (): Buf => ({ pos: [], off: [], rot: [], dat: [], col: [] });

function toPop(name: string, b: Buf, base: THREE.BufferGeometry, pickR: number, glassBase?: THREE.BufferGeometry): InstPop {
  const n = b.dat.length / 4;
  const iPos = new Float32Array(b.pos), iOff = new Float32Array(b.off), iData = new Float32Array(b.dat);
  const inst = {
    iPos: new THREE.InstancedBufferAttribute(iPos, 3),
    iOff: new THREE.InstancedBufferAttribute(iOff, 3),
    iRot: new THREE.InstancedBufferAttribute(new Float32Array(b.rot), 4),
    iData: new THREE.InstancedBufferAttribute(iData, 4),
    iCol: new THREE.InstancedBufferAttribute(new Float32Array(b.col), 3),
  };
  const make = (src: THREE.BufferGeometry) => {
    const g = new THREE.InstancedBufferGeometry();
    g.index = src.index;
    for (const k of Object.keys(src.attributes)) g.setAttribute(k, src.attributes[k]);
    g.instanceCount = n;
    for (const [k, a] of Object.entries(inst)) g.setAttribute(k, a);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 200);
    return g;
  };
  const geometry = make(base);
  return { name, n, geometry, glassGeometry: glassBase ? make(glassBase) : geometry, iPos, iOff, iData, pickR };
}

const worldCache = new WeakMap<GeneRecord[], World>();

export function buildWorld(genesRec: GeneRecord[]): World {
  const hit = worldCache.get(genesRec);
  if (hit) return hit;
  const r = mulberry32(777);
  const genome = buildGenome(genesRec);
  let cdsN = 0;
  const genes: GeneInfo[] = genesRec.map((rec, idx) => ({ idx, cds: rec.type === "CDS" ? cdsN++ : -1, rec, group: groupOf(rec) }));
  const idxByMM = new Map(genesRec.map((g, i) => [g.mm, i]));
  const packer = new Packer();
  // DNA obstacles (world units at R_GEN)
  for (let i = 0; i < genome.pickPts.length / 3; i++) {
    packer.add([genome.pickPts[i * 3] * R_GEN, genome.pickPts[i * 3 + 1] * R_GEN, genome.pickPts[i * 3 + 2] * R_GEN], 0.62);
  }
  const inside = (p: [number, number, number], r_: number) => Math.hypot(p[0], p[1], p[2]) < R_GEN * 0.95 - r_ - 0.25;
  const locusW = (g: number): [number, number, number] => [genome.geneU[g * 3] * R_GEN, genome.geneU[g * 3 + 1] * R_GEN, genome.geneU[g * 3 + 2] * R_GEN];

  const cds = genes.filter((g) => g.rec.type === "CDS");
  const pickGene = (weights: number[], pool: GeneInfo[], rnd: Rng) => {
    let tot = 0;
    for (const w of weights) tot += w;
    let x = rnd() * tot;
    for (let i = 0; i < pool.length; i++) { x -= weights[i]; if (x <= 0) return pool[i]; }
    return pool[pool.length - 1];
  };

  // ------------------------------------------------ mRNA strands + polysomes
  const strandPool = cds.filter((g) => (g.rec.mrna_copies ?? 0) > 0);
  const strandW = strandPool.map((g) => Math.max(0.02, g.rec.mrna_copies ?? 0));
  const NPOLY = 64, NFREE = 150;
  const tube: TubeOut = { pos: [], nrm: [], idx: [], t: [] };
  const sAnchor: number[] = [], sDat: number[] = [], sCol: number[] = [];
  const strandGene: number[] = [], strandAnchorArr: number[] = [], strandSeedArr: number[] = [];
  const ribo = newBuf();
  const polysomeGenes = new Set<number>();
  const mrnaCol = [0.62, 0.82, 0.8];
  const riboCol = [0.7, 0.57, 0.74];

  const makeStrand = (anchorW: [number, number, number], len: number, nSeg: number, curl: number, rnd: Rng) => {
    const pts: THREE.Vector3[] = [];
    let d = new THREE.Vector3(...randDir(rnd));
    const p = new THREE.Vector3(0, 0, 0);
    const step = len / nSeg;
    for (let i = 0; i <= nSeg; i++) {
      pts.push(p.clone());
      const rd = new THREE.Vector3(...randDir(rnd));
      d = d.multiplyScalar(1 - curl).addScaledVector(rd, curl).normalize();
      // keep strand inside the cell
      const w = p.clone().add(new THREE.Vector3(...anchorW));
      if (w.length() > R_GEN * 0.86) d.addScaledVector(w.normalize(), -0.7).normalize();
      p.addScaledVector(d, step);
    }
    return new THREE.CatmullRomCurve3(pts, false, "centripetal");
  };

  const addStrandGeometry = (curve: THREE.CatmullRomCurve3, anchorU: [number, number, number], gene: number, rnd: number, seed: number, nPts: number) => {
    const pts = curve.getSpacedPoints(nPts);
    const base = tube.pos.length / 3;
    sweepTube(pts, (t) => 0.07 * Math.min(1, 0.5 + 4 * Math.min(t, 1 - t)), 5, tube, base);
    const nv = (tube.pos.length / 3) - base;
    for (let i = 0; i < nv; i++) {
      sAnchor.push(anchorU[0], anchorU[1], anchorU[2]);
      sDat.push(1, rnd, gene, seed);
      sCol.push(mrnaCol[0], mrnaCol[1], mrnaCol[2]);
    }
  };

  let nStrands = 0;
  for (let k = 0; k < NPOLY + NFREE; k++) {
    const poly = k < NPOLY;
    const gi = pickGene(strandW, strandPool, r);
    const lw = locusW(gi.idx);
    let placed = false;
    for (let attempt = 0; attempt < 60 && !placed; attempt++) {
      const spread = poly ? 1.4 + attempt * 0.12 : 2.2 + attempt * 0.2;
      const a: [number, number, number] = [lw[0] + gauss(r) * spread, lw[1] + gauss(r) * spread, lw[2] + gauss(r) * spread];
      if (!inside(a, 4)) continue;
      const len = poly ? 8 + r() * 6 : 2.5 + r() * 4;
      const curve = makeStrand(a, len, 8, poly ? 0.34 : 0.5, r);
      const pts = curve.getSpacedPoints(Math.ceil(len / 0.9));
      const world = pts.map((q) => [q.x + a[0], q.y + a[1], q.z + a[2]] as [number, number, number]);
      if (!world.every((q) => inside(q, 0.3) && packer.free(q, 0.2, 0.8))) continue;
      // ribosomes along the strand
      const rib: { p: THREE.Vector3; q: [number, number, number, number] }[] = [];
      if (poly) {
        const nR = 3 + Math.floor(r() * 5);
        const n = new THREE.Vector3(...randDir(r));
        for (let i = 0; i < nR; i++) {
          const t = (i + 0.6) / (nR + 0.2);
          const pt = curve.getPointAt(Math.min(0.97, t));
          const tg = curve.getTangentAt(Math.min(0.97, t)).normalize();
          const nn = n.clone().sub(tg.clone().multiplyScalar(n.dot(tg))).normalize();
          const bb = new THREE.Vector3().crossVectors(tg, nn).normalize();
          // ribosome local frame: z (channel) along tangent, y (small-subunit side) along nn
          const m = new THREE.Matrix4().makeBasis(bb.clone().negate(), nn, tg);
          const q = new THREE.Quaternion().setFromRotationMatrix(m);
          // offset so the mRNA runs through the cleft (cleft sits at y ~ +0.3 local)
          const ctr = pt.clone().addScaledVector(nn, -0.3);
          rib.push({ p: ctr, q: [q.x, q.y, q.z, q.w] });
        }
        const okRibs = rib.every((rb) => {
          const wp: [number, number, number] = [rb.p.x + a[0], rb.p.y + a[1], rb.p.z + a[2]];
          return inside(wp, 0.6);
        });
        if (!okRibs) continue;
      }
      // commit
      for (const q of world) packer.add(q, 0.16);
      const anchorU: [number, number, number] = [a[0] / R_GEN, a[1] / R_GEN, a[2] / R_GEN];
      const rnd = r(), seed = r();
      addStrandGeometry(curve, anchorU, gi.idx, rnd, seed, Math.max(10, Math.ceil(len / 0.55)));
      strandGene.push(gi.idx);
      strandSeedArr.push(seed);
      strandAnchorArr.push(...anchorU);
      nStrands++;
      if (poly) {
        polysomeGenes.add(gi.idx);
        for (const rb of rib) {
          const wp: [number, number, number] = [rb.p.x + a[0], rb.p.y + a[1], rb.p.z + a[2]];
          packer.add(wp, 0.5);
          ribo.pos.push(...anchorU);
          ribo.off.push(rb.p.x, rb.p.y, rb.p.z);
          ribo.rot.push(...rb.q);
          const tint = 0.95 + 0.1 * r();
          ribo.col.push(riboCol[0] * tint, riboCol[1] * tint, riboCol[2] * tint);
          ribo.dat.push(1.0, rnd, gi.idx, seed);
        }
      }
      placed = true;
    }
  }
  // free ribosomes
  const NFREE_R = 300;
  for (let i = 0, tries = 0; i < NFREE_R && tries < NFREE_R * 40; tries++) {
    const q = randInBall(r, R_GEN * 0.9);
    if (!inside(q, 0.6) || !packer.free(q, 0.58)) continue;
    packer.add(q, 0.58);
    ribo.pos.push(q[0] / R_GEN, q[1] / R_GEN, q[2] / R_GEN);
    ribo.off.push(0, 0, 0);
    ribo.rot.push(...randQuat(r));
    const tint = 0.9 + 0.2 * r();
    ribo.col.push(riboCol[0] * tint, riboCol[1] * tint, riboCol[2] * tint);
    ribo.dat.push(1.0, r(), -1, r());
    i++;
  }

  // ------------------------------------------------ enzymes (soluble complexes)
  const enzPool = cds.filter((g) => !isMembraneGene(g.rec) && !isRibosomalProtein(g.rec));
  const ew = enzPool.map((g) => Math.pow(Math.max(g.rec.protein_copies ?? 0, 1), 0.65));
  const ewSum = ew.reduce((a, b) => a + b, 0);
  const ENZ_TOTAL = 8800;
  const enzBufs = Array.from({ length: ENZYME_VARIANTS }, newBuf);
  const vRad = [0.4, 0.44, 0.42, 0.42, 0.48, 0.5];
  const jobs: { g: GeneInfo; v: number; s: number }[] = [];
  enzPool.forEach((g, i) => {
    const n = Math.max(1, Math.min(70, Math.round((ew[i] / ewSum) * ENZ_TOTAL)));
    const aa = g.rec.aa_length || 250;
    for (let k = 0; k < n; k++) {
      const x = r();
      let v: number;
      if (aa < 160) v = x < 0.65 ? 0 : 1;
      else if (aa < 300) v = x < 0.2 ? 0 : x < 0.55 ? 1 : x < 0.8 ? 2 : 4;
      else if (aa < 480) v = x < 0.3 ? 2 : x < 0.6 ? 3 : x < 0.8 ? 1 : 4;
      else v = x < 0.35 ? 3 : x < 0.65 ? 5 : x < 0.85 ? 4 : 2;
      const s = Math.min(1.35, Math.max(0.62, Math.cbrt(aa / 330))) * 0.82 * (0.92 + 0.16 * r());
      jobs.push({ g, v, s });
    }
  });
  jobs.sort((a, b) => b.s * vRad[b.v] - a.s * vRad[a.v]);
  for (const j of jobs) {
    const rad = vRad[j.v] * j.s;
    const lw = locusW(j.g.idx);
    const near = r() < 0.3;
    for (let t = 0; t < 40; t++) {
      const q: [number, number, number] = near
        ? [lw[0] + gauss(r) * (2.2 + t * 0.15), lw[1] + gauss(r) * (2.2 + t * 0.15), lw[2] + gauss(r) * (2.2 + t * 0.15)]
        : randInBall(r, R_GEN * 0.92);
      if (!inside(q, rad) || !packer.free(q, rad)) continue;
      packer.add(q, rad);
      const b = enzBufs[j.v];
      b.pos.push(q[0] / R_GEN, q[1] / R_GEN, q[2] / R_GEN);
      b.off.push(0, 0, 0);
      b.rot.push(...randQuat(r));
      const base = GROUP_COLOR[j.g.group];
      const tint = 0.88 + 0.24 * r();
      b.col.push(Math.min(1, base[0] * tint), Math.min(1, base[1] * tint), Math.min(1, base[2] * tint));
      b.dat.push(j.s, r(), j.g.idx, r());
      break;
    }
  }

  // ------------------------------------------------ tRNA cloud
  const trnaGenes = genes.filter((g) => g.rec.type === "tRNA");
  const trna = newBuf();
  for (let i = 0, tries = 0; i < 1100 && tries < 1100 * 25; tries++) {
    const q = randInBall(r, R_GEN * 0.92);
    if (!inside(q, 0.3) || !packer.free(q, 0.26, 0.8)) continue;
    packer.add(q, 0.26);
    trna.pos.push(q[0] / R_GEN, q[1] / R_GEN, q[2] / R_GEN);
    trna.off.push(0, 0, 0);
    trna.rot.push(...randQuat(r));
    const tint = 0.9 + 0.2 * r();
    trna.col.push(0.86 * tint, 0.64 * tint, 0.6 * tint);
    trna.dat.push(1.0, r(), trnaGenes.length ? trnaGenes[Math.floor(r() * trnaGenes.length)].idx : -1, r());
    i++;
  }

  // ------------------------------------------------ transporters in the membrane
  const memPool = cds.filter((g) => isMembraneGene(g.rec));
  const mw = memPool.map((g) => Math.pow(Math.max(g.rec.protein_copies ?? 0, 1), 0.6));
  const mwSum = mw.reduce((a, b) => a + b, 0);
  const trp = newBuf();
  const NMEM = 460;
  const placedDirs: [number, number, number][] = [];
  memPool.forEach((g, i) => {
    const n = Math.max(1, Math.round((mw[i] / mwSum) * NMEM));
    for (let k = 0; k < n; k++) {
      for (let t = 0; t < 30; t++) {
        const d = randDir(r);
        let ok = true;
        for (const o of placedDirs) {
          if (d[0] * o[0] + d[1] * o[1] + d[2] * o[2] > 0.992) { ok = false; break; }
        }
        if (!ok) continue;
        placedDirs.push(d);
        trp.pos.push(d[0], d[1], d[2]);
        trp.off.push(0, 0, 0);
        const q = quatFromTo(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...d));
        const roll = new THREE.Quaternion(...q).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * Math.PI * 2));
        trp.rot.push(roll.x, roll.y, roll.z, roll.w);
        const base = GROUP_COLOR[g.group === "membrane" ? "membrane" : g.group];
        const tint = 1.12 + 0.2 * r();
        trp.col.push(Math.min(1, base[0] * tint), Math.min(1, base[1] * tint), Math.min(1, base[2] * tint));
        trp.dat.push(0.85, r(), g.idx, r());
        break;
      }
    }
  });

  // ------------------------------------------------ assemble
  const strands = new THREE.BufferGeometry();
  strands.setAttribute("position", new THREE.Float32BufferAttribute(tube.pos, 3));
  strands.setAttribute("normal", new THREE.Float32BufferAttribute(tube.nrm, 3));
  strands.setAttribute("iPos", new THREE.Float32BufferAttribute(sAnchor, 3));
  strands.setAttribute("iData", new THREE.Float32BufferAttribute(sDat, 4));
  strands.setAttribute("iCol", new THREE.Float32BufferAttribute(sCol, 3));
  strands.setAttribute("aAO", new THREE.Float32BufferAttribute(new Float32Array(tube.pos.length / 3).fill(0.9), 1));
  strands.setAttribute("aTone", new THREE.Float32BufferAttribute(new Float32Array(tube.pos.length / 3).fill(0.5), 1));
  strands.setIndex(tube.idx);
  strands.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 200);

  const world: World = {
    genes, idxByMM, genome,
    enzymes: enzBufs.map((b, i) => toPop(`enzyme${i}`, b, enzymeGeometry(i), vRad[i], enzymeGeometry(i, 1))),
    ribosomes: toPop("ribosome", ribo, ribosomeGeometry(), 0.62, ribosomeGeometry(1)),
    trna: toPop("trna", trna, trnaGeometry(), 0.3),
    transporters: toPop("transporter", trp, transporterGeometry(), 0.5),
    strands, strandGene: Int16Array.from(strandGene), strandAnchor: Float32Array.from(strandAnchorArr), strandSeed: Float32Array.from(strandSeedArr),
    polysomeGenes,
  };
  worldCache.set(genesRec, world);
  return world;
}
