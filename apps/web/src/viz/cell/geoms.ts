import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface Ell {
  c: [number, number, number];
  /** radii (scalar = sphere) */
  r: number | [number, number, number];
  tone?: number;
}
const rad = (e: Ell): [number, number, number] => (typeof e.r === "number" ? [e.r, e.r, e.r] : e.r);

function sdfEll(p: THREE.Vector3, e: Ell): number {
  const r = rad(e);
  const x = (p.x - e.c[0]) / r[0], y = (p.y - e.c[1]) / r[1], z = (p.z - e.c[2]) / r[2];
  return (Math.sqrt(x * x + y * y + z * z) - 1) * Math.min(r[0], r[1], r[2]);
}

/** bake cheap ambient-occlusion by sampling the union SDF of the occluders along the vertex normal */
function bakeAO(pos: ArrayLike<number>, nrm: ArrayLike<number>, occ: Ell[], size: number): Float32Array {
  const n = pos.length / 3;
  const out = new Float32Array(n);
  const p = new THREE.Vector3();
  const ds = [0.22, 0.5, 0.95].map((k) => k * size);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (const d of ds) {
      p.set(pos[i * 3] + nrm[i * 3] * d, pos[i * 3 + 1] + nrm[i * 3 + 1] * d, pos[i * 3 + 2] + nrm[i * 3 + 2] * d);
      let m = 1e9;
      for (const e of occ) m = Math.min(m, sdfEll(p, e));
      acc += Math.min(1, Math.max(0, m / d));
    }
    out[i] = 0.4 + 0.6 * (acc / ds.length);
  }
  return out;
}

function finish(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  geo.deleteAttribute("uv");
  const merged = mergeVertices(geo, 1e-4);
  merged.computeBoundingSphere();
  return merged;
}

