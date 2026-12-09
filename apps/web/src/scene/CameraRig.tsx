import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useStore } from "../store";
import { LAB_CAM, SCREEN, clamp, easeInOut } from "./config";

/** seconds for a full dock at cruise speed (total felt duration is ~0.3 s longer because of the velocity smoothing) */
const CRUISE = 1.38;
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Owns the camera. A scalar progress `p` (0 = lab, 1 = docked) chases the target implied by store.mode with a
 * smoothed, velocity-limited approach, so reversing mid-flight just bends p's velocity through zero (no jump, no cut).
 * The eased value is written to store.dock every frame; the Research OS overlay fades in as a function of it.
 */
export default function CameraRig() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const setFrameloop = useThree((s) => s.setFrameloop);
  const invalidate = useThree((s) => s.invalidate);
  const calm = useMemo(() => (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0.25 : 1), []);
  const R = useRef({
    p: useStore.getState().dock,
    v: 0,
    px: 0,
    py: 0,
    written: -1,
    /** dev-only: pin the progress to a value (screenshots of mid-flight frames) */
    hold: null as number | null,
    /** dev-only: arbitrary camera tweak applied after the rig (close-up inspection) */
    dev: null as ((c: THREE.PerspectiveCamera) => void) | null,
    tmp: {
      labPos: new THREE.Vector3(),
      labTgt: new THREE.Vector3(),
      p1: new THREE.Vector3(),
      p2: new THREE.Vector3(),
      pos: new THREE.Vector3(),
      tgt: new THREE.Vector3(),
      up: new THREE.Vector3(),
    },
  });

  const scene = useThree((s) => s.scene);
  useEffect(() => {
    if (import.meta.env.DEV) Object.assign(window as unknown as Record<string, unknown>, { __labRig: R.current, __labScene: scene });
  }, [scene]);

  // wake the render loop whenever something other than the docked OS needs the lab
  useEffect(() => {
    return useStore.subscribe((s, prev) => {
      if (s.mode !== prev.mode && s.mode !== "os") {
        setFrameloop("always");
        invalidate();
      }
    });
  }, [setFrameloop, invalidate]);

  useFrame((state, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05);
    const st = useStore.getState();
    const r = R.current;
    const T = r.tmp;

    const target = st.mode === "docking" || st.mode === "os" ? 1 : 0;
    if (r.hold !== null) {
      r.p = r.hold;
      r.v = 0;
    } else {
      const vMax = 1 / CRUISE;
      const vDes = clamp((target - r.p) * 5, -vMax, vMax);
      r.v += (vDes - r.v) * (1 - Math.exp(-dt / 0.16));
      r.p = clamp(r.p + r.v * dt, 0, 1);
    }
    const e = easeInOut(r.p);

    // --- pose
    const time = performance.now() / 1000;
    const ptrK = 1 - Math.exp(-dt * 2.2);
    r.px += (state.pointer.x - r.px) * ptrK;
    r.py += (state.pointer.y - r.py) * ptrK;
    const live = (1 - e) * calm;
    T.labPos.copy(LAB_CAM.pos);
    T.labPos.x += (r.px * 0.55 + Math.sin(time * 0.21) * 0.06) * live;
    T.labPos.y += (r.py * 0.2 + Math.sin(time * 0.17 + 1.3) * 0.035) * live;
    T.labPos.z += Math.sin(time * 0.13) * 0.1 * live;
    T.labTgt.copy(LAB_CAM.target);
    T.labTgt.x += r.px * 0.1 * live;
    T.labTgt.y += r.py * 0.05 * live;
    // narrow / portrait windows: dolly back so the tank and the console stay in frame
    const fit = Math.max(1, 1.06 / camera.aspect);
    if (fit > 1) T.labPos.sub(T.labTgt).multiplyScalar(fit).add(T.labTgt);

    const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const dist = Math.min(SCREEN.h / 2 / tanH, SCREEN.w / 2 / (tanH * camera.aspect)) * 0.992;
    T.p2.copy(SCREEN.normal).multiplyScalar(dist).add(SCREEN.pos);
    T.p1.copy(SCREEN.normal).multiplyScalar(dist + 3.4).add(SCREEN.pos);
    const a = (1 - e) * (1 - e);
    const b = 2 * (1 - e) * e;
    const c = e * e;
    T.pos.set(0, 0, 0).addScaledVector(T.labPos, a).addScaledVector(T.p1, b).addScaledVector(T.p2, c);
    const k = easeInOut(e);
    T.tgt.copy(T.labTgt).lerp(SCREEN.pos, k);
    T.up.copy(UP).lerp(SCREEN.up, k).normalize();
    camera.position.copy(T.pos);
    camera.up.copy(T.up);
    camera.lookAt(T.tgt);
    if (import.meta.env.DEV && r.dev) r.dev(camera);

    // --- publish
    if (Math.abs(e - r.written) > 1e-5) {
      r.written = e;
      st.setDock(e);
    }

    // --- settle
    if (target === 1 && r.p > 0.992) {
      r.p = 1;
      r.v = 0;
      if (st.mode !== "os" || st.dock !== 1) {
        st.setDock(1);
        st.setMode("os");
      }
      if (useStore.getState().mode === "os") setFrameloop("never");
    } else if (target === 0 && r.p < 0.004 && Math.abs(r.v) < 0.05) {
      r.p = 0;
      r.v = 0;
      if (st.mode === "undocking" || (st.mode === "lab" && st.dock !== 0)) {
        st.setDock(0);
        st.setMode("lab");
      }
    }
  });

  return null;
}
