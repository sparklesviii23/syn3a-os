import { Environment, Lightformer, MeshReflectorMaterial } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";

const WHITE = "#f6f6f4";
const WALL = "#f3f2ef";

/** Large-format floor tiles: white with hair-line seams, so the perspective reads without breaking the white. */
function useFloorTexture() {
  return useMemo(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 512;
    const g = c.getContext("2d")!;
    g.fillStyle = "#f8f8f7";
    g.fillRect(0, 0, 512, 512);
    const grd = g.createRadialGradient(256, 256, 40, 256, 256, 360);
    grd.addColorStop(0, "rgba(255,255,255,0.5)");
    grd.addColorStop(1, "rgba(215,218,220,0.35)");
    g.fillStyle = grd;
    g.fillRect(0, 0, 512, 512);
    g.fillStyle = "rgba(190,196,200,0.9)";
    g.fillRect(0, 0, 512, 2);
    g.fillRect(0, 0, 2, 512);
    g.fillStyle = "rgba(255,255,255,0.8)";
    g.fillRect(0, 2, 512, 1);
    g.fillRect(2, 0, 1, 512);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(26, 26);
    t.anisotropy = 8;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
}

function Floor() {
  const map = useFloorTexture();
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <planeGeometry args={[64, 64]} />
      <MeshReflectorMaterial
        map={map}
        color="#eceeef"
        resolution={640}
        blur={[420, 140]}
        mixBlur={1.5}
        mixStrength={0.62}
        mirror={0.62}
        roughness={0.85}
        metalness={0}
        depthScale={1}
        minDepthThreshold={0.05}
        maxDepthThreshold={0.9}
      />
    </mesh>
  );
}

function Fins() {
  const xs = useMemo(() => Array.from({ length: 11 }, (_, i) => -10.6 + i * 0.62), []);
  return (
    <group>
      {xs.map((x) => (
        <mesh key={x} position={[x, 3.1, -7.15]} castShadow receiveShadow>
          <boxGeometry args={[0.16, 6.2, 0.7]} />
          <meshStandardMaterial color={WHITE} roughness={0.9} />
        </mesh>
      ))}
    </group>
  );
}

function Glazing() {
  const mullions = useMemo(() => Array.from({ length: 6 }, (_, i) => -2.4 + i * 2.3), []);
  return (
    <group position={[0, 0, -7.4]}>
      {/* frosted glazing, softly luminous */}
      <mesh position={[4.3, 3, 0]}>
        <planeGeometry args={[13.4, 6]} />
        <meshBasicMaterial color="#f4f8f9" toneMapped={false} />
      </mesh>
      {mullions.map((x) => (
        <mesh key={x} position={[x, 3, 0.06]} castShadow>
          <boxGeometry args={[0.06, 6, 0.12]} />
          <meshStandardMaterial color="#dfe3e5" metalness={0.2} roughness={0.5} />
        </mesh>
      ))}
      {[0.1, 2.75, 4.6, 6.0].map((y) => (
        <mesh key={y} position={[4.3, y, 0.06]} castShadow>
          <boxGeometry args={[13.4, 0.06, 0.12]} />
          <meshStandardMaterial color="#dfe3e5" metalness={0.2} roughness={0.5} />
        </mesh>
      ))}
    </group>
  );
}

function Furniture() {
  return (
    <group>
      {/* long monolithic bench along the left wall */}
      <mesh position={[-6.2, 0.26, -5.6]} castShadow receiveShadow>
        <boxGeometry args={[5.4, 0.52, 1.1]} />
        <meshStandardMaterial color={WHITE} roughness={0.7} />
      </mesh>
      <mesh position={[-6.2, 0.53, -5.6]} receiveShadow>
        <boxGeometry args={[5.44, 0.025, 1.14]} />
        <meshStandardMaterial color="#e3e7e9" metalness={0.9} roughness={0.35} />
      </mesh>
      {/* instruments */}
      <mesh position={[-7.4, 0.9, -5.7]} castShadow receiveShadow>
        <boxGeometry args={[0.7, 0.72, 0.5]} />
        <meshStandardMaterial color="#f5f5f4" roughness={0.45} />
      </mesh>
      <mesh position={[-7.4, 0.9, -5.44]}>
        <boxGeometry args={[0.5, 0.06, 0.012]} />
        <meshBasicMaterial color="#8de8e3" toneMapped={false} />
      </mesh>
      <mesh position={[-6.3, 0.72, -5.6]} castShadow>
        <cylinderGeometry args={[0.17, 0.2, 0.38, 40]} />
        <meshStandardMaterial color="#e6e9eb" metalness={0.95} roughness={0.3} />
      </mesh>
      {/* two columns framing the room */}
      {[
        [-8.4, -2.4],
        [10.2, -3.0],
      ].map(([x, z]) => (
        <mesh key={x} position={[x, 3.1, z]} castShadow receiveShadow>
          <cylinderGeometry args={[0.3, 0.3, 6.2, 48]} />
          <meshStandardMaterial color={WHITE} roughness={0.85} />
        </mesh>
      ))}
    </group>
  );
}

