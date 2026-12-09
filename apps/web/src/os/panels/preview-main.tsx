/** Standalone harness: mounts every registered panel in a grid. Not part of the app bundle (served at /panels-preview.html). */
import { createRoot } from "react-dom/client";
import { useEffect } from "react";
import "../../styles/base.css";
import "../../styles/panels.css";
import { useStore } from "../../store";
import { PANELS } from "./index";
import type { LeanResult, McsResult } from "../../backend";

declare global {
  interface Window {
    __store: typeof useStore;
  }
}
window.__store = useStore;

/** `?mockmcs` replaces the heavy backend calls with canned results so the success path of the MCS panel can be exercised. */
function installMocks() {
  const b = useStore.getState().backend;
  if (!b) return;
  const g = useStore.getState().data!.genes.filter((x) => x.in_imb155);
  const pick = (i: number) => g[i % g.length].mm;
  b.findMinimalCutSets = async (k, _pw, onProgress) => {
    const sets: McsResult["sets"] = [];
    for (let i = 0; i < 40; i++) sets.push({ genes: [pick(i * 3), pick(i * 3 + 1)].sort(), size: 2, verified: true });
    for (let i = 0; i < 8 && k >= 3; i++) sets.push({ genes: [pick(i + 60), pick(i + 61), pick(i + 62)].sort(), size: 3, verified: true });
    for (let i = 1; i <= 5; i++) {
      onProgress?.(i);
      await new Promise((r) => setTimeout(r, 200));
    }
    return { maxCardinality: k, sets, singleEssential: g.slice(0, 12).map((x) => x.mm), lpSolves: 4821, seconds: 3.7, exact: true, note: "mock result (preview only)" };
  };
  b.proveMcsLean = async (genes): Promise<LeanResult> => ({
    genes,
    lethal: true,
    certificate: "farkas-dual",
    leanSource: `-- mock certificate\ntheorem mcs_lethal : True := trivial\n-- genes: ${genes.join(", ")}\n`,
    verified: null,
    checker: "python-fractions",
    message: "Farkas dual verified in exact rational arithmetic.",
    bound: "0",
  });
}

function Preview() {
  const theme = useStore((s) => s.theme);
  const ready = useStore((s) => s.ready);
  const error = useStore((s) => s.error);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    void useStore.getState().boot();
  }, []);
  useEffect(() => {
    if (ready && new URLSearchParams(location.search).has("mockmcs")) installMocks();
  }, [ready]);
  const only = new URLSearchParams(location.search).get("only");
  const panels = only ? PANELS.filter((p) => p.id === only) : PANELS;
  return (
    <div className="pv-root">
      <div className="pv-bar">
        <b>panels preview</b>
        <button onClick={() => useStore.getState().toggleTheme()}>theme: {theme}</button>
        <span>{ready ? "engine ready" : error ? `error: ${error}` : "booting"}</span>
      </div>
      <div className="pv-grid" style={only ? { gridTemplateColumns: "minmax(0, 100%)" } : undefined}>
        {panels.map((p) => (
          <div className="pv-cell" key={p.id}>
            <h3>
              {p.title} <span style={{ opacity: 0.6 }}>[{p.dock}]</span>
            </h3>
            <div style={{ overflow: "hidden" }}>
              <p.component />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Preview />);
