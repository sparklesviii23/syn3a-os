import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useStore } from "../../store";
import CellViewport from "../../viz/CellViewport";
import "../../styles/os.css";
import CommandPalette from "./CommandPalette";
import { Dock, FloatingPanels } from "./Docks";
import { smoothstep } from "./format";
import { ControlsHint, Toasts } from "./Overlays";
import Settings from "./Settings";
import Telemetry from "./Telemetry";
import Timeline from "./Timeline";
import TopBar from "./TopBar";
import { useShell } from "./shellStore";

const LIVE_AT = 0.95;

/**
 * Reveal is a pure function of `store.dock` (0..1, written every frame by the lab camera fly-in).
 * It is applied straight to the DOM from a store subscription so no React render happens per frame.
 */
function applyReveal(el: HTMLElement, dock: number, mode: string): boolean {
  const r = smoothstep(0.55, 1, dock);
  const live = dock > LIVE_AT && mode !== "undocking" && mode !== "lab";
  const st = el.style;
  st.setProperty("--os-r", r.toFixed(4));
  st.opacity = r >= 0.999 ? "1" : r.toFixed(4);
  if (r >= 0.999) {
    st.transform = "";
    st.filter = "";
    st.clipPath = "";
  } else {
    st.transform = `scale(${(0.96 + 0.04 * r).toFixed(4)})`;
    st.filter = `blur(${((1 - r) * 14).toFixed(2)}px) saturate(${(0.6 + 0.4 * r).toFixed(3)})`;
    const inset = ((1 - r) * 5).toFixed(3);
    st.clipPath = `inset(${inset}% ${inset}% ${inset}% ${inset}% round ${((1 - r) * 22).toFixed(2)}px)`;
  }
  st.pointerEvents = live ? "auto" : "none";
  el.toggleAttribute("inert", !live);
  el.setAttribute("aria-hidden", live ? "false" : "true");
  el.dataset.live = live ? "1" : "0";
  return live;
}

function useReveal(ref: RefObject<HTMLDivElement | null>) {
  const [live, setLive] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let lastDock = NaN;
    let lastMode = "";
    let lastLive = false;
    const sync = (dock: number, mode: string) => {
      if (dock === lastDock && mode === lastMode) return;
      lastDock = dock;
      lastMode = mode;
      const l = applyReveal(el, dock, mode);
      if (l !== lastLive) {
        lastLive = l;
        setLive(l);
      }
    };
    const s = useStore.getState();
    sync(s.dock, s.mode);
    return useStore.subscribe((st) => sync(st.dock, st.mode));
  }, [ref]);
  return live;
}

function useHotkeys(live: boolean) {
  useEffect(() => {
    if (!live) return;
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        s.setPalette(!s.paletteOpen);
        return;
      }
      if (e.key === "Escape") {
        const sh = useShell.getState();
        if (sh.compareMode) sh.setCompareMode(false);
        return;
      }
      if (e.key === " " && !e.metaKey && !e.ctrlKey && !s.paletteOpen) {
        const t = e.target as HTMLElement | null;
        if (t && (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t.tagName) || t.isContentEditable || t.closest("[role=dialog]"))) return;
        e.preventDefault();
        s.setRunning(!s.running);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [live]);
}

function Splash() {
  const ready = useStore((s) => s.ready);
  const error = useStore((s) => s.error);
  if (ready) return null;
  return (
    <div className="os-splash os-mono" role="status">
      <span className="os-splash-ring" />
      {error ? "Engine failed to start" : "Starting metabolic engine…"}
    </div>
  );
}

export default function ResearchOS() {
  const rootRef = useRef<HTMLDivElement>(null);
  const live = useReveal(rootRef);
  const paletteOpen = useStore((s) => s.paletteOpen);
  const settingsOpen = useShell((s) => s.settingsOpen);
  useHotkeys(live);

  // palette can only be open while the OS is live
  useEffect(() => {
    if (!live && useStore.getState().paletteOpen) useStore.getState().setPalette(false);
  }, [live]);

  return (
    <div ref={rootRef} className="os-root" data-live="0" aria-hidden="true">
      <div className="os-backdrop" aria-hidden="true" />
      <TopBar />
      <div className="os-main">
        <Dock side="left" />
        <main className="os-center">
          <div className="os-viewport">
            <div className="os-viewport-stage">
              <CellViewport />
            </div>
            <span className="os-corner" data-c="tl" aria-hidden="true" />
            <span className="os-corner" data-c="tr" aria-hidden="true" />
            <span className="os-corner" data-c="bl" aria-hidden="true" />
            <span className="os-corner" data-c="br" aria-hidden="true" />
            <Telemetry />
            <ControlsHint live={live} />
            <Splash />
          </div>
          <Dock side="bottom" />
          <Timeline />
        </main>
        <Dock side="right" />
      </div>
      <FloatingPanels />
      <Toasts />
      {paletteOpen && live && <CommandPalette />}
      {settingsOpen && <Settings />}
    </div>
  );
}
