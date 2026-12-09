import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { useStore } from "../../store";
import { pathwayColor } from "./common";
import { buildNetwork, type Network } from "./networkLayout";
import { COMMON_GLSL, U } from "./shaders";
import { V } from "./vizState";

const BEZIER = /* glsl */ `
vec3 bez(vec3 a, vec3 c, vec3 b, float t){ float it = 1.0 - t; return it * it * a + 2.0 * it * t * c + t * t * b; }
vec3 bezT(vec3 a, vec3 c, vec3 b, float t){ float it = 1.0 - t; return normalize(2.0 * it * (c - a) + 2.0 * t * (b - c) + 1e-5); }
`;

const NET_UNIFORMS = () => ({
  ...U,
  uEdgeTex: { value: null as THREE.Texture | null },
  uEdgeN: { value: 1 },
  uNetVis: { value: 0 },
  uSelActive: { value: 0 },
});

// ---------------------------------------------------------------- edge tubes
const EDGE_VERT = /* glsl */ `
${COMMON_GLSL}
${BEZIER}
attribute vec3 iA; attribute vec3 iB; attribute vec3 iC; attribute vec3 iCol; attribute float iIdx;
uniform sampler2D uEdgeTex; uniform float uEdgeN;
varying vec3 vCol; varying vec3 vN; varying vec3 vVpos; varying vec3 vW; varying vec3 vS; // bright, hl, width
void main(){
  vec4 es = texture2D(uEdgeTex, vec2((iIdx + 0.5) / uEdgeN, 0.5));
  float t = position.y;
  vec3 A = cellShape(iA), B = cellShape(iB), C = cellShape(iC);
  vec3 P = bez(A, C, B, t);
  vec3 T = bezT(A, C, B, t);
  vec3 up = abs(T.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 N1 = normalize(cross(T, up));
  vec3 N2 = cross(T, N1);
  float rad = (0.018 + 0.06 * es.y) * (1.0 + 0.8 * clamp(es.w, 0.0, 1.0)) * (0.55 + 0.45 * sin(3.14159 * t));
  vec3 dir = N1 * position.x + N2 * position.z;
  vec3 w = P + dir * rad;
  vec4 mv = viewMatrix * vec4(w, 1.0);
  gl_Position = projectionMatrix * mv;
  vVpos = mv.xyz; vW = w;
  vN = mat3(viewMatrix) * dir;
  vCol = iCol;
  vS = vec3(es.z, es.w, es.y);
}
`;
const EDGE_FRAG = /* glsl */ `
${COMMON_GLSL}
uniform float uNetVis; uniform float uSelActive;
varying vec3 vCol; varying vec3 vN; varying vec3 vVpos; varying vec3 vW; varying vec3 vS;
void main(){
  if (uSliceOn > 0.5 && dot(vW, uPlane.xyz) > uPlane.w) discard;
  float fr = abs(dot(normalize(vN), normalize(-vVpos)));
  float core = pow(fr, 1.2);
  float hl = vS.y;
  float ef = 0.35 + 0.65 * clamp(uEnergy, 0.0, 1.2);
  float bright = vS.x * ef;
  float rel = clamp(hl, 0.0, 1.0);
  float a = (0.09 + 0.42 * bright) * (0.3 + 0.7 * core);
  a *= mix(1.0, 0.25 + 0.75 * rel, uSelActive);
  a += rel * 0.18 * core;
  a *= uNetVis;
  vec3 col = vCol * (0.7 + 0.5 * bright);
  col = mix(col, vec3(1.0), core * core * (0.06 + 0.22 * bright));
  if (hl > 1.5) {
    float pr = 0.5 + 0.5 * sin(uClock * 9.0);
    col = mix(col, vec3(1.0, 0.3, 0.8), 0.6 + 0.4 * pr);
    a = max(a, 0.6 * uNetVis) * (0.6 + 0.4 * pr);
  }
  col = mix(col, col * 0.62, uTheme);
  a = mix(a, min(1.0, a * 1.5), uTheme);
  gl_FragColor = vec4(col, a);
}
`;

