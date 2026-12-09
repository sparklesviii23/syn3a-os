import * as THREE from "three";

/** Shared layout constants for the lab scene (metres; floor at y = 0, tank axis = world Y at x = z = 0). */
export const TANK = {
  /** liquid column */
  rLiquid: 0.95,
  rGlassIn: 0.972,
  rGlassOut: 1.0,
  y0: 0.44,
  y1: 3.36,
  baseTop: 0.44,
  capBottom: 3.36,
  capTop: 3.8,
};

export const LIQUID_TEAL = new THREE.Color("#35d3d0");

/** The research console: a glass-and-aluminium display on a slim pylon beside the tank. */
export const SCREEN = (() => {
  const w = 1.38;
  const h = 0.8118;
  const pos = new THREE.Vector3(2.05, 1.36, 1.1);
  const yaw = -0.3;
  const tilt = -0.2; // leans back, face looks slightly up
  const e = new THREE.Euler(tilt, yaw, 0, "YXZ");
  const q = new THREE.Quaternion().setFromEuler(e);
  const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  return { w, h, pos, yaw, tilt, euler: e, quat: q, normal, up, right };
})();

/** Camera framing for the lab (idle) pose. */
export const LAB_CAM = {
  pos: new THREE.Vector3(1.0, 1.65, 8.6),
  target: new THREE.Vector3(0.95, 1.82, 0),
  fov: 34,
};

/** Smooth progress curves */
export const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const easeInOut = (t: number) => t * t * t * (t * (t * 6 - 15) + 10); // smootherstep
export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** tiny seeded rng (mulberry32) so scene content is stable between reloads */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const labTime = () => performance.now() / 1000;
