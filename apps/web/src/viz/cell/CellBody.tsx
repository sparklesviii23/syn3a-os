import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { crowdMats, makeCrowdMaterial, makeMembraneMaterial, U, type CrowdKind } from "./shaders";
import type { World } from "./population";
import { V } from "./vizState";

type FracKey = "enzyme" | "rib" | "mem" | "full";
function fracOf(k: FracKey): number {
  switch (k) {
    case "rib": return V.fracRib;
    case "mem": return V.fracMem;
    default: return V.fracV;
  }
}

/** one population = opaque pass + glass pass sharing a single GPU geometry */
function Pop({ geometry, glassGeometry, glassFrac = 1, kind, frac, jit, tumble, copy }: {
  geometry: THREE.BufferGeometry; glassGeometry?: THREE.BufferGeometry; glassFrac?: number; kind: CrowdKind; frac: FracKey; jit?: number; tumble?: number; copy?: number;
}) {
  const [opaque, glass] = useMemo(
    () => [makeCrowdMaterial(kind, "opaque", { jit, tumble }), makeCrowdMaterial(kind, "glass", { jit, tumble })],
    [kind, jit, tumble],
  );
  useEffect(() => () => {
    for (const m of [opaque, glass]) {
      m.dispose();
      const i = crowdMats.indexOf(m);
      if (i >= 0) crowdMats.splice(i, 1);
    }
  }, [opaque, glass]);
  const glassRef = useRef<THREE.Mesh>(null);
  const opaqueRef = useRef<THREE.Mesh>(null);
  const rel = useRef({ sel: null as unknown, probe: null as unknown, count: 0 });
  useFrame(() => {
    if (rel.current.sel !== V.sel || rel.current.probe !== V.probe) {
      rel.current.sel = V.sel; rel.current.probe = V.probe;
      const arr = (geometry.getAttribute("iData") as THREE.BufferAttribute).array;
      const n = arr.length / 4;
      let c = 0;
      const structural = kind === "ribosome" && (V.sel.structural || V.probe.structural);
      if (structural) c = n;
      else for (let i = 0; i < n; i++) {
        const g = arr[i * 4 + 2];
        if (g >= 0 && (V.sel.genes.has(g) || V.probe.genes.has(g))) { c++; if (c > 0) break; }
      }
      rel.current.count = c;
    }
    const f = fracOf(frac);
    const second = kind === "dna" && copy === 1;
    const repl = U.uRepl.value;
    for (const m of [opaque, glass]) {
      m.uniforms.uFrac.value = m === glass ? f * glassFrac : f;
      if (kind === "dna") {
        const seg = 0.02 + 0.26 * THREE.MathUtils.clamp(repl * 1.1, 0, 1) * (0.45 + 0.55 * V.pinch);
        const sign = second ? -1 : 1;
        m.uniforms.uNucShift.value.set(0, 0, repl > 0.03 ? sign * seg : 0);
        m.uniforms.uNucRepl.value = repl;
        m.uniforms.uNucCopy.value = copy ?? 0;
      }
    }
    const dimming = Math.max(U.uFocus.value, U.uMeso.value) > 0.01 || V.lysisT >= 0;
    const show = second ? repl > 0.03 : true;
    const dimBase = Math.max(U.uFocus.value, U.uMeso.value);
    if (opaqueRef.current) opaqueRef.current.visible = show && (dimBase < 0.985 || rel.current.count > 0 || V.lysisT >= 0);
    if (glassRef.current) glassRef.current.visible = dimming && show;
  });
  return (
    <>
      <mesh ref={opaqueRef} geometry={geometry} material={opaque} frustumCulled={false} renderOrder={0} />
      <mesh ref={glassRef} geometry={glassGeometry ?? geometry} material={glass} frustumCulled={false} renderOrder={1} />
    </>
  );
}

export function Crowd({ world }: { world: World }) {
  return (
    <>
      {world.enzymes.map((p) => <Pop key={p.name} geometry={p.geometry} glassGeometry={p.glassGeometry} glassFrac={0.6} kind="enzyme" frac="enzyme" jit={0.2} tumble={0.5} />)}
      <Pop geometry={world.ribosomes.geometry} glassGeometry={world.ribosomes.glassGeometry} glassFrac={0.8} kind="ribosome" frac="rib" jit={0.12} tumble={0.18} />
      <Pop geometry={world.trna.geometry} glassFrac={0.5} kind="trna" frac="full" jit={0.32} tumble={0.9} />
      <Pop geometry={world.transporters.geometry} kind="transporter" frac="mem" jit={0.03} tumble={0.0} />
      <Pop geometry={world.strands} glassFrac={0.7} kind="strand" frac="full" jit={0.22} tumble={0.15} />
      <Pop geometry={world.genome.geometry} kind="dna" frac="full" jit={0} tumble={0} copy={0} />
      <Pop geometry={world.genome.geometry} kind="dna" frac="full" jit={0} tumble={0} copy={1} />
    </>
  );
}

export function Membrane() {
  const sphere = useMemo(() => new THREE.SphereGeometry(1, 144, 96), []);
  const outer = useMemo(() => makeMembraneMaterial(0, THREE.DoubleSide), []);
  const inner = useMemo(() => makeMembraneMaterial(1, THREE.DoubleSide), []);
  return (
    <>
      <mesh geometry={sphere} material={inner} frustumCulled={false} renderOrder={2} />
      <mesh geometry={sphere} material={outer} frustumCulled={false} renderOrder={3} />
    </>
  );
}