// ---------------------------------------------------------------- flux particles
const PART_VERT = /* glsl */ `
${COMMON_GLSL}
${BEZIER}
attribute vec3 iA; attribute vec3 iB; attribute vec3 iC; attribute vec3 iCol; attribute float iIdx; attribute vec2 iK;
uniform sampler2D uEdgeTex; uniform float uEdgeN;
varying vec3 vCol; varying vec2 vUv; varying float vA; varying vec3 vW;
void main(){
  vec4 es = texture2D(uEdgeTex, vec2((iIdx + 0.5) / uEdgeN, 0.5));
  float t = fract(es.x + iK.x);
  vec3 A = cellShape(iA), B = cellShape(iB), C = cellShape(iC);
  vec3 P = bez(A, C, B, t);
  float dens = clamp(es.z * 1.25, 0.0, 1.0);
  float vis = smoothstep(iK.y - 0.01, iK.y + 0.1, dens);
  float edgeFade = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.92, 1.0, t));
  float size = (0.05 + 0.075 * es.y) * vis * (1.0 + clamp(es.w, 0.0, 1.0) * 0.5);
  vec4 mv = viewMatrix * vec4(P, 1.0);
  mv.xy += position.xy * size;
  gl_Position = projectionMatrix * mv;
  vUv = position.xy; vCol = iCol; vW = P;
  vA = vis * edgeFade * (0.5 + 0.5 * clamp(es.z, 0.0, 1.0)) * (0.35 + 0.65 * clamp(uEnergy, 0.0, 1.2));
  if (es.w > 1.5) vA *= 1.0 + 0.6 * sin(uClock * 9.0);
}
`;
const PART_FRAG = /* glsl */ `
${COMMON_GLSL}
uniform float uNetVis; uniform float uSelActive;
varying vec3 vCol; varying vec2 vUv; varying float vA; varying vec3 vW;
void main(){
  if (uSliceOn > 0.5 && dot(vW, uPlane.xyz) > uPlane.w) discard;
  float r2 = dot(vUv, vUv);
  if (r2 > 1.0) discard;
  float g = exp(-r2 * 3.2);
  vec3 col = mix(vCol, vec3(1.0), g * g * 0.8);
  col = mix(col, col * 0.55, uTheme);
  float a = g * vA * uNetVis * (1.0 + 0.5 * uTheme);
  gl_FragColor = vec4(col, a);
}
`;

// ---------------------------------------------------------------- metabolite nodes
const NODE_VERT = /* glsl */ `
${COMMON_GLSL}
attribute vec3 iPos; attribute float iScale; attribute vec3 iCol; attribute float iIdx;
uniform sampler2D uNodeTex; uniform float uNodeN;
varying vec3 vCol; varying vec3 vN; varying vec3 vVpos; varying vec3 vW; varying vec3 vS;
void main(){
  vec4 ns = texture2D(uNodeTex, vec2((iIdx + 0.5) / uNodeN, 0.5));
  float sc = iScale * (1.0 + 0.9 * clamp(ns.x, 0.0, 1.0) + 0.5 * clamp(ns.y, 0.0, 1.0));
  vec3 c = cellShape(iPos);
  vec3 w = c + position * sc;
  vec4 mv = viewMatrix * vec4(w, 1.0);
  gl_Position = projectionMatrix * mv;
  vVpos = mv.xyz; vW = w; vN = mat3(viewMatrix) * normal; vCol = iCol; vS = ns.xyz;
}
`;
const NODE_FRAG = /* glsl */ `
${COMMON_GLSL}
uniform float uNetVis; uniform float uSelActive;
varying vec3 vCol; varying vec3 vN; varying vec3 vVpos; varying vec3 vW; varying vec3 vS;
void main(){
  if (uSliceOn > 0.5 && dot(vW, uPlane.xyz) > uPlane.w) discard;
  float fr = abs(dot(normalize(vN), normalize(-vVpos)));
  float rim = pow(1.0 - fr, 2.0);
  float act = clamp(vS.z, 0.0, 1.0);
  vec3 col = vCol * (0.55 + 0.7 * act) + vec3(1.0) * (0.15 * fr * fr + 0.5 * vS.x * fr);
  col = mix(col, vec3(1.0, 0.3, 0.8), clamp(vS.y, 0.0, 1.0) * (0.5 + 0.5 * sin(uClock * 9.0)));
  float a = (0.28 + 0.4 * fr + 0.5 * rim + 0.3 * act + 0.5 * vS.x) * uNetVis;
  a *= mix(1.0, 0.45 + 0.55 * clamp(vS.x + vS.y, 0.0, 1.0), uSelActive);
  col = mix(col, col * 0.6, uTheme);
  a = mix(a, min(1.0, a * 1.35), uTheme);
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
}
`;

