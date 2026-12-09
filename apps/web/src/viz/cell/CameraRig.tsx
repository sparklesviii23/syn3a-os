import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { useStore } from "../../store";
import { resolveGene } from "./selection";
import { V, camApi } from "./vizState";
import type { World } from "./population";
import { networkAnchor } from "./networkLayout";

const HOME_DIST = 58;
/** keep the telemetry rings inside narrow / portrait containers */
const homeDist = (aspect: number) => HOME_DIST * Math.max(1, 0.95 / Math.max(0.2, aspect));

/** orbit camera + smooth fly-to on selection + semantic zoom (writes store.zoom) */
export default function CameraRig({ world }: { world: World }) {
  const camera = useThree((s) => s.camera);
  const aspect = useThree((s) => s.size.width / Math.max(1, s.size.height));
  const aspectRef = useRef(aspect);
  aspectRef.current = aspect;
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; addEventListener: (t: string, f: () => void) => void; removeEventListener: (t: string, f: () => void) => void } | null;
  const goal = useRef({ target: new THREE.Vector3(), dist: HOME_DIST, active: false, lock: 0 });
  const zoomRef = useRef<"macro" | "meso" | "micro">("macro");
  const lastSel = useRef<string>("");

  useEffect(() => {
    if (!controls) return;
    if (import.meta.env.DEV) (window as unknown as { __cam: unknown }).__cam = { camera, controls };
    // initial framing: fit the telemetry rings into the container's aspect ratio
    camera.position.setLength(homeDist(aspectRef.current));
    (controls as unknown as { update?: () => void }).update?.();
    const stop = () => { goal.current.active = false; };
    controls.addEventListener("start", stop);
    return () => controls.removeEventListener("start", stop);
  }, [controls]);

  useEffect(() => {
    const apply = () => {
      const st = useStore.getState();
      const sel = st.selection;
      const key = sel ? `${sel.kind}:${sel.id}` : "";
      if (key === lastSel.current) return;
      lastSel.current = key;
      const g = goal.current;
      g.active = true;
      if (!sel || !st.data) {
        g.target.set(0, 0, 0);
        g.dist = homeDist(aspectRef.current);
        return;
      }
      if (sel.kind === "gene") {
        const rec = resolveGene(st.data, sel.id);
        const i = rec ? world.idxByMM.get(rec.mm) : undefined;
        if (i !== undefined) {
          g.target.set(world.genome.geneU[i * 3], world.genome.geneU[i * 3 + 1], world.genome.geneU[i * 3 + 2]).multiplyScalar(V.R);
          g.dist = 6.5;
          return;
        }
      }
      if (sel.kind === "reaction" || sel.kind === "metabolite") {
        const a = networkAnchor(st.data, sel.kind, sel.id);
        if (a) {
          g.target.set(a[0], a[1], a[2]).multiplyScalar(V.R);
          g.dist = 11;
          return;
        }
      }
      g.target.set(0, 0, 0);
      g.dist = Math.min(homeDist(aspectRef.current), 3.3 * V.R * Math.max(1, 0.95 / Math.max(0.2, aspectRef.current)));
    };
    apply();
    return useStore.subscribe(apply);
  }, [world]);

  useEffect(() => {
    camApi.flyTo = (z) => {
      const g = goal.current;
      const st = useStore.getState();
      g.active = true;
      if (z === "macro") {
        g.target.set(0, 0, 0);
        g.dist = homeDist(aspectRef.current);
        if (st.selection) st.select(null);
      } else if (z === "meso") {
        g.target.set(0, 0, 0);
        g.dist = Math.min(homeDist(aspectRef.current), 3.3 * V.R * Math.max(1, 0.95 / Math.max(0.2, aspectRef.current)));
      } else if (st.selection?.kind === "gene" && st.data) {
        const rec = resolveGene(st.data, st.selection.id);
        const i = rec ? world.idxByMM.get(rec.mm) : undefined;
        if (i !== undefined) {
          g.target.set(world.genome.geneU[i * 3], world.genome.geneU[i * 3 + 1], world.genome.geneU[i * 3 + 2]).multiplyScalar(V.R);
          g.dist = 6.5;
        }
      }
    };
    return () => { camApi.flyTo = null; };
  }, [world]);

  const tmp = useRef(new THREE.Vector3());
  useFrame((_, dtRaw) => {
    if (!controls) return;
    const dt = Math.min(dtRaw, 0.1);
    const g = goal.current;
    if (g.active) {
      const k = 1 - Math.exp(-dt * 3.2);
      const t = controls.target;
      const dir = tmp.current.copy(camera.position).sub(t);
      const curD = dir.length();
      dir.normalize();
      t.lerp(g.target, k);
      const nd = curD + (g.dist - curD) * k;
      camera.position.copy(t).addScaledVector(dir, nd);
      if (t.distanceTo(g.target) < 0.05 && Math.abs(nd - g.dist) < 0.1) g.active = false;
    }
    // semantic zoom with hysteresis
    const st = useStore.getState();
    const selGene = st.selection?.kind === "gene";
    const camToTarget = camera.position.distanceTo(controls.target);
    const r = V.camRatio;
    let z = zoomRef.current;
    const nearGene = selGene && camToTarget < (z === "micro" ? 14 : 12);
    if (nearGene) z = "micro";
    else if (r < (z === "meso" || z === "micro" ? 4.0 : 3.6)) z = "meso";
    else z = "macro";
    if (z !== zoomRef.current) {
      zoomRef.current = z;
      if (st.zoom !== z) st.setZoom(z);
    } else if (st.zoom !== z && g.lock <= 0) {
      st.setZoom(z);
    }
  });

  return (
    <OrbitControls
      makeDefault
      enableDamping
      dampingFactor={0.09}
      rotateSpeed={0.55}
      zoomSpeed={0.7}
      minDistance={2.5}
      maxDistance={95}
      enablePan
      screenSpacePanning
      panSpeed={0.5}
    />
  );
}
