import { Suspense, useEffect, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { PerformanceMonitor } from "@react-three/drei";
import { useStore } from "../store";
import { buildWorld, type World } from "./cell/population";
import Driver from "./cell/Driver";
import CameraRig from "./cell/CameraRig";
import { Crowd, Membrane } from "./cell/CellBody";
import MetabolicNetwork from "./cell/Network";
import Chains from "./cell/Chains";
import Telemetry from "./cell/Telemetry";
import SlicerGizmo from "./cell/SlicerGizmo";
import Markers from "./cell/Markers";
import Picker from "./cell/Picker";
import Hud from "./cell/Hud";

function useWorld(): World | null {
  const data = useStore((s) => s.data);
  const [world, setWorld] = useState<World | null>(null);
  useEffect(() => {
    if (!data) return;
    // let the loading badge paint before the (synchronous) procedural build
    const h = setTimeout(() => {
      const t0 = performance.now();
      const w = buildWorld(data.genes);
      if (import.meta.env.DEV) console.info(`[viz] world built in ${(performance.now() - t0).toFixed(0)} ms`);
      setWorld(w);
    }, 40);
    return () => clearTimeout(h);
  }, [data]);
  return world;
}

/** Hybrid holographic cryo-ET cell visualizer. Fills its (positioned) parent. */
export default function CellViewport() {
  const world = useWorld();
  const theme = useStore((s) => s.theme);
  const [dpr, setDpr] = useState(1.5);
  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden", background: theme === "clinical" ? "#e8eef2" : "#04070b" }}>
      <Canvas
        dpr={dpr}
        gl={{ antialias: true, powerPreference: "high-performance" }}
        camera={{ position: [14, 18, 54], fov: 38, near: 0.2, far: 500 }}
        style={{ position: "absolute", inset: 0 }}
        onCreated={(st) => { if (import.meta.env.DEV) (window as unknown as { __r3f: unknown }).__r3f = st; }}
      >
        <PerformanceMonitor onDecline={() => setDpr(1)} onIncline={() => setDpr(1.5)} flipflops={3} />
        <Suspense fallback={null}>
          {world && (
            <>
              <Driver world={world} />
              <CameraRig world={world} />
              <Membrane />
              <Crowd world={world} />
              <MetabolicNetwork />
              <Chains world={world} />
              <Markers world={world} />
              <Telemetry />
              <SlicerGizmo />
              <Picker world={world} />
            </>
          )}
        </Suspense>
      </Canvas>
      <div
        style={{
          position: "absolute", inset: 0, pointerEvents: "none",
          background: theme === "clinical"
            ? "radial-gradient(ellipse at 50% 45%, rgba(255,255,255,0) 40%, rgba(120,150,175,0.22) 100%)"
            : "radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 45%, rgba(0,0,0,0.55) 100%)",
        }}
      />
      <Hud loading={!world} />
    </div>
  );
}
