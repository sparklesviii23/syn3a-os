import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { audio } from "../audio/AudioEngine";
import { useStore } from "../store";
import CameraRig from "./CameraRig";
import Console from "./Console";
import { LAB_CAM } from "./config";
import Room from "./Room";
import Tank from "./Tank";

/** Drops the pixel ratio if the lab can't hold ~50 fps (laptop GPUs / external 4K displays). */
function PerfGuard() {
  const setDpr = useThree((s) => s.setDpr);
  const acc = useRef({ t: 0, n: 0, dpr: Math.min(window.devicePixelRatio || 1, 2) });
  useFrame((_, dt) => {
    const a = acc.current;
    if (dt > 0.25) return; // tab switch / resume
    a.t += dt;
    a.n++;
    if (a.t > 2.5) {
      const avg = a.t / a.n;
      if (avg > 0.021 && a.dpr > 1) {
        a.dpr = Math.max(1, a.dpr - 0.35);
        setDpr(a.dpr);
      } else if (avg > 0.024 && a.dpr > 0.75) {
        a.dpr = Math.max(0.75, a.dpr - 0.25);
        setDpr(a.dpr);
      }
      a.t = 0;
      a.n = 0;
    }
  });
  return null;
}

function SpeakerIcon({ muted }: { muted: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 9.5v5h3.6L12.5 19V5L7.6 9.5H4z" fill="currentColor" stroke="none" />
      {muted ? (
        <>
          <path d="M16.5 9.5l5 5" />
          <path d="M21.5 9.5l-5 5" />
        </>
      ) : (
        <>
          <path d="M16 9a4.2 4.2 0 010 6" />
          <path d="M18.6 6.4a8 8 0 010 11.2" />
        </>
      )}
    </svg>
  );
}

const CSS = `
.lab-hint{position:absolute;left:50%;bottom:30px;transform:translateX(-50%);font:500 11px/1 var(--font-ui,system-ui);letter-spacing:.24em;text-transform:uppercase;color:#5b6d77;opacity:0;pointer-events:none;white-space:nowrap;animation:labHintIn 1.6s ease 2.4s forwards, labHintBreath 4.2s ease-in-out 4s infinite}
.lab-hint[data-gone="1"]{animation:none;opacity:0;transition:opacity 1.2s ease}
@keyframes labHintIn{to{opacity:.78}}
@keyframes labHintBreath{0%,100%{opacity:.78}50%{opacity:.38}}
.lab-mute{position:absolute;right:22px;bottom:22px;width:40px;height:40px;border-radius:50%;display:grid;place-items:center;cursor:pointer;color:#42545e;background:rgba(255,255,255,.62);border:1px solid rgba(40,70,95,.16);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:0 6px 22px rgba(40,70,95,.10);opacity:.7;transition:opacity .3s,border-color .3s,box-shadow .3s,color .3s;padding:0}
.lab-mute:hover,.lab-mute:focus-visible{opacity:1;border-color:rgba(40,70,95,.38);box-shadow:0 6px 26px rgba(40,70,95,.18);outline:none}
.lab-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
`;

function Overlay() {
  const muted = useStore((s) => s.audioMuted);
  const setMuted = useStore((s) => s.setAudioMuted);
  const setMode = useStore((s) => s.setMode);
  const [gesture, setGesture] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // first user gesture unlocks audio (autoplay policy)
  useEffect(() => {
    const first = () => {
      setGesture(true);
      void audio.start();
      window.removeEventListener("pointerdown", first, true);
      window.removeEventListener("keydown", first, true);
    };
    window.addEventListener("pointerdown", first, true);
    window.addEventListener("keydown", first, true);
    return () => {
      window.removeEventListener("pointerdown", first, true);
      window.removeEventListener("keydown", first, true);
    };
  }, []);

  // fade the DOM chrome out as the camera docks (the OS has its own audio control)
  useEffect(() => {
    const apply = (dock: number) => {
      const el = rootRef.current;
      if (!el) return;
      const o = Math.max(0, 1 - dock * 2.5);
      el.style.opacity = String(o);
      el.style.visibility = o <= 0 ? "hidden" : "visible";
    };
    apply(useStore.getState().dock);
    return useStore.subscribe((s, p) => {
      if (s.dock !== p.dock) apply(s.dock);
    });
  }, []);

  return (
    <div ref={rootRef} style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
      <style>{CSS}</style>
      {!muted && (
        <div className="lab-hint" data-gone={gesture ? "1" : "0"}>
          click anywhere to enable sound
        </div>
      )}
      <button
        type="button"
        className="lab-mute"
        style={{ pointerEvents: "auto" }}
        aria-label={muted ? "Unmute ambient music" : "Mute ambient music"}
        aria-pressed={muted}
        title={muted ? "Sound off" : "Sound on"}
        onClick={() => setMuted(!muted)}
      >
        <SpeakerIcon muted={muted} />
      </button>
      <button type="button" className="lab-sr" style={{ pointerEvents: "auto" }} onClick={() => setMode("docking")}>
        Open the research console
      </button>
    </div>
  );
}

/**
 * The entry scene. Always mounted by <App/>. Owns the camera fly-in (see CameraRig) and the render loop gate:
 * once docked the canvas stops rendering until the OS asks to undock.
 */
export default function LabScene() {
  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden", background: "#eef0f0" }}>
      <Canvas
        dpr={[1, 2]}
        shadows="variance"
        camera={{ position: LAB_CAM.pos.toArray(), fov: LAB_CAM.fov, near: 0.1, far: 80 }}
        gl={{ antialias: true, powerPreference: "high-performance", stencil: false }}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.NeutralToneMapping;
          gl.toneMappingExposure = 1;
        }}
        style={{ position: "absolute", inset: 0 }}
      >
        <Room />
        <Tank />
        <Console />
        <CameraRig />
        <PerfGuard />
      </Canvas>
      <Overlay />
    </div>
  );
}
