import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { useStore } from "../../store";
import { U } from "./shaders";
import { V } from "./vizState";

const PLANE_VERT = /* glsl */ `
varying vec2 vP;
void main(){ vP = position.xy * 2.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const PLANE_FRAG = /* glsl */ `
uniform float uRing; uniform float uTime; uniform float uTheme; uniform float uAlpha;
varying vec2 vP;
void main(){
  vec2 p = vP;
  float r = length(p);
  float dr = abs(r - uRing);
  float ring = smoothstep(0.014, 0.0, dr);
  float glow = exp(-dr * 26.0) * 0.6;
  float inside = step(r, uRing);
  float sweepY = fract(uTime * 0.16) * 2.0 - 1.0;
  float sweep = exp(-pow((p.y - sweepY) * 14.0, 2.0));
  float lines = 0.5 + 0.5 * sin(p.y * 220.0 + uTime * 2.5);
  vec2 g = abs(fract(p * 5.0) - 0.5);
  float grid = smoothstep(0.015, 0.0, min(g.x, g.y));
  float edge = max(abs(p.x), abs(p.y));
  float frame = smoothstep(0.012, 0.0, abs(edge - 0.97));
  float tick = step(0.5, fract(max(abs(p.x), abs(p.y)) * 0.0 + (abs(p.x) > abs(p.y) ? p.y : p.x) * 20.0)) ;
  float corner = smoothstep(0.012, 0.0, abs(edge - 0.97)) * step(0.82, min(abs(p.x), abs(p.y)) / max(edge, 0.001) + 0.0);
  vec3 cyan = mix(vec3(0.25, 0.9, 1.0), vec3(0.05, 0.38, 0.6), uTheme);
  vec3 cap = mix(vec3(0.03, 0.14, 0.2), vec3(0.78, 0.9, 0.97), uTheme);
  float a = 0.0;
  vec3 col = cap;
  // cut-face veil (hides hollow molecule interiors)
  float veil = inside * (0.17 + 0.06 * lines);
  col = mix(cap, cyan, 0.08 * lines * inside);
  a = veil;
  float sw = inside * sweep * 0.5 + inside * grid * 0.1;
  col = mix(col, cyan, clamp(sw * 1.6, 0.0, 1.0));
  a = max(a, sw);
  col = mix(col, cyan, clamp(glow + ring, 0.0, 1.0));
  a = max(a, glow * 0.8 + ring);
  float fr = frame * (0.35 + 0.5 * step(0.55, tick)) * step(r, 1.4);
  col = mix(col, cyan, fr);
  a = max(a, fr * 0.7);
  gl_FragColor = vec4(col, clamp(a * uAlpha, 0.0, 1.0));
}
`;

const AXV = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

export default function SlicerGizmo() {
  const group = useRef<THREE.Group>(null);
  const handle = useRef<THREE.Mesh>(null);
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean } | null;
  const mat = useMemo(
    () => new THREE.ShaderMaterial({
      uniforms: { uRing: { value: 0.8 }, uTime: U.uClock, uTheme: U.uTheme, uAlpha: { value: 1 } },
      vertexShader: PLANE_VERT, fragmentShader: PLANE_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    }),
    [],
  );
  const handleMat = useMemo(() => new THREE.MeshBasicMaterial({ color: "#38e1ff", transparent: true, opacity: 0.95, depthTest: false }), []);
  const drag = useRef(false);
  const alpha = useRef(0);
  const camera = useThree((st) => st.camera);
  const size = useThree((st) => st.size);
  const start = useRef({ x: 0, y: 0, offset: 0, vx: 0, vy: 0, vlen: 0 });

  useFrame((_, dt) => {
    const sl = useStore.getState().slicer;
    const g = group.current;
    if (!g) return;
    alpha.current += ((sl.enabled ? 1 : 0) - alpha.current) * (1 - Math.exp(-dt * 8));
    g.visible = alpha.current > 0.01;
    if (!g.visible) return;
    const ax = AXV[sl.axis];
    const R = V.R;
    const size = R * 2.7;
    g.position.copy(ax).multiplyScalar(sl.offset * R);
    g.scale.setScalar(size);
    if (sl.axis === "x") g.rotation.set(0, Math.PI / 2, 0);
    else if (sl.axis === "y") g.rotation.set(-Math.PI / 2, 0, 0);
    else g.rotation.set(0, 0, 0);
    const d = Math.abs(sl.offset * R);
    mat.uniforms.uRing.value = Math.sqrt(Math.max(R * R - d * d, 0)) / (size * 0.5);
    mat.uniforms.uAlpha.value = alpha.current;
    handleMat.color.set(V.theme === "clinical" ? "#0a8fb8" : "#38e1ff");
    handleMat.opacity = 0.95 * alpha.current;
    if (handle.current) {
      // handle: counter-scale so it stays a constant world size
      handle.current.scale.setScalar(0.55 / size * (drag.current ? 1.35 : 1));
    }
  });

  // Drag logic uses plain DOM events (capture phase on the canvas wrapper) so it also works when R3F's own event system is not attached.
  const gl = useThree((st) => st.gl);
  useEffect(() => {
    const el = gl.domElement;
    const host = el.parentElement ?? el;
    const hp = new THREE.Vector3();
    const handlePx = () => {
      const h = handle.current;
      if (!h || !group.current?.visible) return null;
      h.getWorldPosition(hp);
      const p = hp.clone().project(camera);
      if (p.z > 1) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + (p.x * 0.5 + 0.5) * r.width, y: r.top + (-p.y * 0.5 + 0.5) * r.height, w: hp.clone() };
    };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !useStore.getState().slicer.enabled) return;
      const hpx = handlePx();
      if (!hpx || Math.hypot(e.clientX - hpx.x, e.clientY - hpx.y) > 20) return;
      e.stopPropagation();
      e.preventDefault();
      const sl = useStore.getState().slicer;
      const a = AXV[sl.axis];
      const p0 = hpx.w.clone().project(camera);
      const p1 = hpx.w.clone().addScaledVector(a, 1).project(camera);
      const vx = (p1.x - p0.x) * 0.5 * size.width, vy = -(p1.y - p0.y) * 0.5 * size.height;
      start.current = { x: e.clientX, y: e.clientY, offset: sl.offset, vx, vy, vlen: Math.hypot(vx, vy) };
      drag.current = true;
      if (controls) controls.enabled = false;
      const move = (ev: PointerEvent) => {
        const s0 = start.current;
        const dx = ev.clientX - s0.x, dy = ev.clientY - s0.y;
        const units = s0.vlen > 10 ? (dx * s0.vx + dy * s0.vy) / (s0.vlen * s0.vlen) : (-dy / (size.height * 0.5)) * V.R * 1.4;
        useStore.getState().setSlicer({ offset: Math.max(-1, Math.min(1, s0.offset + units / V.R)) });
      };
      const up = () => {
        drag.current = false;
        if (controls) controls.enabled = true;
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    };
    const onHover = (e: PointerEvent) => {
      if (drag.current || e.buttons) return;
      const hpx = handlePx();
      const near = !!hpx && Math.hypot(e.clientX - hpx.x, e.clientY - hpx.y) <= 20;
      el.style.cursor = near ? "grab" : el.style.cursor === "grab" ? "" : el.style.cursor;
    };
    host.addEventListener("pointerdown", onDown, true);
    host.addEventListener("pointermove", onHover, true);
    return () => {
      host.removeEventListener("pointerdown", onDown, true);
      host.removeEventListener("pointermove", onHover, true);
    };
  }, [gl, camera, controls, size.width, size.height]);
  return (
    <group ref={group} visible={false} renderOrder={20}>
      <mesh material={mat} renderOrder={20}>
        <planeGeometry args={[1, 1]} />
      </mesh>
      {/* drag handle at the plane's corner */}
      <mesh
        ref={handle}
        material={handleMat}
        position={[0.47, 0.47, 0]}
        renderOrder={22}
      >
        <sphereGeometry args={[1, 20, 14]} />
      </mesh>
    </group>
  );
}