function Shell() {
  return (
    <group>
      {/* left wall behind the fins, right wall, ceiling */}
      <mesh position={[-6.0, 3.1, -7.5]} receiveShadow>
        <planeGeometry args={[14, 6.2]} />
        <meshStandardMaterial color={WALL} roughness={1} emissive="#ffffff" emissiveIntensity={0.16} />
      </mesh>
      <mesh position={[-14, 3.1, 0]} rotation={[0, Math.PI / 2, 0]} receiveShadow>
        <planeGeometry args={[40, 6.2]} />
        <meshStandardMaterial color={WALL} roughness={1} emissive="#ffffff" emissiveIntensity={0.16} />
      </mesh>
      <mesh position={[16, 3.1, 0]} rotation={[0, -Math.PI / 2, 0]} receiveShadow>
        <planeGeometry args={[40, 6.2]} />
        <meshStandardMaterial color={WALL} roughness={1} emissive="#ffffff" emissiveIntensity={0.16} />
      </mesh>
      <mesh position={[0, 6.2, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <planeGeometry args={[60, 60]} />
        <meshBasicMaterial color="#f0f0ee" />
      </mesh>
      <mesh position={[0, 3.1, 14]} rotation={[0, Math.PI, 0]}>
        <planeGeometry args={[60, 6.2]} />
        <meshStandardMaterial color={WALL} roughness={1} emissive="#ffffff" emissiveIntensity={0.16} />
      </mesh>
    </group>
  );
}

/** tank spill-light on the back wall (a soft cyan wash, parallax-correct because it lives on the wall) */
function WallSpill() {
  const tex = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 512;
    const g = c.getContext("2d")!;
    const grd = g.createRadialGradient(128, 256, 0, 128, 256, 256);
    grd.addColorStop(0, "rgba(70,225,220,0.42)");
    grd.addColorStop(0.45, "rgba(70,225,220,0.14)");
    grd.addColorStop(1, "rgba(70,225,220,0)");
    g.save();
    g.translate(128, 256);
    g.scale(0.5, 1);
    g.translate(-128, -256);
    g.fillStyle = grd;
    g.fillRect(-512, -512, 1280, 1536); // the gradient is stretched by the transform: cover the whole canvas
    g.restore();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
  return (
    <mesh position={[0, 2.0, -7.3]} raycast={() => null}>
      <planeGeometry args={[5, 8]} />
      <meshBasicMaterial map={tex} transparent depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

/** soft contact shadows (baked radial gradients) so heavy objects sit on the white floor */
function Blob({ x, z, r, o = 0.5, sy = 1 }: { x: number; z: number; r: number; o?: number; sy?: number }) {
  const tex = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    const grd = g.createRadialGradient(64, 64, 6, 64, 64, 64);
    grd.addColorStop(0, `rgba(40,52,60,${o})`);
    grd.addColorStop(0.55, `rgba(40,52,60,${o * 0.38})`);
    grd.addColorStop(1, "rgba(40,52,60,0)");
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [o]);
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[x, 0.004, z]} scale={[1, sy, 1]} renderOrder={0.2} raycast={() => null}>
      <planeGeometry args={[r * 2, r * 2]} />
      <meshBasicMaterial map={tex} transparent depthWrite={false} toneMapped={false} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} />
    </mesh>
  );
}

/** Shadow maps are static (nothing that casts moves): render once, then freeze. */
function FreezeShadows() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    const id = window.setTimeout(() => {
      gl.shadowMap.needsUpdate = true;
    }, 400);
    return () => window.clearTimeout(id);
  }, [gl]);
  return null;
}

export default function Room() {
  return (
    <>
      <color attach="background" args={["#eef0f0"]} />
      <fog attach="fog" args={["#eef0f0", 16, 38]} />
      <hemisphereLight args={["#ffffff", "#f0eeea", 0.85]} />
      <directionalLight
        position={[-5, 9, 6.5]}
        intensity={1.0}
        color="#fffdf8"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-11}
        shadow-camera-right={11}
        shadow-camera-top={9}
        shadow-camera-bottom={-9}
        shadow-camera-near={1}
        shadow-camera-far={30}
        shadow-radius={9}
        shadow-blurSamples={20}
        shadow-bias={-0.0004}
      />
      <Environment resolution={256} frames={1} environmentIntensity={0.8}>
        <color attach="background" args={["#c9d0d4"]} />
        <Lightformer form="rect" intensity={2.6} position={[0, 7, 1]} scale={[14, 10, 1]} rotation-x={Math.PI / 2} />
        <Lightformer form="rect" intensity={1.6} position={[-7, 2.5, 4]} scale={[1.6, 7, 1]} rotation-y={Math.PI / 2.4} />
        <Lightformer form="rect" intensity={1.2} position={[7, 2.5, 4]} scale={[1.2, 7, 1]} rotation-y={-Math.PI / 2.4} />
        <Lightformer form="rect" intensity={1.3} position={[0, 2.5, -8]} scale={[16, 6, 1]} />
        <Lightformer form="rect" intensity={0.9} position={[0, 2.2, 9]} scale={[14, 5, 1]} rotation-y={Math.PI} />
        <Lightformer form="ring" intensity={0.8} position={[0, 0.2, 0]} scale={10} rotation-x={-Math.PI / 2} color="#e8f6f6" />
      </Environment>
      <Floor />
      <Shell />
      <Fins />
      <Glazing />
      <Furniture />
      <WallSpill />
      <Blob x={0} z={0} r={2.7} o={0.55} />
      <Blob x={2.05} z={1.0} r={0.9} o={0.45} />
      <Blob x={-6.2} z={-5.6} r={3.6} o={0.3} sy={0.55} />
      <FreezeShadows />
    </>
  );
}
