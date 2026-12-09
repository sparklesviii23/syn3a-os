import * as THREE from "three";
import type { GeneRecord } from "@syn3a/engine";
import { GENOME_BP, GROUP_COLOR, groupOf, mulberry32, randDir, R0_UNITS } from "./common";

export interface GenomeModel {
  /** tube geometry; attributes: position(world offset), normal, iPos(u-space center), iData(x=1,y=0,z=gene,w=s), iCol, aAO, aTone */
  geometry: THREE.BufferGeometry;
  /** decimated centerline (u-space) with param s, for CPU picking */
  pickPts: Float32Array;
  pickS: Float32Array;
  /** per gene (genes.json index): locus midpoint in u-space */
  geneU: Float32Array;
  geneS: Float32Array;
  /** gene idx for a ring param s (-1 intergenic) */
  geneAtS(s: number): number;
  curve: THREE.CatmullRomCurve3;
  /** u-space point on the genome ring for ring parameter s */
  pointAt(s: number, out?: THREE.Vector3): THREE.Vector3;
}

const NUC_R = 0.58; // nucleoid radius (u)

function buildChain(N: number, seed: number): Float32Array {
  const r = mulberry32(seed);
  const step = 0.112;
  const p = new Float32Array(N * 3);
  let x = 0.1, y = 0.0, z = 0.05;
  let d = randDir(r);
  for (let i = 0; i < N; i++) {
    p[i * 3] = x; p[i * 3 + 1] = y; p[i * 3 + 2] = z;
    const rd = randDir(r);
    let dx = d[0] * 0.8 + rd[0] * 0.6, dy = d[1] * 0.8 + rd[1] * 0.6, dz = d[2] * 0.8 + rd[2] * 0.6;
    const rl = Math.hypot(x, y, z);
    if (rl > NUC_R * 0.78) {
      const k = 0.9 * ((rl - NUC_R * 0.78) / (NUC_R * 0.22));
      dx -= (x / rl) * k; dy -= (y / rl) * k; dz -= (z / rl) * k;
    }
    const l = Math.hypot(dx, dy, dz) || 1;
    d = [dx / l, dy / l, dz / l];
    x += d[0] * step; y += d[1] * step; z += d[2] * step;
  }
  // close the loop: distribute the end-to-end gap linearly
  const gx = x - p[0], gy = y - p[1], gz = z - p[2];
  for (let i = 0; i < N; i++) {
    const k = i / N;
    p[i * 3] -= gx * k; p[i * 3 + 1] -= gy * k; p[i * 3 + 2] -= gz * k;
  }
  // relaxation: smoothing + bond length + excluded volume + confinement
  const dmin = 0.085;
  for (let it = 0; it < 70; it++) {
    for (let i = 0; i < N; i++) {
      const a = ((i - 1 + N) % N) * 3, b = ((i + 1) % N) * 3, c = i * 3;
      for (let k = 0; k < 3; k++) p[c + k] += 0.14 * (0.5 * (p[a + k] + p[b + k]) - p[c + k]);
    }
    const cell = dmin;
    const grid = new Map<number, number[]>();
    const key = (ix: number, iy: number, iz: number) => ((ix + 64) * 128 + (iy + 64)) * 128 + (iz + 64);
    for (let i = 0; i < N; i++) {
      const k = key(Math.floor(p[i * 3] / cell), Math.floor(p[i * 3 + 1] / cell), Math.floor(p[i * 3 + 2] / cell));
      let l = grid.get(k);
      if (!l) grid.set(k, (l = []));
      l.push(i);
    }
    for (let i = 0; i < N; i++) {
      const ix = Math.floor(p[i * 3] / cell), iy = Math.floor(p[i * 3 + 1] / cell), iz = Math.floor(p[i * 3 + 2] / cell);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
        const l = grid.get(key(ix + a, iy + b, iz + c));
        if (!l) continue;
        for (const j of l) {
          if (j <= i) continue;
          const sep = Math.min(j - i, N - (j - i));
          if (sep < 7) continue;
          const dx = p[i * 3] - p[j * 3], dy = p[i * 3 + 1] - p[j * 3 + 1], dz = p[i * 3 + 2] - p[j * 3 + 2];
          const dd = Math.hypot(dx, dy, dz);
          if (dd < dmin && dd > 1e-6) {
            const f = ((dmin - dd) / dd) * 0.35;
            p[i * 3] += dx * f; p[i * 3 + 1] += dy * f; p[i * 3 + 2] += dz * f;
            p[j * 3] -= dx * f; p[j * 3 + 1] -= dy * f; p[j * 3 + 2] -= dz * f;
          }
        }
      }
    }
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      const dx = p[j * 3] - p[i * 3], dy = p[j * 3 + 1] - p[i * 3 + 1], dz = p[j * 3 + 2] - p[i * 3 + 2];
      const dd = Math.hypot(dx, dy, dz) || 1;
      const f = ((dd - step) / dd) * 0.25;
      p[i * 3] += dx * f; p[i * 3 + 1] += dy * f; p[i * 3 + 2] += dz * f;
      p[j * 3] -= dx * f; p[j * 3 + 1] -= dy * f; p[j * 3 + 2] -= dz * f;
    }
    for (let i = 0; i < N; i++) {
      const l = Math.hypot(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
      if (l > NUC_R) {
        const k = NUC_R / l;
        p[i * 3] *= k; p[i * 3 + 1] *= k; p[i * 3 + 2] *= k;
      }
    }
  }
  return p;
}

