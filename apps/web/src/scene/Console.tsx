import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useStore } from "../store";
import { SCREEN, clamp, smoothstep } from "./config";
import { SCREEN_PX, drawConsole } from "./consoleTexture";
import { glassFrag, glassVert, glowFrag, glowVert } from "./shaders";

const HOUSING_PAD = 0.05;

function Rod({ a, b, r }: { a: THREE.Vector3; b: THREE.Vector3; r: number }) {
  const { pos, quat, len } = useMemo(() => {
    const d = b.clone().sub(a);
    const len = d.length();
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
    return { pos: a.clone().add(b).multiplyScalar(0.5), quat, len };
  }, [a, b]);
  return (
    <mesh position={pos} quaternion={quat} castShadow>
      <cylinderGeometry args={[r, r, len, 20]} />
      <meshStandardMaterial color="#dfe3e6" metalness={1} roughness={0.3} envMapIntensity={1.1} />
    </mesh>
  );
}

/**
 * Tank console: aluminium housing + glass, a canvas texture with the live readout.
 * Hover = glow + pointer cursor, click starts the fly-in.
 */
export default function Console() {
  const invalidate = useThree((s) => s.invalidate);
  const gl = useThree((s) => s.gl);
  const state = useRef({ hover: 0, target: 0, last: 0, key: "" });

  const { ctx, tex } = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = SCREEN_PX.w;
    canvas.height = SCREEN_PX.h;
    const ctx = canvas.getContext("2d")!;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    return { ctx, tex };
  }, []);

  useEffect(() => {
    tex.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
    drawConsole(ctx, { sample: null, history: [], t: 0, hover: 0, time: 0 });
    tex.needsUpdate = true;
    return () => {
      document.body.style.cursor = "";
      tex.dispose();
    };
  }, [ctx, gl, tex]);

  const glass = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: glassVert,
        fragmentShader: glassFrag,
        uniforms: { uStrength: { value: 0.85 } },
        transparent: true,
        depthWrite: false,
      }),
    [],
  );
  // the readout dims into the OS backdrop colour as the camera docks, so no ghost text shows through the fading OS
  const dim = useMemo(() => new THREE.MeshBasicMaterial({ color: "#05080b", transparent: true, opacity: 0, depthWrite: false, toneMapped: false }), []);
  const glow = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: glowVert,
        fragmentShader: glowFrag,
        uniforms: { uColor: { value: new THREE.Color("#35d9ff") }, uAlpha: { value: 0 }, uScale: { value: new THREE.Vector2(1, 1.25) } },
        transparent: true,
        depthWrite: false,
      }),
    [],
  );

  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05);
    const st = state.current;
    const s = useStore.getState();
    const interactive = s.mode === "lab" || s.mode === "undocking";
    const target = interactive ? st.target : 0;
    st.hover += (target - st.hover) * (1 - Math.exp(-dt * 9));
    glow.uniforms.uAlpha.value = st.hover * 0.7;
    dim.opacity = smoothstep(0.55, 0.97, s.dock);
    dim.color.set(s.theme === "clinical" ? "#eef2f5" : "#05080b");
    dim.visible = dim.opacity > 0.002;
    if (!interactive && document.body.style.cursor === "pointer") document.body.style.cursor = "";

    // redraw the readout ~4x/s idle, ~20x/s while the hover animation / pulse is visible; skipped once docked
    const now = performance.now();
    const period = st.hover > 0.02 ? 50 : 250;
    if (s.dock < 0.999 && now - st.last > period) {
      st.last = now;
      drawConsole(ctx, {
        sample: s.state?.sample ?? null,
        history: s.history,
        t: s.state?.t ?? 0,
        hover: clamp(st.hover, 0, 1),
        time: now / 1000,
      });
      tex.needsUpdate = true;
    }
  });

  const activate = () => {
    const s = useStore.getState();
    if (s.mode === "lab" || s.mode === "undocking") s.setMode("docking");
  };

  const w = SCREEN.w;
  const h = SCREEN.h;
  const rodA = useMemo(() => new THREE.Vector3(1.18, 0.15, 0.5), []);
  const rodB = useMemo(() => new THREE.Vector3(1.9, 0.07, 0.95), []);

  const over = (e: { stopPropagation(): void }) => {
    e.stopPropagation();
    const s = useStore.getState();
    if (s.mode !== "lab" && s.mode !== "undocking") return;
    state.current.target = 1;
    document.body.style.cursor = "pointer";
    invalidate();
  };
  const out = () => {
    state.current.target = 0;
    document.body.style.cursor = "";
  };

  return (
    <group>
      {/* floor foot + pylon + conduit to the tank plinth */}
      <group position={[SCREEN.pos.x, 0, SCREEN.pos.z]} rotation={[0, SCREEN.yaw, 0]}>
        <mesh position={[0, 0.025, -0.16]} castShadow receiveShadow>
          <cylinderGeometry args={[0.34, 0.34, 0.05, 64]} />
          <meshStandardMaterial color="#dfe3e6" metalness={1} roughness={0.42} envMapIntensity={1.1} />
        </mesh>
        <mesh position={[0, 0.525, -0.16]} castShadow receiveShadow>
          <boxGeometry args={[0.14, 1.05, 0.07]} />
          <meshStandardMaterial color="#e3e7ea" metalness={1} roughness={0.28} envMapIntensity={1.2} />
        </mesh>
        <mesh position={[0, 1.04, -0.1]} castShadow>
          <boxGeometry args={[0.11, 0.1, 0.16]} />
          <meshStandardMaterial color="#d3d8dc" metalness={1} roughness={0.32} envMapIntensity={1.1} />
        </mesh>
      </group>
      <Rod a={rodA} b={rodB} r={0.024} />

      <group position={SCREEN.pos} rotation={SCREEN.euler}>
        {/* hover aura */}
        <mesh position={[0, 0, -0.06]} material={glow} renderOrder={0.4} raycast={() => null}>
          <planeGeometry args={[w * 1.9, h * 2.1]} />
        </mesh>
        {/* aluminium housing */}
        <mesh position={[0, 0, -0.027]} castShadow receiveShadow onPointerOver={over} onPointerOut={out} onClick={(e) => (e.stopPropagation(), activate())}>
          <boxGeometry args={[w + HOUSING_PAD * 2, h + HOUSING_PAD * 2, 0.054]} />
          <meshStandardMaterial color="#e1e5e8" metalness={1} roughness={0.3} envMapIntensity={1.2} />
        </mesh>
        {/* inner black glass border */}
        <mesh position={[0, 0, 0.0008]}>
          <planeGeometry args={[w + 0.022, h + 0.022]} />
          <meshBasicMaterial color="#05090c" toneMapped={false} />
        </mesh>
        {/* live readout */}
        <mesh position={[0, 0, 0.0016]} onPointerOver={over} onPointerOut={out} onClick={(e) => (e.stopPropagation(), activate())}>
          <planeGeometry args={[w, h]} />
          <meshBasicMaterial map={tex} toneMapped={false} />
        </mesh>
        <mesh position={[0, 0, 0.0028]} material={dim} renderOrder={5} raycast={() => null}>
          <planeGeometry args={[w + 0.022, h + 0.022]} />
        </mesh>
        {/* glass cover */}
        <mesh position={[0, 0, 0.004]} material={glass} renderOrder={6} raycast={() => null}>
          <planeGeometry args={[w + 0.01, h + 0.01]} />
        </mesh>
      </group>
    </group>
  );
}
