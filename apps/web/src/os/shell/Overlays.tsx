import { useEffect } from "react";
import { Icon } from "./icons";
import { useShell } from "./shellStore";
import { Kbd } from "./ui";

const SEEN_KEY = "syn3a.os.seen.v1";
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export function Toasts() {
  const toasts = useShell((s) => s.toasts);
  return (
    <div className="os-toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="os-toast" data-tone={t.tone}>
          <span className="os-toast-bar" />
          <span>{t.msg}</span>
        </div>
      ))}
    </div>
  );
}

/** First-run controls hint; re-openable from the top bar or the palette. */
export function ControlsHint({ live }: { live: boolean }) {
  const open = useShell((s) => s.helpOpen);
  const setOpen = useShell((s) => s.setHelpOpen);

  useEffect(() => {
    if (!live) return;
    try {
      if (!localStorage.getItem(SEEN_KEY)) {
        const t = setTimeout(() => setOpen(true), 900);
        return () => clearTimeout(t);
      }
    } catch {
      /* storage unavailable: skip the first-run hint */
    }
  }, [live, setOpen]);

  const dismiss = () => {
    setOpen(false);
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && dismiss();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;
  const mod = isMac ? "Cmd" : "Ctrl";
  return (
    <aside className="os-card os-hint" role="dialog" aria-label="Controls" aria-modal="false">
      <header className="os-card-head os-card-head-static">
        <span className="os-card-title">Controls</span>
        <span className="os-grow" />
        <button type="button" className="os-iconbtn" onClick={dismiss} aria-label="Dismiss controls hint">
          <Icon name="close" size={13} />
        </button>
      </header>
      <ul className="os-hint-list">
        <li><span>Orbit</span><span className="os-dim">drag in the viewport</span></li>
        <li><span>Zoom</span><span className="os-dim">scroll, or Macro / Meso / Micro</span></li>
        <li><span>Inspect</span><span className="os-dim">click a gene, protein or pathway</span></li>
        <li><span>Command</span><span><Kbd>{mod}</Kbd><Kbd>K</Kbd> <span className="os-dim">genes, media, experiments</span></span></li>
        <li><span>Run / pause</span><span><Kbd>Space</Kbd></span></li>
        <li><span>Perturb</span><span className="os-dim">try <b className="os-mono">ko pgi</b> or <b className="os-mono">media glucose</b></span></li>
      </ul>
      <button type="button" className="os-btn os-btn-primary" onClick={dismiss}>
        Got it
      </button>
    </aside>
  );
}
