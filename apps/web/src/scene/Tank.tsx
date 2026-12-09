import { useFrame } from "@react-three/fiber";
import { useMemo } from "react";
import * as THREE from "three";
import { TANK, labTime, rng } from "./config";
import { bubbleFrag, bubbleVert, causticFrag, causticVert, glassFrag, glassVert, glowFrag, glowVert, liquidFrag, liquidVert } from "./shaders";
import Cells from "./Cells";

const GLASS_H = TANK.capBottom - TANK.baseTop - 0.06;
const GLASS_Y = (TANK.capBottom + TANK.baseTop) / 2;
const LIQ_H = GLASS_H - 0.02;

function Aluminium({ rough = 0.34, color = "#e3e7ea" }: { rough?: number; color?: string }) {
  return <meshStandardMaterial color={color} metalness={1} roughness={rough} envMapIntensity={1.15} />;
}

function Plinth() {
  return (
    <group>
      <mesh position={[0, 0.04, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[1.38, 1.38, 0.08, 96]} />
        <Aluminium rough={0.5} color="#d9dee1" />
      </mesh>
      <mesh position={[0, 0.19, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[1.22, 1.22, 0.22, 96]} />
        <Aluminium />
      </mesh>
      {/* LED band wrapping the plinth */}
      <mesh position={[0, 0.19, 0]}>
        <cylinderGeometry args={[1.2225, 1.2225, 0.016, 96]} />
        <meshBasicMaterial color="#9ffcf5" toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.35, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[1.04, 1.22, 0.1, 96]} />
        <Aluminium rough={0.28} />
      </mesh>
      <mesh position={[0, 0.42, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[1.04, 1.04, 0.04, 96]} />
        <Aluminium rough={0.26} />
      </mesh>
      {/* sample port */}
      <mesh position={[0, 0.2, 1.235]} rotation={[Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[0.07, 0.07, 0.05, 32]} />
        <Aluminium rough={0.2} />
      </mesh>
      <mesh position={[0, 0.2, 1.262]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.045, 0.045, 0.012, 32]} />
        <meshStandardMaterial color="#20272b" roughness={0.4} metalness={0.2} />
      </mesh>
    </group>
  );
}

function Cap() {
  return (
    <group>
      <mesh position={[0, 3.38, 0]} castShadow>
        <cylinderGeometry args={[1.04, 1.04, 0.04, 96]} />
        <Aluminium rough={0.26} />
      </mesh>
      <mesh position={[0, 3.45, 0]} castShadow>
        <cylinderGeometry args={[1.14, 1.04, 0.1, 96]} />
        <Aluminium rough={0.28} />
      </mesh>
      <mesh position={[0, 3.57, 0]} castShadow>
        <cylinderGeometry args={[1.14, 1.14, 0.14, 96]} />
        <Aluminium />
      </mesh>
      <mesh position={[0, 3.57, 0]}>
        <cylinderGeometry args={[1.1425, 1.1425, 0.014, 96]} />
        <meshBasicMaterial color="#9ffcf5" toneMapped={false} />
      </mesh>
      <mesh position={[0, 3.71, 0]} castShadow>
        <cylinderGeometry args={[0.78, 1.14, 0.14, 96]} />
        <Aluminium rough={0.3} />
      </mesh>
      {/* feed lines up to the ceiling */}
      {[-0.36, 0.36].map((x) => (
        <group key={x} position={[x, 0, 0]}>
          <mesh position={[0, 4.95, 0]} castShadow>
            <cylinderGeometry args={[0.042, 0.042, 2.5, 24]} />
            <Aluminium rough={0.25} />
          </mesh>
          <mesh position={[0, 3.82, 0]} castShadow>
            <cylinderGeometry args={[0.07, 0.07, 0.1, 24]} />
            <Aluminium rough={0.3} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function Gaskets() {
  return (
    <group>
      <mesh position={[0, TANK.baseTop + 0.035, 0]}>
        <cylinderGeometry args={[1.012, 1.012, 0.07, 96]} />
        <meshStandardMaterial color="#232a2e" roughness={0.55} metalness={0.15} />
      </mesh>
      <mesh position={[0, TANK.capBottom - 0.035, 0]}>
        <cylinderGeometry args={[1.012, 1.012, 0.07, 96]} />
        <meshStandardMaterial color="#232a2e" roughness={0.55} metalness={0.15} />
      </mesh>
    </group>
  );
}

function TieRods() {
  return (
    <group>
      {[0, 1, 2, 3].map((i) => {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        return (
          <mesh key={i} position={[Math.cos(a) * 1.115, (TANK.baseTop + TANK.capBottom) / 2, Math.sin(a) * 1.115]} castShadow>
            <cylinderGeometry args={[0.017, 0.017, TANK.capBottom - TANK.baseTop, 16]} />
            <Aluminium rough={0.22} />
          </mesh>
        );
      })}
    </group>
  );
}

function Glass() {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: glassVert,
        fragmentShader: glassFrag,
        uniforms: { uStrength: { value: 1 } },
        transparent: true,
        depthWrite: false,
      }),
    [],
  );
  const matInner = useMemo(() => {
    const m = mat.clone();
    m.uniforms = { uStrength: { value: 0.55 } };
    m.side = THREE.BackSide;
    return m;
  }, [mat]);
  return (
    <group position={[0, GLASS_Y, 0]}>
      <mesh renderOrder={0.5} material={matInner} raycast={() => null}>
        <cylinderGeometry args={[TANK.rGlassIn, TANK.rGlassIn, GLASS_H, 96, 1, true]} />
      </mesh>
      <mesh renderOrder={5} material={mat} raycast={() => null}>
        <cylinderGeometry args={[TANK.rGlassOut, TANK.rGlassOut, GLASS_H, 96, 1, true]} />
      </mesh>
    </group>
  );
}

function Liquid() {
  const { back, front } = useMemo(() => {
    const uniforms = () => ({
      uTime: { value: 0 },
      uBack: { value: 0 },
      uY0: { value: TANK.y0 },
      uY1: { value: TANK.y1 },
      uR: { value: TANK.rLiquid },
      uGlow: { value: 1 },
    });
    const mk = (isBack: boolean) => {
      const u = uniforms();
      u.uBack.value = isBack ? 1 : 0;
      return new THREE.ShaderMaterial({
        vertexShader: liquidVert,
        fragmentShader: liquidFrag,
        uniforms: u,
        transparent: true,
        depthWrite: false,
        side: isBack ? THREE.BackSide : THREE.FrontSide,
      });
    };
    return { back: mk(true), front: mk(false) };
  }, []);
  useFrame(() => {
    const t = labTime();
    back.uniforms.uTime.value = t;
    front.uniforms.uTime.value = t;
  });
  return (
    <group position={[0, GLASS_Y, 0]}>
      <mesh material={back} renderOrder={1} raycast={() => null}>
        <cylinderGeometry args={[TANK.rLiquid, TANK.rLiquid, LIQ_H, 80, 1, false]} />
      </mesh>
      <mesh material={front} renderOrder={4} raycast={() => null}>
        <cylinderGeometry args={[TANK.rLiquid, TANK.rLiquid, LIQ_H, 80, 1, false]} />
      </mesh>
    </group>
  );
}

const N_BUBBLES = 150;
function Bubbles() {
  const { mesh, mat } = useMemo(() => {
    const geo = new THREE.SphereGeometry(1, 8, 6);
    const r = rng(7);
    const data = new Float32Array(N_BUBBLES * 4);
    for (let i = 0; i < N_BUBBLES; i++) {
      data[i * 4] = r(); // phase
      data[i * 4 + 1] = Math.pow(r(), 0.8); // plume radius
      data[i * 4 + 2] = r(); // size / angle seed
      data[i * 4 + 3] = 0.045 + r() * 0.06; // cycles per second
    }
    geo.setAttribute("aB", new THREE.InstancedBufferAttribute(data, 4));
    const mat = new THREE.ShaderMaterial({
      vertexShader: bubbleVert,
      fragmentShader: bubbleFrag,
      uniforms: { uTime: { value: 0 }, uY0: { value: TANK.y0 }, uY1: { value: TANK.y1 }, uR: { value: TANK.rLiquid - 0.03 } },
      transparent: true,
      depthWrite: false,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, N_BUBBLES);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    mesh.raycast = () => {};
    return { mesh, mat };
  }, []);
  useFrame(() => {
    mat.uniforms.uTime.value = labTime();
  });
  return <primitive object={mesh} />;
}

function FloorCaustics() {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: causticVert,
        fragmentShader: causticFrag,
        uniforms: { uTime: { value: 0 }, uR: { value: 3.3 }, uIntensity: { value: 1 } },
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    [],
  );
  const glow = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: glowVert,
        fragmentShader: glowFrag,
        uniforms: { uColor: { value: new THREE.Color("#3fd9d4") }, uAlpha: { value: 0.28 }, uScale: { value: new THREE.Vector2(1, 1) } },
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    [],
  );
  useFrame(() => {
    mat.uniforms.uTime.value = labTime();
  });
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, 0]} material={glow} renderOrder={1} raycast={() => null}>
        <planeGeometry args={[9, 9]} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.007, 0]} material={mat} renderOrder={2} raycast={() => null}>
        <planeGeometry args={[7.2, 7.2]} />
      </mesh>
    </group>
  );
}

export default function Tank() {
  return (
    <group>
      <Plinth />
      <Cap />
      <Gaskets />
      <TieRods />
      <FloorCaustics />
      <Glass />
      <Liquid />
      <Cells />
      <Bubbles />
      <pointLight position={[0, 0.75, 0]} color="#46e6dc" intensity={7} distance={6.5} decay={1.6} />
      <pointLight position={[0, 2.6, 0]} color="#7ff3ea" intensity={3} distance={4.5} decay={1.8} />
    </group>
  );
}