/** union of ellipsoids with analytic smooth normals, interior triangles removed, baked AO + per-lobe tone */
export function blobGeometry(parts: Ell[], detail = 1, extraOcc: Ell[] = []): THREE.BufferGeometry {
  const ico = new THREE.IcosahedronGeometry(1, detail); // non-indexed in three r170
  const ip = ico.getAttribute("position") as THREE.BufferAttribute;
  const pos: number[] = [], nrm: number[] = [], tone: number[] = [];
  const v = new THREE.Vector3();
  for (let pi = 0; pi < parts.length; pi++) {
    const e = parts[pi];
    const r = rad(e);
    for (let t = 0; t < ip.count; t += 3) {
      // centroid test against all other parts
      let cx = 0, cy = 0, cz = 0;
      for (let k = 0; k < 3; k++) { cx += ip.getX(t + k) / 3; cy += ip.getY(t + k) / 3; cz += ip.getZ(t + k) / 3; }
      v.set(e.c[0] + cx * r[0], e.c[1] + cy * r[1], e.c[2] + cz * r[2]);
      let inside = false;
      for (let oj = 0; oj < parts.length && !inside; oj++) {
        if (oj === pi) continue;
        if (sdfEll(v, parts[oj]) < -0.01 * Math.min(...rad(parts[oj]))) inside = true;
      }
      if (inside) continue;
      for (let k = 0; k < 3; k++) {
        const qx = ip.getX(t + k), qy = ip.getY(t + k), qz = ip.getZ(t + k);
        pos.push(e.c[0] + qx * r[0], e.c[1] + qy * r[1], e.c[2] + qz * r[2]);
        const nx = qx / r[0], ny = qy / r[1], nz = qz / r[2];
        const l = Math.hypot(nx, ny, nz) || 1;
        nrm.push(nx / l, ny / l, nz / l);
        tone.push(e.tone ?? 0.5);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  const size = Math.max(...parts.map((e) => Math.max(...rad(e))));
  g.setAttribute("aAO", new THREE.BufferAttribute(bakeAO(pos, nrm, [...parts, ...extraOcc], size), 1));
  g.setAttribute("aTone", new THREE.Float32BufferAttribute(tone, 1));
  return finish(g);
}

/** a cylinder part (axis +y), baked with occluder spheres */
function cylPart(rt: number, rb: number, h: number, seg: number, m: THREE.Matrix4, tone: number, occ: Ell[], size: number): THREE.BufferGeometry {
  const c = new THREE.CylinderGeometry(rt, rb, h, seg, 1, false);
  c.applyMatrix4(m);
  const ng = c.toNonIndexed();
  const p = ng.getAttribute("position").array as Float32Array;
  const n = ng.getAttribute("normal").array as Float32Array;
  ng.setAttribute("aAO", new THREE.BufferAttribute(bakeAO(p, n, occ, size), 1));
  ng.setAttribute("aTone", new THREE.Float32BufferAttribute(new Float32Array(p.length / 3).fill(tone), 1));
  ng.deleteAttribute("uv");
  return ng;
}

export function mergeParts(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const ng = list.map((g) => {
    const x = g.index ? g.toNonIndexed() : g;
    x.deleteAttribute("uv");
    return x;
  });
  return finish(mergeGeometries(ng, false)!);
}

// ---------------------------------------------------------------- shapes

export function ribosomeGeometry(lod = 0): THREE.BufferGeometry {
  return blobGeometry(
    [
      { c: [0, -0.12, 0], r: [0.56, 0.44, 0.52], tone: 0.85 }, // 50S body
      { c: [0.02, 0.27, -0.22], r: 0.19, tone: 0.95 }, // central protuberance
      { c: [0.4, 0.16, 0.2], r: [0.12, 0.2, 0.12], tone: 0.95 }, // L7/L12 stalk
      { c: [0.0, 0.52, 0.02], r: [0.4, 0.25, 0.33], tone: 0.2 }, // 30S
      { c: [-0.2, 0.7, 0.1], r: 0.13, tone: 0.2 }, // head
    ],
    lod ? 1 : 3,
  );
}

export const ENZYME_VARIANTS = 6;
export function enzymeGeometry(variant: number, lod = 0): THREE.BufferGeometry {
  const d = (hi: number) => (lod ? Math.max(0, hi - 1) : hi);
  const rr = (n: number, rad_: number, R: number, y = 0): Ell[] =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2;
      return { c: [Math.cos(a) * R, y, Math.sin(a) * R] as [number, number, number], r: rad_, tone: 0.4 + 0.2 * (i % 2) };
    });
  switch (variant) {
    case 0: return blobGeometry([{ c: [0, 0, 0], r: [0.34, 0.3, 0.32], tone: 0.55 }, { c: [0.24, 0.16, 0.08], r: 0.17, tone: 0.8 }], d(2));
    case 1: return blobGeometry([{ c: [-0.2, 0, 0], r: 0.3, tone: 0.45 }, { c: [0.2, 0.02, 0], r: 0.3, tone: 0.65 }], d(2));
    case 2: return blobGeometry([{ c: [0.3, 0, 0], r: 0.25, tone: 0.45 }, { c: [-0.15, 0.26, 0], r: 0.25, tone: 0.6 }, { c: [-0.15, -0.26, 0], r: 0.25, tone: 0.75 }], d(2));
    case 3: return blobGeometry([
      { c: [0.2, 0.2, 0.2], r: 0.24, tone: 0.45 }, { c: [-0.2, -0.2, 0.2], r: 0.24, tone: 0.6 },
      { c: [-0.2, 0.2, -0.2], r: 0.24, tone: 0.7 }, { c: [0.2, -0.2, -0.2], r: 0.24, tone: 0.5 }], d(1));
    case 4: return blobGeometry(Array.from({ length: 4 }, (_, i) => ({ c: [(i - 1.5) * 0.3, (i % 2) * 0.05, 0] as [number, number, number], r: [0.2, 0.2, 0.2] as [number, number, number], tone: 0.4 + 0.15 * i })), d(1));
    default: return blobGeometry(rr(6, 0.19, 0.4), d(1));
  }
}

export function trnaGeometry(): THREE.BufferGeometry {
  const occ: Ell[] = [
    { c: [0, 0.2, 0], r: 0.1 }, { c: [0, -0.1, 0], r: 0.1 }, { c: [0.25, -0.1, 0], r: 0.1 },
  ];
  const a = cylPart(0.07, 0.07, 0.5, 6, new THREE.Matrix4().makeTranslation(0, 0.1, 0), 0.5, occ, 0.3);
  const b = cylPart(0.07, 0.07, 0.4, 6, new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(0.15, -0.14, 0), 0.7, occ, 0.3);
  const cap = blobGeometry([{ c: [0, 0.38, 0], r: 0.1, tone: 0.9 }, { c: [0.36, -0.14, 0], r: 0.1, tone: 0.9 }], 0);
  return mergeParts([a, b, cap]);
}

/** ABC-transporter-like membrane protein; local +y = outward, membrane mid-plane at y = 0 (bilayer ~ +-0.14) */
export function transporterGeometry(): THREE.BufferGeometry {
  const occ: Ell[] = [
    { c: [-0.2, 0, 0], r: 0.27 }, { c: [0.2, 0, 0], r: 0.27 },
    { c: [-0.2, -0.5, 0], r: 0.26 }, { c: [0.2, -0.5, 0], r: 0.26 }, { c: [0, 0.4, 0], r: 0.3 },
  ];
  const t1 = cylPart(0.24, 0.24, 0.5, 10, new THREE.Matrix4().makeTranslation(-0.2, 0.0, 0), 0.6, occ, 0.5);
  const t2 = cylPart(0.24, 0.24, 0.5, 10, new THREE.Matrix4().makeTranslation(0.2, 0.0, 0), 0.5, occ, 0.5);
  const blobs = blobGeometry(
    [
      { c: [-0.2, -0.5, 0], r: [0.27, 0.24, 0.27], tone: 0.3 },
      { c: [0.2, -0.5, 0], r: [0.27, 0.24, 0.27], tone: 0.35 },
      { c: [0, 0.38, 0], r: [0.3, 0.16, 0.26], tone: 0.9 },
    ],
    1,
    occ,
  );
  return mergeParts([t1, t2, blobs]);
}

// ---------------------------------------------------------------- tubes

export interface TubeOut { pos: number[]; nrm: number[]; idx: number[]; t: number[] }
/** swept circle along a polyline using parallel-transport frames; flat end caps omitted (rounded by radius taper) */
export function sweepTube(pts: THREE.Vector3[], radius: (t: number) => number, radial: number, out: TubeOut, baseIndex = 0) {
  const n = pts.length;
  const tang: THREE.Vector3[] = pts.map((_, i) => pts[Math.min(n - 1, i + 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize());
  let nv = new THREE.Vector3(0, 1, 0);
  if (Math.abs(tang[0].y) > 0.9) nv.set(1, 0, 0);
  nv = nv.sub(tang[0].clone().multiplyScalar(nv.dot(tang[0]))).normalize();
  const q = new THREE.Quaternion();
  const bv = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      q.setFromUnitVectors(tang[i - 1], tang[i]);
      nv.applyQuaternion(q).normalize();
    }
    bv.crossVectors(tang[i], nv).normalize();
    const t = i / (n - 1);
    const r = radius(t);
    for (let k = 0; k < radial; k++) {
      const a = (k / radial) * Math.PI * 2;
      const cx = Math.cos(a), cy = Math.sin(a);
      const nx = nv.x * cx + bv.x * cy, ny = nv.y * cx + bv.y * cy, nz = nv.z * cx + bv.z * cy;
      out.pos.push(pts[i].x + nx * r, pts[i].y + ny * r, pts[i].z + nz * r);
      out.nrm.push(nx, ny, nz);
      out.t.push(t);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let k = 0; k < radial; k++) {
      const a = baseIndex + i * radial + k;
      const b = baseIndex + i * radial + ((k + 1) % radial);
      const c = baseIndex + (i + 1) * radial + k;
      const d = baseIndex + (i + 1) * radial + ((k + 1) % radial);
      out.idx.push(a, c, b, b, c, d);
    }
  }
  return pts.map((_, i) => ({ t: tang[i] }));
}
