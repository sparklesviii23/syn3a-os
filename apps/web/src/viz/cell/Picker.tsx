import { useEffect } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import { useStore } from "../../store";
import type { InstPop, World } from "./population";
import { U } from "./shaders";
import { V, hoverBus } from "./vizState";
import { buildNetwork } from "./networkLayout";

interface Hit { t: number; gene: number; kind: string; label?: string; sub?: string; sel?: { kind: "metabolite" | "reaction"; id: string } }

function raySphere(o: THREE.Vector3, d: THREE.Vector3, cx: number, cy: number, cz: number, r: number): number {
  const ox = cx - o.x, oy = cy - o.y, oz = cz - o.z;
  const t = ox * d.x + oy * d.y + oz * d.z;
  if (t < 0) return -1;
  const d2 = ox * ox + oy * oy + oz * oz - t * t;
  if (d2 > r * r) return -1;
  return t - Math.sqrt(r * r - d2);
}

/** CPU picking against instance centres (no GPU readback): genes, enzymes, ribosomes on polysomes, mRNAs, transporters */
export default function Picker({ world }: { world: World }) {
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    const el = gl.domElement;
    const ndc = new THREE.Vector2();
    const rc = new THREE.Raycaster();
    const scale = () => V.R * (1 - 0.07 * V.shrink);
    const plane = U.uPlane.value;

    const netHit = (o: THREE.Vector3, d: THREE.Vector3): Hit | null => {
      const data = useStore.getState().data;
      if (!data || V.meso < 0.5) return null;
      const net = buildNetwork(data);
      const R = scale();
      const sliceOn = U.uSliceOn.value > 0.5;
      let best: Hit | null = null;
      for (let i = 0; i < net.nodes.length; i++) {
        const n = net.nodes[i];
        const x = n.u[0] * R, y = n.u[1] * R, z = n.u[2] * R;
        if (sliceOn && x * plane.x + y * plane.y + z * plane.z > plane.w) continue;
        const t = raySphere(o, d, x, y, z, (n.external ? 0.2 : 0.14) + 0.04 * Math.sqrt(n.deg) + 0.25);
        if (t >= 0 && (!best || t < best.t)) best = { t, gene: -1, kind: n.external ? "metabolite · extracellular" : "metabolite", label: n.id, sub: n.name, sel: { kind: "metabolite", id: n.id } };
      }
      if (best) return best;
      for (let i = 0; i < net.edges.length; i++) {
        const e = net.edges[i];
        for (const f of [0.25, 0.5, 0.75]) {
          const it = 1 - f;
          const x = (it * it * e.aPos[0] + 2 * it * f * e.ctrl[0] + f * f * e.bPos[0]) * R;
          const y = (it * it * e.aPos[1] + 2 * it * f * e.ctrl[1] + f * f * e.bPos[1]) * R;
          const z = (it * it * e.aPos[2] + 2 * it * f * e.ctrl[2] + f * f * e.bPos[2]) * R;
          if (sliceOn && x * plane.x + y * plane.y + z * plane.z > plane.w) continue;
          const t = raySphere(o, d, x, y, z, 0.3);
          if (t >= 0 && (!best || t < best.t)) best = { t, gene: -1, kind: `reaction · ${e.pathway}`, label: e.rxn, sub: data.model.reactions.find((r) => r.id === e.rxn)?.name, sel: { kind: "reaction", id: e.rxn } };
        }
      }
      return best;
    };

    const scan = (o: THREE.Vector3, d: THREE.Vector3): Hit | null => {
      const nh = netHit(o, d);
      if (nh) return nh;
      const R = scale();
      const sliceOn = U.uSliceOn.value > 0.5;
      let best: Hit | null = null;
      const consider = (t: number, gene: number, kind: string) => {
        if (t >= 0 && (!best || t < best.t)) best = { t, gene, kind };
      };
      const sliced = (x: number, y: number, z: number) => sliceOn && x * plane.x + y * plane.y + z * plane.z > plane.w;
      const pop = (p: InstPop, frac: number, kind: string, offs: boolean) => {
        const n = p.n;
        for (let i = 0; i < n; i++) {
          const g = p.iData[i * 4 + 2];
          if (g < 0) continue;
          if (p.iData[i * 4 + 1] >= frac) continue;
          const cx = p.iPos[i * 3] * R + (offs ? p.iOff[i * 3] : 0), cy = p.iPos[i * 3 + 1] * R + (offs ? p.iOff[i * 3 + 1] : 0), cz = p.iPos[i * 3 + 2] * R + (offs ? p.iOff[i * 3 + 2] : 0);
          if (sliced(cx, cy, cz)) continue;
          const t = raySphere(o, d, cx, cy, cz, p.pickR * p.iData[i * 4] * 1.15);
          if (t >= 0) consider(t, g, kind);
        }
      };
      for (const p of world.enzymes) pop(p, V.fracV, "enzyme", false);
      pop(world.ribosomes, V.fracRib, "ribosome · translating", true);
      pop(world.transporters, V.fracMem, "membrane protein", false);
      // mRNA strands (anchor only)
      for (let i = 0; i < world.strandGene.length; i++) {
        const cx = world.strandAnchor[i * 3] * R, cy = world.strandAnchor[i * 3 + 1] * R, cz = world.strandAnchor[i * 3 + 2] * R;
        if (sliced(cx, cy, cz)) continue;
        const t = raySphere(o, d, cx, cy, cz, 0.7);
        if (t >= 0) consider(t, world.strandGene[i], "mRNA");
      }
      // DNA: closest approach of the ray to the decimated centreline
      const gp = world.genome.pickPts;
      let bi = -1, bt = 0, bd = 0.55;
      for (let i = 0; i < gp.length / 3; i++) {
        const x = gp[i * 3] * R, y = gp[i * 3 + 1] * R, z = gp[i * 3 + 2] * R;
        if (sliced(x, y, z)) continue;
        const ox = x - o.x, oy = y - o.y, oz = z - o.z;
        const t = ox * d.x + oy * d.y + oz * d.z;
        if (t < 0) continue;
        const d2 = ox * ox + oy * oy + oz * oz - t * t;
        if (d2 < bd * bd) { bd = Math.sqrt(d2); bi = i; bt = t; }
      }
      if (bi >= 0) {
        const g = world.genome.geneAtS(world.genome.pickS[bi]);
        if (g >= 0) consider(bt - 0.2, g, "DNA locus");
      }
      return best;
    };

    let down: { x: number; y: number; t: number } | null = null;
    let lastMove = 0;
    const rect = () => el.getBoundingClientRect();
    const pickAt = (cx: number, cy: number): Hit | null => {
      const r = rect();
      ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      rc.setFromCamera(ndc, camera);
      return scan(rc.ray.origin, rc.ray.direction);
    };
    const onMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastMove < 40 || e.buttons) return;
      lastMove = now;
      const h = pickAt(e.clientX, e.clientY);
      if (h) {
        const r = rect();
        hoverBus.set({ gene: h.gene, kind: h.kind, label: h.label, sub: h.sub, x: e.clientX - r.left, y: e.clientY - r.top });
        el.style.cursor = "pointer";
      } else {
        hoverBus.set(null);
        el.style.cursor = "";
      }
    };
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; };
    const onUp = (e: PointerEvent) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const dt = performance.now() - down.t;
      down = null;
      if (moved > 5 || dt > 600) return;
      const h = pickAt(e.clientX, e.clientY);
      const st = useStore.getState();
      if (h && h.sel) {
        st.select(h.sel);
      } else if (h && st.data && h.gene >= 0) {
        st.select({ kind: "gene", id: st.data.genes[h.gene].mm });
      } else if (st.selection && !h) {
        st.select(null);
      }
    };
    const onLeave = () => hoverBus.set(null);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointerleave", onLeave);
    return () => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointerleave", onLeave);
      hoverBus.set(null);
    };
  }, [gl, camera, world]);
  return null;
}
