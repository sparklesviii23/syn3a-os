import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { useStore } from "../../store";
import { GENE_TEX_W, STRUCT_SLOT } from "./common";
import { resolveGene, resolveProbes, resolveSelection } from "./selection";
import { GLOW, U, crowdMats, geneTex, geneTexData, hex3 } from "./shaders";
import { V } from "./vizState";
import type { World } from "./population";

const BG_OBS = hex3("#04070b");
const BG_CLI = hex3("#e8eef2");
const TINT_OBS = new THREE.Vector3(0.36, 0.62, 0.82);
const TINT_CLI = new THREE.Vector3(0.36, 0.46, 0.6);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const sstep = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const AXIS = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] } as const;

const MOTION: Record<string, number> = { growing: 1, dividing: 1.1, stressed: 1.4, starving: 0.3, arrested: 0.12, lysed: 1.6 };

/** per-frame bridge: store -> shared uniforms + gene state texture. Renders nothing. */
export default function Driver({ world }: { world: World }) {
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const keys = useRef({ levels: null as unknown, sel: "", ko: "", probes: null as unknown, probeActive: false, data: null as unknown, tm: -1, axis: "", enabled: false });
  const themeMix = useRef(useStore.getState().theme === "clinical" ? 1 : 0);
  const bg = useRef(new THREE.Color());

  useEffect(() => {
    V.world = world;
    if (import.meta.env.DEV) (window as unknown as { __world: unknown }).__world = world;
    return () => { V.world = null; };
  }, [world]);

  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.1);
    const st = useStore.getState();
    const data = st.data;
    if (!data) return;
    const k = keys.current;
    const sample = st.state?.sample;
    V.clock += dt;
    U.uClock.value = V.clock;

    // ---- theme
    const tTarget = st.theme === "clinical" ? 1 : 0;
    themeMix.current += (tTarget - themeMix.current) * Math.min(1, dt * 6);
    const tm = themeMix.current;
    V.theme = st.theme;
    U.uTheme.value = tm;
    const fx = BG_OBS.x + (BG_CLI.x - BG_OBS.x) * tm, fy = BG_OBS.y + (BG_CLI.y - BG_OBS.y) * tm, fz = BG_OBS.z + (BG_CLI.z - BG_OBS.z) * tm;
    U.uFogColor.value.set(fx, fy, fz);
    bg.current.setRGB(fx, fy, fz, THREE.SRGBColorSpace);
    if (!(scene.background instanceof THREE.Color)) scene.background = bg.current;
    else scene.background.copy(bg.current);
    if (Math.abs(tm - k.tm) > 1e-4) {
      k.tm = tm;
      for (const m of crowdMats) {
        const kind = m.userData.kind as keyof typeof GLOW;
        m.uniforms.uGlowCol.value.lerpVectors(GLOW[kind].obsidian, GLOW[kind].clinical, tm);
        m.uniforms.uGlassTint.value.lerpVectors(TINT_OBS, TINT_CLI, tm);
      }
    }

    // ---- sample-derived morphology
    const phase = sample?.phase ?? "growing";
    V.phase = phase;
    const vol = sample?.volume ?? 1;
    // clamp: blocked-division knockouts let the model volume grow without bound; the picture saturates at ~3x volume
    const targetR = Math.min(15.2, (sample?.radiusNm ?? 200) / 20);
    V.R += (targetR - V.R) * (1 - Math.exp(-dt * 3));
    const pinchT = phase === "dividing" ? clamp(0.3 + (vol - 1.25) * 0.9, 0.25, 1) : 0;
    V.pinch += (pinchT - V.pinch) * (1 - Math.exp(-dt * (pinchT > V.pinch ? 1.5 : 2.5)));
    V.wobble += ((phase === "stressed" ? 1 : 0) - V.wobble) * (1 - Math.exp(-dt * 2));
    const shrinkT = phase === "starving" ? 1 : phase === "arrested" ? 0.7 : 0;
    V.shrink += (shrinkT - V.shrink) * (1 - Math.exp(-dt * 1.2));
    const motionT = MOTION[phase] ?? 1;
    V.motion += (motionT - V.motion) * (1 - Math.exp(-dt * 2));
    if (phase === "lysed") V.lysisT = V.lysisT < 0 ? 0 : V.lysisT + dt;
    else V.lysisT = -1;
    V.integrity += ((sample?.integrity ?? 1) - V.integrity) * (1 - Math.exp(-dt * 4));
    const pf = st.state?.pathwayFlux?.["lipid-salvage-and-biogenesis"];
    const lipidT = pf && pf.ref > 1e-6 ? clamp(pf.flux / pf.ref, 0, 1) : 1;
    V.lipid += (lipidT - V.lipid) * (1 - Math.exp(-dt * 2));
    V.energy += (clamp((sample?.atpAdp ?? 3) / 3, 0, 1.4) - V.energy) * (1 - Math.exp(-dt * 3));
    V.muRatio = sample?.muRatio ?? 1;
    V.fracV = clamp(vol / 2, 0.38, 1);
    V.fracMem = Math.pow(V.fracV, 2 / 3);
    const tlCap = clamp(st.state?.modules?.translation ?? 1, 0, 1) * (0.55 + 0.45 * clamp(sample?.phiTl ?? 1, 0, 1));
    V.fracRib += (clamp(V.fracV * tlCap, 0, 1) - V.fracRib) * (1 - Math.exp(-dt * 2));

    U.uTime.value += dt * V.motion;
    U.uR.value = V.R;
    U.uPinch.value = V.pinch;
    U.uWobble.value = V.wobble;
    U.uShrink.value = V.shrink;
    U.uBurst.value = V.lysisT < 0 ? 0 : Math.min(V.lysisT, 40);
    U.uIntegrity.value = V.integrity;
    U.uLipid.value = V.lipid;
    U.uEnergy.value = V.energy;
    U.uDesat.value += ((phase === "starving" ? 0.7 : phase === "arrested" ? 0.45 : 0) - U.uDesat.value) * (1 - Math.exp(-dt * 1.5));
    U.uRepl.value = clamp((sample?.dna ?? 1) - 1, 0, 1);

    // ---- camera-derived
    V.camDist = camera.position.length();
    V.camRatio = V.camDist / Math.max(1, V.R);
    const sel = st.selection;
    V.hasSelection = !!sel;
    V.selKind = sel?.kind ?? null;
    V.focus += ((sel ? 1 : 0) - V.focus) * (1 - Math.exp(-dt * 4));
    const mesoT = sstep(4.3, 3.1, V.camRatio);
    V.meso += (mesoT - V.meso) * (1 - Math.exp(-dt * 6));
    U.uFocus.value = V.focus;
    U.uMeso.value = V.meso;
    U.uFogNear.value = Math.max(2, V.camDist - V.R * 0.85);
    U.uFogFar.value = V.camDist + V.R * 1.5;

    // ---- slicer
    const sl = st.slicer;
    const ax = AXIS[sl.axis];
    if (sl.enabled !== k.enabled || sl.axis !== k.axis) {
      if (sl.enabled) V.sliceSign = (camera.position as any)[sl.axis] >= 0 ? 1 : -1;
      k.enabled = sl.enabled;
      k.axis = sl.axis;
    }
    U.uSliceOn.value = sl.enabled ? 1 : 0;
    U.uPlane.value.set(ax[0] * V.sliceSign, ax[1] * V.sliceSign, ax[2] * V.sliceSign, V.sliceSign * sl.offset * V.R);

    // ---- gene state texture
    const probes = st.probes;
    const probeActive = performance.now() < probes.until;
    V.probeActive = probeActive;
    const ko = st.state?.perturbation?.knockouts ?? [];
    const koKey = ko.join(",");
    const selKey = sel ? `${sel.kind}:${sel.id}` : "";
    if (k.data !== data || k.sel !== selKey || k.ko !== koKey || k.probes !== probes || k.probeActive !== probeActive) {
      V.sel = resolveSelection(sel, data, world);
      V.probe = probeActive ? resolveProbes(probes, data, world) : resolveProbes({ genes: [], reactions: [], pathways: [] }, data, world);
      V.knocked = new Set<number>();
      for (const id of ko) {
        const g = resolveGene(data, id);
        const i = g ? world.idxByMM.get(g.mm) : undefined;
        if (i !== undefined) V.knocked.add(i);
      }
      k.sel = selKey; k.ko = koKey; k.probes = probes; k.probeActive = probeActive; k.data = data;
      k.levels = undefined; // force texture refresh
    }
    if (k.levels !== st.levels) {
      k.levels = st.levels;
      const lv = st.levels;
      const n = world.genes.length;
      for (let i = 0; i < GENE_TEX_W; i++) {
        const o0 = i * 4, o1 = (GENE_TEX_W + i) * 4;
        if (i < n) {
          const g = world.genes[i];
          geneTexData[o0] = V.sel.genes.has(i) ? 255 : 0;
          geneTexData[o0 + 1] = V.probe.genes.has(i) ? 255 : 0;
          geneTexData[o0 + 2] = V.knocked.has(i) ? 255 : 0;
          let rel = 1, mr = 1;
          if (lv && g.cds >= 0 && g.cds < lv.rel.length) {
            rel = lv.rel[g.cds];
            const ref = g.rec.mrna_copies || 0;
            mr = ref > 0.01 ? lv.mrna[g.cds] / ref : rel;
          }
          geneTexData[o0 + 3] = Math.round(clamp(rel * 0.5, 0, 1) * 255);
          geneTexData[o1] = Math.round(clamp(mr * 0.5, 0, 1) * 255);
        } else if (i === STRUCT_SLOT) {
          geneTexData[o0] = V.sel.structural || V.probe.structural ? 255 : 0;
        }
      }
      geneTex.needsUpdate = true;
    }

    // ---- baseline WT fluxes (first state with empty perturbation)
    const fl = st.state?.fluxes;
    const pt = st.state?.perturbation;
    if (fl && pt && pt.knockouts.length === 0 && Object.keys(pt.media).length === 0 && Object.keys(pt.stimulate).length === 0 && V.wtFlux.size === 0) {
      for (const [r, v] of Object.entries(fl)) V.wtFlux.set(r, v);
    }
  });
  return null;
}
