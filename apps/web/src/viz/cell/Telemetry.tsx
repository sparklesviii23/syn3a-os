import { useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { useStore } from "../../store";
import { U } from "./shaders";
import { V } from "./vizState";
import { OUTER, PHASES, RINGS, hud, ringBase } from "./telemetryData";

const RING_VERT = /* glsl */ `
varying vec2 vP;
void main(){ vP = position.xy * 2.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const RING_FRAG = /* glsl */ `
uniform vec3 uCol; uniform float uRing; uniform float uW; uniform float uValue; uniform float uMarker;
uniform float uAlpha; uniform float uSpan; uniform float uClock; uniform float uTheme; uniform float uSegs; uniform float uActive;
varying vec2 vP;
const float PI = 3.14159265;
void main(){
  float r = length(vP);
  float ang = atan(vP.y, vP.x);
  float s = fract((PI * 0.5 - ang) / (2.0 * PI));
  float inArc = step(s, uSpan);
  float sn = s / uSpan;
  float rr = abs(r - uRing);
  float w = uW;
  float a = 0.0;
  if (uSegs > 0.5) {
    // segmented phase ring
    float seg = floor(s * uSegs);
    float f = fract(s * uSegs);
    float gap = smoothstep(0.0, 0.06, f) * smoothstep(1.0, 0.94, f);
    float band = smoothstep(w, w * 0.4, rr) * gap;
    float on = 1.0 - step(0.5, abs(seg - uValue));
    a = band * (0.12 + 0.88 * on);
    a += on * exp(-rr * 30.0) * 0.25 * gap;
  } else {
    float track = smoothstep(w * 0.55, w * 0.2, rr) * 0.22 * inArc;
    float fillM = step(sn, uValue) * inArc;
    float fill = smoothstep(w, w * 0.4, rr) * fillM;
    float head = exp(-pow((sn - uValue) * 90.0, 2.0)) * smoothstep(w * 3.0, 0.0, rr) * inArc;
    float tb = step(uRing + w * 1.3, r) * step(r, uRing + w * 2.3);
    float minor = step(fract(sn * 50.0), 0.07) * tb;
    float tb2 = step(uRing + w * 1.3, r) * step(r, uRing + w * 3.6);
    float major = step(fract(sn * 10.0), 0.014) * tb2;
    float mk = step(abs(sn - uMarker), 0.005) * step(uRing - w * 2.6, r) * step(r, uRing + w * 4.2) * step(0.0, uMarker) * inArc;
    a = track + fill * 0.95 + head * 0.9 + (minor * 0.3 + major * 0.55) * inArc + mk * 0.9;
    // faint rotating dash on the track for life
    a += step(0.5, fract(ang * 8.0 + uClock * 0.25)) * smoothstep(w * 0.5, 0.0, rr) * 0.05 * inArc;
  }
  vec3 col = uCol;
  col = mix(col, col * 0.55, uTheme);
  gl_FragColor = vec4(col, clamp(a * uAlpha, 0.0, 1.0));
}
`;

export default function Telemetry() {
  const group = useRef<THREE.Group>(null);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const mats = useMemo(
    () => RINGS.map((r) => new THREE.ShaderMaterial({
      uniforms: {
        uCol: { value: new THREE.Vector3(...r.col) }, uRing: { value: r.k / OUTER }, uW: { value: 0.0075 }, uValue: { value: 0 }, uMarker: { value: -1 },
        uAlpha: { value: 1 }, uSpan: { value: r.span }, uClock: U.uClock, uTheme: U.uTheme, uSegs: { value: r.segs ?? 0 }, uActive: { value: 1 },
      },
      vertexShader: RING_VERT, fragmentShader: RING_FRAG, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    })),
    [],
  );
  const vals = useRef(RINGS.map(() => 0));
  const p3 = useMemo(() => new THREE.Vector3(), []);

  useFrame((_, dt) => {
    const g = group.current;
    if (!g) return;
    const st = useStore.getState();
    const s = st.state?.sample;
    const alpha = (1 - V.meso) * (1 - 0.55 * V.focus) * (V.lysisT > 6 ? 0.5 : 1) * (st.slicer.enabled ? 0.35 : 1);
    g.visible = alpha > 0.01;
    hud.alpha = alpha;
    // screen metrics of the cell
    const w = size.width, h = size.height;
    p3.set(0, 0, 0).project(camera);
    hud.cx = (p3.x * 0.5 + 0.5) * w; hud.cy = (-p3.y * 0.5 + 0.5) * h; hud.w = w; hud.h = h;
    const dist = camera.position.length();
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 40;
    hud.rpx = (ringBase(V.R) / (Math.tan((fov * Math.PI) / 360) * Math.max(dist, 0.1))) * (h / 2);
    for (const l of hud.listeners) l();
    if (!g.visible) return;
    g.quaternion.copy(camera.quaternion);
    g.scale.setScalar(ringBase(V.R) * OUTER * 2);
    const e = 1 - Math.exp(-dt * 4);
    const tgt = [
      Math.min(1, (s?.atpAdp ?? 3) / 6),
      Math.min(1, (s?.muRatio ?? 1) / 1.5),
      Math.min(1, s?.integrity ?? 1),
      Math.min(1, Math.max(0, ((s?.volume ?? 1) - 1) / 1)),
      Math.max(0, PHASES.indexOf(s?.phase ?? "growing")),
    ];
    const clin = U.uTheme.value;
    RINGS.forEach((r, i) => {
      vals.current[i] += (tgt[i] - vals.current[i]) * (r.segs ? 1 : e);
      const m = mats[i];
      m.uniforms.uValue.value = vals.current[i];
      m.uniforms.uMarker.value = r.key === "atp" ? 0.5 : r.key === "mu" ? 1 / 1.5 : -1;
      m.uniforms.uAlpha.value = alpha * (0.55 + 0.45 * (i === 4 ? 1 : 1));
      m.uniforms.uCol.value.set(
        r.col[0] + (r.colClin[0] - r.col[0]) * clin,
        r.col[1] + (r.colClin[1] - r.col[1]) * clin,
        r.col[2] + (r.colClin[2] - r.col[2]) * clin,
      );
      // damage: tint warnings
      if (r.key === "mem" && (s?.integrity ?? 1) < 0.5) m.uniforms.uCol.value.set(1.0, 0.36, 0.45);
      if (r.key === "mu" && (s?.muRatio ?? 1) < 0.35) m.uniforms.uCol.value.set(1.0, 0.36, 0.45);
    });
  });

  return (
    <group ref={group} renderOrder={30}>
      {mats.map((m, i) => (
        <mesh key={RINGS[i].key} material={m} renderOrder={30 + i}>
          <planeGeometry args={[1, 1]} />
        </mesh>
      ))}
    </group>
  );
}