function tubeBase(seg: number, radial: number): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= seg; i++) for (let k = 0; k < radial; k++) {
    const a = (k / radial) * Math.PI * 2;
    pos.push(Math.cos(a), i / seg, Math.sin(a));
  }
  for (let i = 0; i < seg; i++) for (let k = 0; k < radial; k++) {
    const a = i * radial + k, b = i * radial + ((k + 1) % radial), c = (i + 1) * radial + k, d = (i + 1) * radial + ((k + 1) % radial);
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

function instanced(base: THREE.BufferGeometry, n: number): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  for (const k of Object.keys(base.attributes)) g.setAttribute(k, base.attributes[k]);
  g.instanceCount = n;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 100);
  return g;
}

const PARTICLES_PER_EDGE = 7;

interface NetGpu {
  net: Network;
  edgeGeo: THREE.InstancedBufferGeometry;
  partGeo: THREE.InstancedBufferGeometry;
  nodeGeo: THREE.InstancedBufferGeometry;
  edgeData: Float32Array;
  edgeTex: THREE.DataTexture;
  nodeData: Float32Array;
  nodeTex: THREE.DataTexture;
  phase: Float32Array;
  edgeSpeed: Float32Array;
  edgeTarget: Float32Array; // width, bright, hl per edge (targets)
  nodeAct: Float32Array;
  pathCol: Float32Array;
}

