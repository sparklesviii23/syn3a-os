import { Suspense, useCallback, useRef, type PointerEvent as RPointerEvent } from "react";
import { useStore } from "../../store";
import { Icon, panelGlyph } from "./icons";
import { usePanels, type ShellPanel } from "./registry";
import { useShell, type DockSide } from "./shellStore";
import { PanelBoundary, useDelayedUnmount, useNarrow } from "./ui";

const panelOpen = (p: ShellPanel, pref: { open?: boolean } | undefined) =>
  pref?.open ?? (p.defaultOpenWhen ? p.defaultOpenWhen() : p.defaultOpen);

/** Selects one panel's stored preference without re-rendering on unrelated prefs. */
function usePref(id: string) {
  return useShell((s) => s.panels[id]);
}

function focusPanel(id: string) {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => document.getElementById(`os-panel-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" })),
  );
}

function AgentBadge() {
  const n = useStore((s) => s.agentEvents.length);
  const seen = useShell((s) => s.agentSeen);
  const fresh = n - seen;
  if (fresh <= 0) return null;
  return <span className="os-badge" aria-label={`${fresh} new agent events`}>{fresh > 99 ? "99+" : fresh}</span>;
}

function RailButton({ p, side }: { p: ShellPanel; side: DockSide }) {
  const pref = usePref(p.id);
  const setPanel = useShell((s) => s.setPanel);
  const setDock = useShell((s) => s.setDock);
  const visible = !pref?.hidden;
  const open = visible && panelOpen(p, pref);
  const activate = () => {
    if (pref?.detached && visible) {
      setPanel(p.id, { open: !open }); // floating: just fold or unfold the window
      return;
    }
    if (!open) {
      setPanel(p.id, { hidden: false, detached: false, open: true });
      setDock(side, true);
      focusPanel(p.id);
    } else setPanel(p.id, { open: false });
  };
  return (
    <button
      type="button"
      className="os-rail-btn"
      data-on={open || undefined}
      data-dim={pref?.hidden || undefined}
      onClick={activate}
      title={`${p.title}${pref?.hidden ? " (hidden)" : open ? " – click to collapse" : ""}`}
      aria-label={p.title}
      aria-pressed={open}
    >
      <Icon name={p.builtin ? "agent" : panelGlyph(p.id)} />
      {p.id === "shell.agent" && <AgentBadge />}
    </button>
  );
}

export function Dock({ side }: { side: DockSide }) {
  const all = usePanels();
  const panels = all.filter((p) => p.dock === side);
  const stored = useShell((s) => s.docks[side]);
  const setDock = useShell((s) => s.setDock);
  const prefs = useShell((s) => s.panels);
  const narrow = useNarrow();
  const open = stored ?? !narrow;
  if (!panels.length) return null;

  const inDock = panels.filter((p) => !prefs[p.id]?.hidden && !prefs[p.id]?.detached);
  const horizontal = side === "bottom";
  // chevron points toward the side the dock collapses to
  const chevRot = side === "left" ? (open ? 180 : 0) : side === "right" ? (open ? 0 : 180) : open ? 90 : -90;

  return (
    <aside className="os-dock" data-side={side} data-open={open} aria-label={`${side} dock`}>
      <div className="os-rail">
        <button
          type="button"
          className="os-rail-btn os-rail-toggle"
          onClick={() => setDock(side, !open)}
          aria-expanded={open}
          aria-label={`${open ? "Collapse" : "Expand"} ${side} dock`}
          title={`${open ? "Collapse" : "Expand"} ${side} dock`}
        >
          <Icon name="chevron" style={{ transform: `rotate(${chevRot}deg)` }} />
        </button>
        {!horizontal && <span className="os-rail-sep" />}
        {panels.map((p) => (
          <RailButton key={p.id} p={p} side={side} />
        ))}
      </div>
      {open && (
        <div className="os-dock-body" data-orient={horizontal ? "row" : "col"}>
          {inDock.length === 0 && <div className="os-dock-empty os-dim">All panels hidden. Use the rail icons to restore them.</div>}
          {inDock.map((p) => (
            <PanelCard key={p.id} def={p} />
          ))}
        </div>
      )}
    </aside>
  );
}

export function PanelCard({ def, floating }: { def: ShellPanel; floating?: boolean }) {
  const pref = usePref(def.id);
  const setPanel = useShell((s) => s.setPanel);
  const open = panelOpen(def, pref);
  const mounted = useDelayedUnmount(open, 280);
  const Body = def.component;
  const toggle = useCallback(() => setPanel(def.id, { open: !open }), [setPanel, def.id, open]);

  return (
    <section
      id={`os-panel-${def.id}`}
      className="os-card os-panel"
      data-open={open}
      data-grow={(def.grow && open) || undefined}
      data-floating={floating || undefined}
      aria-label={def.title}
    >
      <header className="os-card-head">
        <button type="button" className="os-card-toggle" onClick={toggle} aria-expanded={open}>
          <Icon name="chevron" size={12} className="os-chev" />
          <span className="os-card-title">{def.title}</span>
        </button>
        <span className="os-grow" />
        <button
          type="button"
          className="os-iconbtn"
          title={floating ? "Dock panel" : "Detach panel"}
          aria-label={floating ? `Dock ${def.title}` : `Detach ${def.title}`}
          onClick={() => setPanel(def.id, floating ? { detached: false } : { detached: true, open: true })}
        >
          <Icon name={floating ? "dockback" : "detach"} size={13} />
        </button>
        <button
          type="button"
          className="os-iconbtn"
          title="Hide panel (restore from the rail)"
          aria-label={`Hide ${def.title}`}
          onClick={() => setPanel(def.id, { hidden: true })}
        >
          <Icon name="close" size={13} />
        </button>
      </header>
      <div className="os-card-body">
        <div className="os-card-scroll" inert={!open}>
          {mounted && (
            <PanelBoundary name={def.title}>
              <Suspense fallback={<div className="os-pad os-dim os-mono">loading…</div>}>
                <Body />
              </Suspense>
            </PanelBoundary>
          )}
        </div>
      </div>
    </section>
  );
}

function FloatingPanel({ def, index }: { def: ShellPanel; index: number }) {
  const pref = usePref(def.id);
  const setPanel = useShell((s) => s.setPanel);
  const ref = useRef<HTMLDivElement>(null);
  const x = pref?.x ?? 120 + index * 28;
  const y = pref?.y ?? 96 + index * 28;

  const onDown = (e: RPointerEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (!t.closest(".os-card-head") || t.closest("button")) return;
    const el = ref.current;
    if (!el) return;
    e.preventDefault();
    const parent = el.offsetParent as HTMLElement | null;
    const maxX = (parent?.clientWidth ?? window.innerWidth) - 80;
    const maxY = (parent?.clientHeight ?? window.innerHeight) - 40;
    const sx = e.clientX;
    const sy = e.clientY;
    const ox = el.offsetLeft;
    const oy = el.offsetTop;
    let nx = ox;
    let ny = oy;
    const move = (ev: PointerEvent) => {
      nx = Math.min(maxX, Math.max(-200, ox + ev.clientX - sx));
      ny = Math.min(maxY, Math.max(0, oy + ev.clientY - sy));
      el.style.left = `${nx}px`;
      el.style.top = `${ny}px`;
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setPanel(def.id, { x: nx, y: ny });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div ref={ref} className="os-float" style={{ left: x, top: y }} onPointerDown={onDown}>
      <PanelCard def={def} floating />
    </div>
  );
}

export function FloatingPanels() {
  const all = usePanels();
  const prefs = useShell((s) => s.panels);
  const list = all.filter((p) => prefs[p.id]?.detached && !prefs[p.id]?.hidden);
  if (!list.length) return null;
  return (
    <div className="os-floatlayer">
      {list.map((p, i) => (
        <FloatingPanel key={p.id} def={p} index={i} />
      ))}
    </div>
  );
}