let cache: WeakMap<GeneRecord[], GenomeModel> = new WeakMap();

export function buildGenome(genes: GeneRecord[]): GenomeModel {
  const hit = cache.get(genes);
  if (hit) return hit;
  const N = 1500;
  const chain = buildChain(N, 20240611);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < N; i++) pts.push(new THREE.Vector3(chain[i * 3], chain[i * 3 + 1], chain[i * 3 + 2]));
  const curve = new THREE.CatmullRomCurve3(pts, true, "centripetal");

  // gene lookup along ring
  const order = genes.map((g, i) => i).sort((a, b) => genes[a].start - genes[b].start);
  const starts = order.map((i) => genes[i].start);
  const ends = order.map((i) => genes[i].end);
  const geneAtBp = (bp: number): number => {
    let lo = 0, hi = order.length - 1, ans = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (starts[m] <= bp) { ans = m; lo = m + 1; } else hi = m - 1;
    }
    if (ans >= 0 && bp <= ends[ans]) return order[ans];
    return -1;
  };
  const geneAtS = (s: number) => geneAtBp(Math.floor(((s % 1) + 1) % 1 * GENOME_BP) + 1);

  const M = N * 4; // samples
  const sample = (j: number) => curve.getPoint(j / M);
  const P: THREE.Vector3[] = [];
  for (let j = 0; j < M; j++) P.push(sample(j));
  // tangents + parallel transport frame (closed, twist-corrected)
  const T: THREE.Vector3[] = P.map((_, j) => P[(j + 1) % M].clone().sub(P[(j - 1 + M) % M]).normalize());
  const Nv: THREE.Vector3[] = new Array(M);
  let n0 = new THREE.Vector3(0, 1, 0);
  if (Math.abs(T[0].y) > 0.9) n0.set(1, 0, 0);
  n0.sub(T[0].clone().multiplyScalar(n0.dot(T[0]))).normalize();
  Nv[0] = n0;
  const q = new THREE.Quaternion();
  for (let j = 1; j < M; j++) {
    q.setFromUnitVectors(T[j - 1], T[j]);
    Nv[j] = Nv[j - 1].clone().applyQuaternion(q).normalize();
  }
  q.setFromUnitVectors(T[M - 1], T[0]);
  const nEnd = Nv[M - 1].clone().applyQuaternion(q).normalize();
  const cosA = THREE.MathUtils.clamp(nEnd.dot(n0), -1, 1);
  let ang = Math.acos(cosA);
  if (new THREE.Vector3().crossVectors(nEnd, n0).dot(T[0]) < 0) ang = -ang;
  for (let j = 0; j < M; j++) Nv[j].applyAxisAngle(T[j], (ang * j) / M);

  const radial = 12;
  const tubeR = 0.2;
  const helixA = 0.13;
  const helixLambda = 0.9; // world units per turn
  const pos = new Float32Array(M * radial * 3);
  const nrm = new Float32Array(M * radial * 3);
  const cen = new Float32Array(M * radial * 3);
  const dat = new Float32Array(M * radial * 4);
  const col = new Float32Array(M * radial * 3);
  const ao = new Float32Array(M * radial).fill(0.95);
  const tone = new Float32Array(M * radial).fill(0.5);
  const B = new THREE.Vector3();
  let arc = 0;
  const geneU = new Float32Array(genes.length * 3);
  const geneS = new Float32Array(genes.length);
  const gcount = new Uint32Array(genes.length);
  for (let j = 0; j < M; j++) {
    if (j > 0) arc += P[j].distanceTo(P[j - 1]) * R0_UNITS;
    B.crossVectors(T[j], Nv[j]).normalize();
    const ph = (arc / helixLambda) * Math.PI * 2;
    const hx = (Nv[j].x * Math.cos(ph) + B.x * Math.sin(ph)) * helixA;
    const hy = (Nv[j].y * Math.cos(ph) + B.y * Math.sin(ph)) * helixA;
    const hz = (Nv[j].z * Math.cos(ph) + B.z * Math.sin(ph)) * helixA;
    const s = j / M;
    const gi = geneAtS(s);
    if (gi >= 0) {
      geneU[gi * 3] += P[j].x; geneU[gi * 3 + 1] += P[j].y; geneU[gi * 3 + 2] += P[j].z; gcount[gi]++;
    }
    let c: [number, number, number];
    if (gi >= 0) {
      const g = genes[gi];
      const base = GROUP_COLOR[groupOf(g)];
      const k = g.strand >= 0 ? 1.1 : 0.82;
      c = [Math.min(1, base[0] * k * 1.15), Math.min(1, base[1] * k * 1.1), Math.min(1, base[2] * k)];
    } else c = [0.42, 0.47, 0.52];
    // bp-pitch banding hint
    const band = 0.92 + 0.08 * Math.sin(arc * 9.0);
    for (let k = 0; k < radial; k++) {
      const a = (k / radial) * Math.PI * 2;
      const cx = Math.cos(a), cy = Math.sin(a);
      const nx = Nv[j].x * cx + B.x * cy, ny = Nv[j].y * cx + B.y * cy, nz = Nv[j].z * cx + B.z * cy;
      const o = (j * radial + k) * 3;
      pos[o] = hx + nx * tubeR; pos[o + 1] = hy + ny * tubeR; pos[o + 2] = hz + nz * tubeR;
      nrm[o] = nx; nrm[o + 1] = ny; nrm[o + 2] = nz;
      cen[o] = P[j].x; cen[o + 1] = P[j].y; cen[o + 2] = P[j].z;
      const d = (j * radial + k) * 4;
      dat[d] = 1; dat[d + 1] = 0; dat[d + 2] = gi; dat[d + 3] = s;
      col[o] = c[0] * band; col[o + 1] = c[1] * band; col[o + 2] = c[2] * band;
    }
  }
  for (let i = 0; i < genes.length; i++) {
    if (gcount[i]) {
      geneU[i * 3] /= gcount[i]; geneU[i * 3 + 1] /= gcount[i]; geneU[i * 3 + 2] /= gcount[i];
      geneS[i] = ((genes[i].start + genes[i].end) * 0.5) / GENOME_BP;
    } else {
      const pt = curve.getPoint(((genes[i].start + genes[i].end) * 0.5) / GENOME_BP);
      geneU[i * 3] = pt.x; geneU[i * 3 + 1] = pt.y; geneU[i * 3 + 2] = pt.z;
      geneS[i] = ((genes[i].start + genes[i].end) * 0.5) / GENOME_BP;
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < M; j++) {
    const j2 = (j + 1) % M;
    for (let k = 0; k < radial; k++) {
      const k2 = (k + 1) % radial;
      const a = j * radial + k, b = j * radial + k2, c = j2 * radial + k, d = j2 * radial + k2;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute("iPos", new THREE.BufferAttribute(cen, 3));
  geo.setAttribute("iData", new THREE.BufferAttribute(dat, 4));
  geo.setAttribute("iCol", new THREE.BufferAttribute(col, 3));
  geo.setAttribute("aAO", new THREE.BufferAttribute(ao, 1));
  geo.setAttribute("aTone", new THREE.BufferAttribute(tone, 1));
  geo.setIndex(idx);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 30);

  const dec = 3;
  const pickN = Math.floor(M / dec);
  const pickPts = new Float32Array(pickN * 3);
  const pickS = new Float32Array(pickN);
  for (let i = 0; i < pickN; i++) {
    const j = i * dec;
    pickPts[i * 3] = P[j].x; pickPts[i * 3 + 1] = P[j].y; pickPts[i * 3 + 2] = P[j].z;
    pickS[i] = j / M;
  }
  const model: GenomeModel = {
    geometry: geo, pickPts, pickS, geneU, geneS, geneAtS, curve,
    pointAt: (s, out = new THREE.Vector3()) => curve.getPoint(((s % 1) + 1) % 1, out),
  };
  cache.set(genes, model);
  return model;
}
