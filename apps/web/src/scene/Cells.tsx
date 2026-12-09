import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { useStore } from "../store";
import { TANK, clamp, rng } from "./config";
import { cellFrag, cellVert } from "./shaders";

const MAX = 340;
const START = 170;
const POP_HI = 235;
const POP_LO = 120;
const R_IN = TANK.rLiquid - 0.07;
const Y_LO = TANK.y0 + 0.12;
const Y_HI = TANK.y1 - 0.12;

const S = { Free: 0, Grow: 1, Divide: 2, Fade: 3, Born: 4 } as const;

/**
 * Suspended JCVI-syn3A population. Plain typed-array state (no per-cell objects), brownian drift via an
 * Ornstein-Uhlenbeck velocity, a slow convective swirl, periodic division (pinch handled in the vertex shader).
 */
class CellSim {
  px = new Float32Array(MAX);
  py = new Float32Array(MAX);
  pz = new Float32Array(MAX);
  vx = new Float32Array(MAX);
  vy = new Float32Array(MAX);
  vz = new Float32Array(MAX);
  q = new Float32Array(MAX * 4);
  w = new Float32Array(MAX * 3);
  adult = new Float32Array(MAX);
  grow = new Float32Array(MAX);
  age = new Float32Array(MAX);
  cycle = new Float32Array(MAX);
  pinch = new Float32Array(MAX);
  alpha = new Float32Array(MAX);
  tint = new Float32Array(MAX);
  seed = new Float32Array(MAX);
  state = new Uint8Array(MAX);
  active = 0;
  rand = rng(1234);
  gauss = () => {
    const r = this.rand;
    return Math.sqrt(-2 * Math.log(Math.max(1e-9, r()))) * Math.cos(6.2831853 * r());
  };

  constructor() {
    for (let i = 0; i < START; i++) this.spawn(true);
  }

  private free(): number {
    for (let i = 0; i < MAX; i++) if (this.state[i] === S.Free) return i;
    return -1;
  }

  /** place a fresh cell somewhere inside the column */
  spawn(initial = false): number {
    const i = this.free();
    if (i < 0) return -1;
    const r = this.rand;
    const rad = Math.sqrt(r()) * (R_IN - 0.04);
    const a = r() * 6.2831853;
    this.px[i] = Math.cos(a) * rad;
    this.pz[i] = Math.sin(a) * rad;
    this.py[i] = Y_LO + r() * (Y_HI - Y_LO);
    this.vx[i] = this.vy[i] = this.vz[i] = 0;
    this.randomOrient(i);
    this.adult[i] = (0.036 + r() * 0.014) * (r() < 0.12 ? 1.18 : 1);
    this.cycle[i] = 55 + r() * 70;
    this.age[i] = initial ? r() * this.cycle[i] : 0;
    this.grow[i] = clamp(this.age[i] / this.cycle[i], 0, 1);
    this.pinch[i] = 0;
    this.alpha[i] = initial ? 1 : 0;
    this.tint[i] = r() < 0.75 ? r() * 0.3 : 0.5 + r() * 0.5;
    this.seed[i] = r();
    this.state[i] = initial ? S.Grow : S.Born;
    this.active++;
    return i;
  }

  private randomOrient(i: number) {
    const r = this.rand;
    const u1 = r(), u2 = r(), u3 = r();
    const s1 = Math.sqrt(1 - u1), s2 = Math.sqrt(u1);
    const t1 = 6.2831853 * u2, t2 = 6.2831853 * u3;
    this.q[i * 4] = s1 * Math.sin(t1);
    this.q[i * 4 + 1] = s1 * Math.cos(t1);
    this.q[i * 4 + 2] = s2 * Math.sin(t2);
    this.q[i * 4 + 3] = s2 * Math.cos(t2);
    this.w[i * 3] = this.gauss() * 0.12;
    this.w[i * 3 + 1] = this.gauss() * 0.12;
    this.w[i * 3 + 2] = this.gauss() * 0.12;
  }

  private axisOf(i: number, out: [number, number, number]) {
    const x = this.q[i * 4], y = this.q[i * 4 + 1], z = this.q[i * 4 + 2], w = this.q[i * 4 + 3];
    out[0] = 1 - 2 * (y * y + z * z);
    out[1] = 2 * (x * y + z * w);
    out[2] = 2 * (x * z - y * w);
  }

