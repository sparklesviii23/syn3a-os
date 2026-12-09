import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { useStore } from "../../store";
import { COMMON_GLSL, U, hex3 } from "./shaders";
import type { World } from "./population";
import { V } from "./vizState";

const VERT = /* glsl */ `
${COMMON_GLSL}
attribute vec3 iA; attribute vec3 iB; attribute vec3 iOffA; attribute vec3 iOffB; attribute vec4 iJ; attribute vec2 iM;
varying float vT; varying float vStage; varying float vPh; varying vec3 vW; varying float vFacing;
void main(){
  float t = position.y;
  vec3 A = cellShape(iA) + iOffA + jitter(iJ.x, uTime) * iJ.y;
  vec3 B = cellShape(iB) + iOffB + jitter(iJ.z, uTime) * iJ.w;
  vec3 d = B - A;
  float L = length(d) + 1e-4;
  vec3 side = normalize(cross(d, vec3(0.31, 1.0, 0.17)) + 1e-4);
  vec3 C = 0.5 * (A + B) + side * L * 0.22;
  float it = 1.0 - t;
  vec3 P = it * it * A + 2.0 * it * t * C + t * t * B;
  vec3 T = normalize(2.0 * it * (C - A) + 2.0 * t * (B - C) + 1e-5);
  vec3 up = abs(T.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 N1 = normalize(cross(T, up));
  vec3 N2 = cross(T, N1);
  float rad = 0.032 * (0.4 + 0.6 * sin(3.14159 * t));
  vec3 dir = N1 * position.x + N2 * position.z;
  vec3 w = P + dir * rad;
  vec4 mv = viewMatrix * vec4(w, 1.0);
  gl_Position = projectionMatrix * mv;
  vT = t; vStage = iM.x; vPh = iM.y; vW = w;
  vFacing = abs(dot(normalize(mat3(viewMatrix) * dir), normalize(-mv.xyz)));
}
`;
const FRAG = /* glsl */ `
${COMMON_GLSL}
uniform vec3 uC0; uniform vec3 uC1; uniform vec3 uC2; uniform float uVis;
varying float vT; varying float vStage; varying float vPh; varying vec3 vW; varying float vFacing;
void main(){
  if (uSliceOn > 0.5 && dot(vW, uPlane.xyz) > uPlane.w) discard;
  vec3 col = vStage < 0.5 ? uC0 : (vStage < 1.5 ? uC1 : uC2);
  float sp = 0.45 + 0.2 * vStage;
  float pulse = pow(0.5 + 0.5 * sin((vT * 1.0 - uClock * sp + vPh) * 6.2831), 8.0);
  float edge = smoothstep(0.0, 0.1, vT) * smoothstep(1.0, 0.9, vT);
  float a = (0.14 + 0.7 * pulse) * (0.4 + 0.6 * vFacing) * edge * uVis;
  vec3 c = mix(col, vec3(1.0), pulse * 0.5);
  c = mix(c, c * 0.55, uTheme);
  gl_FragColor = vec4(c, clamp(a * (1.0 + 0.6 * uTheme), 0.0, 1.0));
}
`;

const MAX = 320;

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