function buildGpu(net: Network): NetGpu {
  const nE = net.edges.length, nN = net.nodes.length;
  const edgeData = new Float32Array(nE * 4);
  const edgeTex = new THREE.DataTexture(edgeData, nE, 1, THREE.RGBAFormat, THREE.FloatType);
  edgeTex.minFilter = edgeTex.magFilter = THREE.NearestFilter;
  edgeTex.needsUpdate = true;
  const nodeData = new Float32Array(nN * 4);
  const nodeTex = new THREE.DataTexture(nodeData, nN, 1, THREE.RGBAFormat, THREE.FloatType);
  nodeTex.minFilter = nodeTex.magFilter = THREE.NearestFilter;
  nodeTex.needsUpdate = true;

  const iA = new Float32Array(nE * 3), iB = new Float32Array(nE * 3), iC = new Float32Array(nE * 3), iCol = new Float32Array(nE * 3), iIdx = new Float32Array(nE);
  const pathCol = new Float32Array(nE * 3);
  net.edges.forEach((e, i) => {
    iA.set(e.aPos, i * 3); iB.set(e.bPos, i * 3); iC.set(e.ctrl, i * 3);
    const c = pathwayColor(e.pathway);
    iCol.set(c, i * 3); pathCol.set(c, i * 3);
    iIdx[i] = i;
  });
  const edgeGeo = instanced(tubeBase(10, 5), nE);
  edgeGeo.setAttribute("iA", new THREE.InstancedBufferAttribute(iA, 3));
  edgeGeo.setAttribute("iB", new THREE.InstancedBufferAttribute(iB, 3));
  edgeGeo.setAttribute("iC", new THREE.InstancedBufferAttribute(iC, 3));
  edgeGeo.setAttribute("iCol", new THREE.InstancedBufferAttribute(iCol, 3));
  edgeGeo.setAttribute("iIdx", new THREE.InstancedBufferAttribute(iIdx, 1));

  const quad = new THREE.BufferGeometry();
  quad.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  const nP = nE * PARTICLES_PER_EDGE;
  const pA = new Float32Array(nP * 3), pB = new Float32Array(nP * 3), pC = new Float32Array(nP * 3), pCol = new Float32Array(nP * 3), pIdx = new Float32Array(nP), pK = new Float32Array(nP * 2);
  for (let e = 0; e < nE; e++) for (let k = 0; k < PARTICLES_PER_EDGE; k++) {
    const i = e * PARTICLES_PER_EDGE + k;
    pA.set(iA.subarray(e * 3, e * 3 + 3), i * 3); pB.set(iB.subarray(e * 3, e * 3 + 3), i * 3); pC.set(iC.subarray(e * 3, e * 3 + 3), i * 3);
    pCol.set(iCol.subarray(e * 3, e * 3 + 3), i * 3);
    pIdx[i] = e;
    pK[i * 2] = (k + ((e * 0.618) % 1) * 0.9) / PARTICLES_PER_EDGE;
    pK[i * 2 + 1] = (k + 0.5) / PARTICLES_PER_EDGE;
  }
  const partGeo = instanced(quad, nP);
  partGeo.setAttribute("iA", new THREE.InstancedBufferAttribute(pA, 3));
  partGeo.setAttribute("iB", new THREE.InstancedBufferAttribute(pB, 3));
  partGeo.setAttribute("iC", new THREE.InstancedBufferAttribute(pC, 3));
  partGeo.setAttribute("iCol", new THREE.InstancedBufferAttribute(pCol, 3));
  partGeo.setAttribute("iIdx", new THREE.InstancedBufferAttribute(pIdx, 1));
  partGeo.setAttribute("iK", new THREE.InstancedBufferAttribute(pK, 2));

  const ico = new THREE.IcosahedronGeometry(1, 1);
  const nodeGeo = instanced(ico, nN);
  const nPos = new Float32Array(nN * 3), nSc = new Float32Array(nN), nCol = new Float32Array(nN * 3), nIdx = new Float32Array(nN);
  net.nodes.forEach((n, i) => {
    nPos.set(n.u, i * 3);
    nSc[i] = (n.external ? 0.14 : 0.09) + 0.035 * Math.sqrt(n.deg);
    nCol.set(pathwayColor(n.pathway), i * 3);
    nIdx[i] = i;
  });
  nodeGeo.setAttribute("iPos", new THREE.InstancedBufferAttribute(nPos, 3));
  nodeGeo.setAttribute("iScale", new THREE.InstancedBufferAttribute(nSc, 1));
  nodeGeo.setAttribute("iCol", new THREE.InstancedBufferAttribute(nCol, 3));
  nodeGeo.setAttribute("iIdx", new THREE.InstancedBufferAttribute(nIdx, 1));

  return {
    net, edgeGeo, partGeo, nodeGeo, edgeData, edgeTex, nodeData, nodeTex,
    phase: new Float32Array(nE), edgeSpeed: new Float32Array(nE), edgeTarget: new Float32Array(nE * 3), nodeAct: new Float32Array(nN), pathCol,
  };
}

const glowBlend = (m: THREE.Material, clinical: boolean) => { m.blending = clinical ? THREE.NormalBlending : THREE.AdditiveBlending; };