  private divide(i: number) {
    const j = this.free();
    const sc = this.adult[i] * (0.8 + 0.2 * this.grow[i]);
    const ax: [number, number, number] = [0, 0, 0];
    this.axisOf(i, ax);
    const off = 0.8 * sc;
    const cx = this.px[i], cy = this.py[i], cz = this.pz[i];
    // daughter A keeps slot i
    this.px[i] = cx + ax[0] * off;
    this.py[i] = cy + ax[1] * off;
    this.pz[i] = cz + ax[2] * off;
    this.vx[i] += ax[0] * 0.012;
    this.vy[i] += ax[1] * 0.012;
    this.vz[i] += ax[2] * 0.012;
    this.grow[i] = 0;
    this.age[i] = 0;
    this.cycle[i] = 55 + this.rand() * 70;
    this.pinch[i] = 0;
    this.state[i] = S.Grow;
    this.w[i * 3] = this.gauss() * 0.14;
    this.w[i * 3 + 1] = this.gauss() * 0.14;
    this.w[i * 3 + 2] = this.gauss() * 0.14;
    if (j < 0) return;
    // daughter B
    this.px[j] = cx - ax[0] * off;
    this.py[j] = cy - ax[1] * off;
    this.pz[j] = cz - ax[2] * off;
    this.vx[j] = this.vx[i] - ax[0] * 0.024;
    this.vy[j] = this.vy[i] - ax[1] * 0.024;
    this.vz[j] = this.vz[i] - ax[2] * 0.024;
    for (let k = 0; k < 4; k++) this.q[j * 4 + k] = this.q[i * 4 + k];
    this.adult[j] = this.adult[i] * (0.95 + this.rand() * 0.1);
    this.cycle[j] = 55 + this.rand() * 70;
    this.age[j] = 0;
    this.grow[j] = 0;
    this.pinch[j] = 0;
    this.alpha[j] = 1;
    this.tint[j] = this.tint[i];
    this.seed[j] = this.rand();
    this.w[j * 3] = this.gauss() * 0.14;
    this.w[j * 3 + 1] = this.gauss() * 0.14;
    this.w[j * 3 + 2] = this.gauss() * 0.14;
    this.state[j] = S.Grow;
    this.active++;
  }

  step(dt: number, rate: number, activity: number, time: number) {
    const tau = 2.4;
    const sigV = 0.017 * activity;
    const kick = sigV * Math.sqrt((2 * dt) / tau);
    const damp = Math.exp(-dt / tau);
    const rand = this.rand;
    let fading = 0;
    for (let i = 0; i < MAX; i++) {
      const st = this.state[i];
      if (st === S.Free) continue;

      // --- brownian velocity + convective swirl
      let vx = this.vx[i] * damp + this.gauss() * kick;
      let vy = this.vy[i] * damp + this.gauss() * kick * 0.8;
      let vz = this.vz[i] * damp + this.gauss() * kick;
      let x = this.px[i], y = this.py[i], z = this.pz[i];
      const r2 = x * x + z * z;
      const rr = Math.sqrt(r2) + 1e-6;
      // swirl around the axis + slow toroidal convection (up in the core, down near the wall)
      const swirl = 0.018 * (0.4 + rr);
      const hh = (y - Y_LO) / (Y_HI - Y_LO);
      const conv = (0.3 - rr / R_IN) * 0.016 * (0.6 + 0.4 * Math.sin(time * 0.07 + hh * 3.0));
      const fx = (-z / rr) * swirl + (x / rr) * Math.sin(time * 0.11 + y * 1.7) * 0.004;
      const fz = (x / rr) * swirl + (z / rr) * Math.sin(time * 0.11 + y * 1.7) * 0.004;
      x += (vx + fx) * dt;
      y += (vy + conv) * dt;
      z += (vz + fz) * dt;
      // soft confinement
      const nr = Math.sqrt(x * x + z * z);
      if (nr > R_IN - this.adult[i]) {
        const s = (R_IN - this.adult[i]) / nr;
        x *= s;
        z *= s;
        vx *= -0.3;
        vz *= -0.3;
      }
      if (y < Y_LO) { y = Y_LO; vy = Math.abs(vy) * 0.3; }
      if (y > Y_HI) { y = Y_HI; vy = -Math.abs(vy) * 0.3; }
      this.px[i] = x; this.py[i] = y; this.pz[i] = z;
      this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;

      // --- tumbling (slower while dividing so the division axis is stable)
      const spin = st === S.Divide ? 0.15 : 1;
      const wx = this.w[i * 3] * spin, wy = this.w[i * 3 + 1] * spin, wz = this.w[i * 3 + 2] * spin;
      const qx = this.q[i * 4], qy = this.q[i * 4 + 1], qz = this.q[i * 4 + 2], qw = this.q[i * 4 + 3];
      const h = 0.5 * dt;
      let nx = qx + h * (wx * qw + wy * qz - wz * qy);
      let ny = qy + h * (wy * qw + wz * qx - wx * qz);
      let nz = qz + h * (wz * qw + wx * qy - wy * qx);
      let nw = qw + h * (-wx * qx - wy * qy - wz * qz);
      const inv = 1 / Math.hypot(nx, ny, nz, nw);
      this.q[i * 4] = nx * inv; this.q[i * 4 + 1] = ny * inv; this.q[i * 4 + 2] = nz * inv; this.q[i * 4 + 3] = nw * inv;
      // slow angular random walk
      this.w[i * 3] += this.gauss() * 0.03 * Math.sqrt(dt) - this.w[i * 3] * 0.05 * dt;
      this.w[i * 3 + 1] += this.gauss() * 0.03 * Math.sqrt(dt) - this.w[i * 3 + 1] * 0.05 * dt;
      this.w[i * 3 + 2] += this.gauss() * 0.03 * Math.sqrt(dt) - this.w[i * 3 + 2] * 0.05 * dt;

      // --- life cycle
      if (st === S.Born) {
        this.alpha[i] = Math.min(1, this.alpha[i] + dt * 0.5);
        if (this.alpha[i] >= 1) this.state[i] = S.Grow;
      } else if (st === S.Grow) {
        this.age[i] += dt * rate;
        this.grow[i] = clamp(this.age[i] / this.cycle[i], 0, 1);
        if (this.age[i] >= this.cycle[i] && rate > 0.08) {
          this.state[i] = S.Divide;
          this.pinch[i] = 0;
        }
      } else if (st === S.Divide) {
        this.pinch[i] += (dt * rate) / 9;
        if (this.pinch[i] >= 1) {
          this.pinch[i] = 1;
          this.divide(i);
        }
      } else if (st === S.Fade) {
        this.alpha[i] -= dt * 0.5;
        fading++;
        if (this.alpha[i] <= 0) {
          this.state[i] = S.Free;
          this.active--;
        }
      }
    }

    // population control: gently cull / seed so the tank stays alive but never saturates
    if (this.active - fading > POP_HI) {
      for (let tries = 0; tries < 12; tries++) {
        const i = (rand() * MAX) | 0;
        if (this.state[i] === S.Grow) {
          this.state[i] = S.Fade;
          break;
        }
      }
    } else if (this.active < POP_LO) {
      this.spawn(false);
    }
  }

