import { useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { useStore } from "../../store";
import { U } from "./shaders";
import type { World } from "./population";
import { resolveGene } from "./selection";
import { V } from "./vizState";

const VERT = /* glsl */ `
varying vec2 vP;
void main(){ vP = position.xy * 2.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const FRAG = /* glsl */ `
uniform vec3 uCol; uniform float uClock; uniform float uProbe; uniform float uAlpha; uniform float uTheme;
varying vec2 vP;
void main(){
  float r = length(vP);
  float spd = uProbe > 0.5 ? 1.5 : 0.6;
  float a = 0.0;
  for (int i = 0; i < 2; i++) {
    float ph = fract(uClock * spd + float(i) * 0.5);
    float rr = 0.25 + 0.7 * ph;
    a += exp(-pow((r - rr) * 18.0, 2.0)) * (1.0 - ph);
  }
  a += smoothstep(0.03, 0.0, abs(r - 0.22)) * 0.55;
  // crosshair ticks
  float ang = atan(vP.y, vP.x);
  float tk = step(0.93, fract(ang / 1.5707963 + 0.5)) * 0.0;
  float tick = step(0.9, max(abs(sin(ang * 2.0)), 0.0)) * smoothstep(0.34, 0.3, abs(r - 0.52)) * 0.0;
  vec3 col = mix(uCol, uCol * 0.6, uTheme);
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0) * uAlpha);
}
`;

interface Item { idx: number; kind: "sel" | "probe" }

function Marker({ world, item }: { world: World; item: Item }) {
  const g = useRef<THREE.Group>(null);
  const camera = useThree((s) => s.camera);
  const mat = useMemo(
    () => new THREE.ShaderMaterial({
      uniforms: { uCol: { value: new THREE.Vector3(...(item.kind === "probe" ? [1, 0.3, 0.8] : [1, 0.71, 0.28])) }, uClock: U.uClock, uProbe: { value: item.kind === "probe" ? 1 : 0 }, uAlpha: { value: 1 }, uTheme: U.uTheme },
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: false,
    }),
    [item.kind],
  );
  const gi = world.genes[item.idx];
  useFrame(() => {
    const o = g.current;
    if (!o) return;
    const sh = 1 - 0.07 * V.shrink;
    o.position.set(world.genome.geneU[item.idx * 3], world.genome.geneU[item.idx * 3 + 1], world.genome.geneU[item.idx * 3 + 2]).multiplyScalar(V.R * sh);
    o.quaternion.copy(camera.quaternion);
    const d = camera.position.distanceTo(o.position);
    o.scale.setScalar(Math.max(2.2, d * 0.09) * (item.kind === "probe" ? 1.3 : 1));
    mat.uniforms.uAlpha.value = V.probeActive || item.kind === "sel" ? 1 : 0;
  });
  return (
    <group ref={g} renderOrder={40}>
      <mesh material={mat} renderOrder={40}><planeGeometry args={[1, 1]} /></mesh>
      <Html position={[0.5, 0.5, 0]} zIndexRange={[8, 0]} style={{ pointerEvents: "none" }}>
        <div style={{
          font: "10px var(--font-mono, ui-monospace, monospace)", letterSpacing: "0.06em", whiteSpace: "nowrap", padding: "1px 6px",
          color: item.kind === "probe" ? "#ff4fc4" : "var(--amber, #ffb547)", background: "var(--glass, rgba(10,18,24,.6))",
          border: `1px solid ${item.kind === "probe" ? "#ff4fc4" : "var(--amber, #ffb547)"}`,
        }}>
          {item.kind === "probe" ? "AGENT ▸ " : ""}{gi.rec.symbol || gi.rec.locus}
        </div>
      </Html>
    </group>
  );
}

/** pulsing markers on the genome ring: selected gene locus (amber) and loci an external agent is probing (magenta) */
export default function Markers({ world }: { world: World }) {
  const [items, setItems] = useState<Item[]>([]);
  const k = useRef({ sel: null as unknown, probe: null as unknown, active: false, selId: "" });
  useFrame(() => {
    const st = useStore.getState();
    const selKey = st.selection ? `${st.selection.kind}:${st.selection.id}` : "";
    if (k.current.sel === V.sel && k.current.probe === V.probe && k.current.active === V.probeActive && k.current.selId === selKey) return;
    k.current = { sel: V.sel, probe: V.probe, active: V.probeActive, selId: selKey };
    const out: Item[] = [];
    if (st.selection?.kind === "gene" && st.data) {
      const rec = resolveGene(st.data, st.selection.id);
      const i = rec ? world.idxByMM.get(rec.mm) : undefined;
      if (i !== undefined) out.push({ idx: i, kind: "sel" });
    }
    if (V.probeActive) for (const i of [...V.probe.genes].slice(0, 10)) out.push({ idx: i, kind: "probe" });
    setItems(out);
  });
  return <>{items.map((it) => <Marker key={`${it.kind}${it.idx}`} world={world} item={it} />)}</>;
}