export default function MetabolicNetwork({ onAnchors }: { onAnchors?: (n: Network) => void }) {
  const data = useStore((s) => s.data)!;
  const gpu = useMemo(() => buildGpu(buildNetwork(data)), [data]);
  useEffect(() => { onAnchors?.(gpu.net); }, [gpu, onAnchors]);
  const [labelsOn, setLabelsOn] = useState(false);
  const groupRef = useRef<THREE.Group>(null);

  const mats = useMemo(() => {
    const mk = (vert: string, frag: string, extra: Record<string, { value: unknown }> = {}) =>
      new THREE.ShaderMaterial({
        uniforms: { ...NET_UNIFORMS(), ...extra } as never,
        vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      });
    const edge = mk(EDGE_VERT, EDGE_FRAG);
    const part = mk(PART_VERT, PART_FRAG);
    const node = mk(NODE_VERT, NODE_FRAG, { uNodeTex: { value: gpu.nodeTex }, uNodeN: { value: gpu.net.nodes.length } });
    for (const m of [edge, part]) { m.uniforms.uEdgeTex.value = gpu.edgeTex; m.uniforms.uEdgeN.value = gpu.net.edges.length; }
    return { edge, part, node };
  }, [gpu]);

  const refs = useRef({ state: null as unknown, sel: null as unknown, probe: null as unknown, probeActive: false, theme: -1, labels: false });
  const hubLabels = useMemo(() => gpu.net.hubs.map((i) => gpu.net.nodes[i]), [gpu]);
  const labelRefs = useRef<(THREE.Group | null)[]>([]);
  const selLabel = useRef<THREE.Group>(null);
  const [selMet, setSelMet] = useState<string | null>(null);

  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.1);
    const st = useStore.getState();
    const k = refs.current;
    const micro = st.zoom === "micro" ? 0.5 : 1;
    const vis = Math.max(V.meso, V.focus * 0.55) * micro;
    const pathMeso = vis;
    for (const m of [mats.edge, mats.part, mats.node]) {
      m.uniforms.uNetVis.value = pathMeso;
      m.uniforms.uSelActive.value = V.focus;
    }
    const show = pathMeso > 0.01;
    if (groupRef.current) groupRef.current.visible = show;
    const on = V.meso > 0.55;
    if (on !== k.labels) { k.labels = on; setLabelsOn(on); }
    if (!show) return;
    const clin = V.theme === "clinical" ? 1 : 0;
    if (clin !== k.theme) {
      k.theme = clin;
      for (const m of [mats.edge, mats.part, mats.node]) glowBlend(m, !!clin);
    }

    // recompute targets when state / selection changes
    if (k.state !== st.state || k.sel !== V.sel || k.probe !== V.probe || k.probeActive !== V.probeActive) {
      k.state = st.state; k.sel = V.sel; k.probe = V.probe; k.probeActive = V.probeActive;
      const fl = st.state?.fluxes ?? {};
      // reference scale: 95th percentile of WT |flux|
      let vmax = 1;
      if (V.wtFlux.size) {
        const arr = [...V.wtFlux.values()].map(Math.abs).filter((x) => x > 1e-6).sort((a, b) => a - b);
        vmax = Math.max(1, arr[Math.floor(arr.length * 0.95)] ?? 1);
      }
      const lg = Math.log10(1 + vmax);
      gpu.nodeAct.fill(0);
      gpu.net.edges.forEach((e, i) => {
        const v = fl[e.rxn] ?? 0;
        const wt = V.wtFlux.get(e.rxn);
        const norm = Math.min(1.3, Math.log10(1 + Math.abs(v)) / lg);
        const relWT = wt && Math.abs(wt) > 1e-6 ? Math.min(1.5, Math.abs(v) / Math.abs(wt)) : 1;
        gpu.edgeSpeed[i] = Math.sign(v) * e.dir * (0.05 + 0.65 * norm) * (Math.abs(v) < 1e-7 ? 0 : 1);
        gpu.edgeTarget[i * 3] = Math.abs(v) < 1e-7 ? 0.02 : 0.2 + 0.8 * norm; // width
        gpu.edgeTarget[i * 3 + 1] = Math.abs(v) < 1e-7 ? 0 : Math.min(1.3, norm * (0.35 + 0.65 * relWT));
        gpu.edgeTarget[i * 3 + 2] = V.probeActive && V.probe.reactions.has(e.rxn) ? 2 : V.sel.reactions.has(e.rxn) ? 1 : 0;
        gpu.nodeAct[e.a] += norm; if (e.b >= 0) gpu.nodeAct[e.b] += norm;
      });
      gpu.net.nodes.forEach((n, i) => {
        gpu.nodeData[i * 4] = V.sel.metabolites.has(n.id) && st.selection?.kind === "metabolite" && st.selection.id === n.id ? 1 : V.sel.metabolites.has(n.id) ? 0.35 : 0;
        gpu.nodeData[i * 4 + 1] = V.probeActive && V.probe.metabolites.has(n.id) ? 1 : 0;
        gpu.nodeData[i * 4 + 2] = Math.min(1, gpu.nodeAct[i] / 3);
      });
      gpu.nodeTex.needsUpdate = true;
      setSelMet(st.selection?.kind === "metabolite" ? st.selection.id : null);
    }
    // per-frame: integrate particle phase, ease width/brightness
    const ef = 0.35 + 0.65 * Math.min(1.2, V.energy);
    const a = 1 - Math.exp(-dt * 6);
    for (let i = 0; i < gpu.net.edges.length; i++) {
      gpu.phase[i] = (gpu.phase[i] + gpu.edgeSpeed[i] * ef * dt * V.motion) % 1;
      const o = i * 4;
      gpu.edgeData[o] = gpu.phase[i] < 0 ? gpu.phase[i] + 1 : gpu.phase[i];
      gpu.edgeData[o + 1] += (gpu.edgeTarget[i * 3] - gpu.edgeData[o + 1]) * a;
      gpu.edgeData[o + 2] += (gpu.edgeTarget[i * 3 + 1] - gpu.edgeData[o + 2]) * a;
      gpu.edgeData[o + 3] = gpu.edgeTarget[i * 3 + 2];
    }
    gpu.edgeTex.needsUpdate = true;

    // label anchors follow the cell
    for (let i = 0; i < hubLabels.length; i++) {
      const g = labelRefs.current[i];
      if (g) g.position.set(hubLabels[i].u[0] * V.R, hubLabels[i].u[1] * V.R + 0.5, hubLabels[i].u[2] * V.R);
    }
    if (selLabel.current && selMet) {
      const ni = gpu.net.nodeIndex.get(selMet);
      if (ni !== undefined) { const u = gpu.net.nodes[ni].u; selLabel.current.position.set(u[0] * V.R, u[1] * V.R + 0.6, u[2] * V.R); }
    }
  });

  const labelStyle: React.CSSProperties = {
    font: "10px var(--font-mono, ui-monospace, monospace)", color: "var(--text, #d8f3ff)", background: "var(--glass, rgba(10,18,24,.6))",
    border: "1px solid var(--border, rgba(120,220,255,.3))", padding: "1px 5px", whiteSpace: "nowrap", pointerEvents: "none", letterSpacing: "0.04em",
  };
  return (
    <group ref={groupRef} visible={false}>
      <mesh geometry={gpu.edgeGeo} material={mats.edge} frustumCulled={false} renderOrder={10} />
      <mesh geometry={gpu.partGeo} material={mats.part} frustumCulled={false} renderOrder={11} />
      <mesh geometry={gpu.nodeGeo} material={mats.node} frustumCulled={false} renderOrder={12} />
      {labelsOn && hubLabels.map((n, i) => (
        <group key={n.id} ref={(g) => { labelRefs.current[i] = g; }}>
          <Html center zIndexRange={[5, 0]} style={{ pointerEvents: "none" }}><div style={{ ...labelStyle, opacity: 0.8 }}>{n.id}</div></Html>
        </group>
      ))}
      {selMet && (
        <group ref={selLabel}>
          <Html center zIndexRange={[6, 0]} style={{ pointerEvents: "none" }}><div style={{ ...labelStyle, borderColor: "var(--amber, #ffb547)", color: "var(--amber, #ffb547)" }}>{selMet}</div></Html>
        </group>
      )}
    </group>
  );
}
