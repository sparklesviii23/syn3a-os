import { createRoot } from "react-dom/client";
import { useEffect } from "react";
import "../../styles/base.css";
import { useStore } from "../../store";
import CellViewport from "../CellViewport";
import ProteinInspector from "../ProteinInspector";

(window as unknown as { __store: typeof useStore }).__store = useStore;

/** dev harness: boots the store and renders the cell viewport plus the inspector for the selected gene (not part of the shipped app) */
function Preview() {
  const theme = useStore((s) => s.theme);
  const sel = useStore((s) => s.selection);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { void useStore.getState().boot(); }, []);
  const ready = useStore((s) => s.ready);
  const showInspector = sel?.kind === "gene";
  return (
    <div style={{ position: "fixed", inset: 0, display: "flex", background: "var(--bg)" }}>
      <div style={{ position: "relative", flex: 1 }}>{ready && <CellViewport />}</div>
      {showInspector && (
        <div style={{ width: 360, overflow: "auto", padding: 10, borderLeft: "1px solid var(--border)", background: "var(--bg)" }}>
          <ProteinInspector geneId={sel.id} />
        </div>
      )}
    </div>
  );
}
const w = window as unknown as { __root?: ReturnType<typeof createRoot> };
w.__root ??= createRoot(document.getElementById("root")!);
w.__root.render(<Preview />);