/** transcription -> translation chains: locus -> mRNA -> translating ribosomes -> protein copies, with pulses travelling along the links */
export default function Chains({ world }: { world: World }) {
  const geo = useMemo(() => {
    const base = tubeBase(12, 4);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.setAttribute("position", base.getAttribute("position"));
    g.setAttribute("iA", new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3));
    g.setAttribute("iB", new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3));
    g.setAttribute("iOffA", new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3));
    g.setAttribute("iOffB", new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3));
    g.setAttribute("iJ", new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4));
    g.setAttribute("iM", new THREE.InstancedBufferAttribute(new Float32Array(MAX * 2), 2));
    g.instanceCount = 0;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 200);
    return g;
  }, []);
  const mat = useMemo(
    () => new THREE.ShaderMaterial({
      uniforms: { ...U, uC0: { value: hex3("#ffb547") }, uC1: { value: hex3("#38e1ff") }, uC2: { value: hex3("#3dffb0") }, uVis: { value: 0 } },
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    }),
    [],
  );
  const mesh = useRef<THREE.Mesh>(null);
  const k = useRef({ sel: null as unknown, built: false, theme: -1 });
  const strandsByGene = useMemo(() => {
    const m = new Map<number, number[]>();
    world.strandGene.forEach((g, i) => { let l = m.get(g); if (!l) m.set(g, (l = [])); l.push(i); });
    return m;
  }, [world]);
  const riboByGene = useMemo(() => {
    const m = new Map<number, number[]>();
    const p = world.ribosomes;
    for (let i = 0; i < p.n; i++) { const g = p.iData[i * 4 + 2]; if (g >= 0) { let l = m.get(g); if (!l) m.set(g, (l = [])); l.push(i); } }
    return m;
  }, [world]);
  const enzByGene = useMemo(() => {
    const m = new Map<number, [number, number][]>();
    world.enzymes.forEach((p, pi) => {
      for (let i = 0; i < p.n; i++) { const g = p.iData[i * 4 + 2]; let l = m.get(g); if (!l) m.set(g, (l = [])); l.push([pi, i]); }
    });
    return m;
  }, [world]);
  const trpByGene = useMemo(() => {
    const m = new Map<number, number[]>();
    const p = world.transporters;
    for (let i = 0; i < p.n; i++) { const g = p.iData[i * 4 + 2]; let l = m.get(g); if (!l) m.set(g, (l = [])); l.push(i); }
    return m;
  }, [world]);

  const defaultGenes = useMemo(
    () => [...world.polysomeGenes].map((i) => world.genes[i]).sort((a, b) => (b.rec.mrna_copies ?? 0) - (a.rec.mrna_copies ?? 0)).slice(0, 5).map((g) => g.idx),
    [world],
  );

  const build = (genes: number[]) => {
    const A = geo.getAttribute("iA") as THREE.InstancedBufferAttribute, B = geo.getAttribute("iB") as THREE.InstancedBufferAttribute;
    const OA = geo.getAttribute("iOffA") as THREE.InstancedBufferAttribute, OB = geo.getAttribute("iOffB") as THREE.InstancedBufferAttribute;
    const J = geo.getAttribute("iJ") as THREE.InstancedBufferAttribute, M = geo.getAttribute("iM") as THREE.InstancedBufferAttribute;
    let n = 0;
    const push = (a: ArrayLike<number>, ao: ArrayLike<number> | null, sa: number, ja: number, b: ArrayLike<number>, bo: ArrayLike<number> | null, sb: number, jb: number, stage: number, ph: number) => {
      if (n >= MAX) return;
      A.setXYZ(n, a[0], a[1], a[2]); B.setXYZ(n, b[0], b[1], b[2]);
      OA.setXYZ(n, ao?.[0] ?? 0, ao?.[1] ?? 0, ao?.[2] ?? 0); OB.setXYZ(n, bo?.[0] ?? 0, bo?.[1] ?? 0, bo?.[2] ?? 0);
      J.setXYZW(n, sa, ja, sb, jb); M.setXY(n, stage, ph);
      n++;
    };
    const gu = world.genome.geneU;
    for (const g of genes) {
      const L = [gu[g * 3], gu[g * 3 + 1], gu[g * 3 + 2]];
      const strands = (strandsByGene.get(g) ?? []).slice(0, 4);
      const ribos = (riboByGene.get(g) ?? []).slice(0, 10);
      const enz = (enzByGene.get(g) ?? []).slice(0, 14);
      const trp = (trpByGene.get(g) ?? []).slice(0, 8);
      for (const s of strands) push(L, null, 0.5, 0, world.strandAnchor.subarray(s * 3, s * 3 + 3), null, world.strandSeed[s], 0.22, 0, (s * 0.37) % 1);
      const src = strands.length ? world.strandAnchor.subarray(strands[0] * 3, strands[0] * 3 + 3) : L;
      const srcSeed = strands.length ? world.strandSeed[strands[0]] : 0.5;
      for (const r of ribos) {
        const p = world.ribosomes;
        push(src, null, srcSeed, 0.22, p.iPos.subarray(r * 3, r * 3 + 3), p.iOff.subarray(r * 3, r * 3 + 3), p.iData[r * 4 + 3], 0.12, 1, (r * 0.21) % 1);
      }
      enz.forEach(([pi, i], q) => {
        const p = world.enzymes[pi];
        let from: ArrayLike<number> = src, fo: ArrayLike<number> | null = null, fs = srcSeed, fj = 0.22;
        if (ribos.length) { const r = ribos[q % ribos.length]; from = world.ribosomes.iPos.subarray(r * 3, r * 3 + 3); fo = world.ribosomes.iOff.subarray(r * 3, r * 3 + 3); fs = world.ribosomes.iData[r * 4 + 3]; fj = 0.12; }
        push(from, fo, fs, fj, p.iPos.subarray(i * 3, i * 3 + 3), null, p.iData[i * 4 + 3], 0.2, 2, (q * 0.13) % 1);
      });
      for (const i of trp) {
        const p = world.transporters;
        push(src, null, srcSeed, 0.22, p.iPos.subarray(i * 3, i * 3 + 3), null, p.iData[i * 4 + 3], 0.03, 2, (i * 0.17) % 1);
      }
    }
    for (const a of [A, B, OA, OB, J, M]) a.needsUpdate = true;
    geo.instanceCount = n;
  };

  useFrame(() => {
    const kk = k.current;
    if (!kk.built || kk.sel !== V.sel) {
      kk.built = true;
      kk.sel = V.sel;
      let genes: number[];
      if (V.sel.genes.size) {
        genes = [...V.sel.genes]
          .filter((g) => strandsByGene.has(g) || enzByGene.has(g) || trpByGene.has(g))
          .sort((a, b) => (world.genes[b].rec.mrna_copies ?? 0) - (world.genes[a].rec.mrna_copies ?? 0))
          .slice(0, V.sel.genes.size === 1 ? 1 : 5);
      } else genes = defaultGenes;
      build(genes);
    }
    const clin = V.theme === "clinical" ? 1 : 0;
    if (clin !== kk.theme) { kk.theme = clin; mat.blending = clin ? THREE.NormalBlending : THREE.AdditiveBlending; mat.uniforms.uC0.value.copy(clin ? hex3("#c7770a") : hex3("#ffb547")); mat.uniforms.uC1.value.copy(clin ? hex3("#0a8fb8") : hex3("#38e1ff")); mat.uniforms.uC2.value.copy(clin ? hex3("#0b9e6a") : hex3("#3dffb0")); }
    const st = useStore.getState();
    const vis = V.hasSelection ? Math.max(V.focus, 0) : V.meso * 0.65;
    mat.uniforms.uVis.value = vis * (V.lysisT >= 0 ? 0 : 1);
    if (mesh.current) mesh.current.visible = vis > 0.01 && st.state?.sample.phase !== "lysed";
  });
  return <mesh ref={mesh} geometry={geo} material={mat} frustumCulled={false} renderOrder={13} />;
}