  write(mats: Float32Array, attr: Float32Array): number {
    let n = 0;
    for (let i = 0; i < MAX; i++) {
      const st = this.state[i];
      if (st === S.Free) continue;
      const sc = this.adult[i] * (0.8 + 0.2 * this.grow[i]);
      const x = this.q[i * 4], y = this.q[i * 4 + 1], z = this.q[i * 4 + 2], w = this.q[i * 4 + 3];
      const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
      const o = n * 16;
      mats[o] = (1 - 2 * (yy + zz)) * sc;
      mats[o + 1] = 2 * (xy + wz) * sc;
      mats[o + 2] = 2 * (xz - wy) * sc;
      mats[o + 3] = 0;
      mats[o + 4] = 2 * (xy - wz) * sc;
      mats[o + 5] = (1 - 2 * (xx + zz)) * sc;
      mats[o + 6] = 2 * (yz + wx) * sc;
      mats[o + 7] = 0;
      mats[o + 8] = 2 * (xz + wy) * sc;
      mats[o + 9] = 2 * (yz - wx) * sc;
      mats[o + 10] = (1 - 2 * (xx + yy)) * sc;
      mats[o + 11] = 0;
      mats[o + 12] = this.px[i];
      mats[o + 13] = this.py[i];
      mats[o + 14] = this.pz[i];
      mats[o + 15] = 1;
      const p = this.pinch[i];
      attr[n * 4] = p * p * (3 - 2 * p);
      attr[n * 4 + 1] = this.tint[i];
      attr[n * 4 + 2] = this.alpha[i];
      attr[n * 4 + 3] = this.seed[i];
      n++;
    }
    return n;
  }
}

export default function Cells() {
  const { mesh, sim, attr } = useMemo(() => {
    const geo = new THREE.SphereGeometry(1, 24, 32);
    geo.rotateZ(Math.PI / 2); // poles on local X = division axis
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
    attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("aCell", attr);
    const mat = new THREE.ShaderMaterial({
      vertexShader: cellVert,
      fragmentShader: cellFrag,
      transparent: true,
      depthWrite: false,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, MAX);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    mesh.raycast = () => {};
    mesh.count = 0;
    return { mesh, sim: new CellSim(), attr };
  }, []);

  const smooth = useMemo(() => ({ rate: 1, act: 1 }), []);

  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { __labSim?: unknown }).__labSim = sim;
  }, [sim]);

  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05);
    // tie the population's division tempo to the simulated growth rate
    const st = useStore.getState().state;
    const ratio = st ? clamp(st.sample.muRatio, 0, 1.4) : 0.8;
    const tgtRate = 0.12 + 0.88 * ratio;
    smooth.rate += (tgtRate - smooth.rate) * (1 - Math.exp(-dt / 2));
    const tgtAct = st && (st.sample.phase === "lysed" || st.sample.phase === "starving") ? 0.5 : 1;
    smooth.act += (tgtAct - smooth.act) * (1 - Math.exp(-dt / 3));
    sim.step(dt, smooth.rate, smooth.act, performance.now() / 1000);
    mesh.count = sim.write(mesh.instanceMatrix.array as Float32Array, attr.array as Float32Array);
    mesh.instanceMatrix.needsUpdate = true;
    attr.needsUpdate = true;
  });

  return <primitive object={mesh} />;
}
