import { lazy, Suspense, useEffect } from "react";
import { useStore } from "./store";
import LabScene from "./scene/LabScene";

const ResearchOS = lazy(() => import("./os/shell/ResearchOS"));

/**
 * Layering: <LabScene/> (R3F canvas, always mounted, owns the camera fly-in and writes store.dock)
 *           <ResearchOS/> (DOM overlay, fades/scales in as store.dock -> 1; contains the cell viewport).
 * No hard cuts: the OS is revealed continuously from `dock`, never toggled on/off by a click handler.
 */
export default function App() {
  const mode = useStore((s) => s.mode);
  const theme = useStore((s) => s.theme);
  const boot = useStore((s) => s.boot);
  const error = useStore((s) => s.error);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    void boot();
  }, [boot]);

  return (
    <div className="app-root" data-mode={mode}>
      <LabScene />
      {mode !== "lab" && (
        <Suspense fallback={null}>
          <ResearchOS />
        </Suspense>
      )}
      {error && <div className="boot-error">Engine failed to start: {error}</div>}
    </div>
  );
}
