import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useStore } from "../../store";
import { hud, PHASES, RINGS } from "./telemetryData";
import { V, camApi, hoverBus } from "./vizState";

const mono = "var(--font-mono, ui-monospace, Menlo, monospace)";

const PHASE_COLOR: Record<string, string> = {
  growing: "var(--emerald, #3dffb0)", dividing: "var(--cyan, #38e1ff)", stressed: "var(--amber, #ffb547)",
  arrested: "#9aa7b2", starving: "var(--amber, #ffb547)", lysed: "var(--danger, #ff5d73)",
};
const RING_LABEL_COLOR = ["var(--amber, #ffb547)", "var(--emerald, #3dffb0)", "var(--cyan, #38e1ff)", "#b49cff", "var(--text, #d8f3ff)"];

const fmt = (x: number | undefined, d = 2) => (x === undefined || !isFinite(x) ? "–" : x.toFixed(d));

/** DOM layer over the canvas: telemetry labels, zoom crumbs, slicer controls, hover tooltip */
export default function Hud({ loading }: { loading: boolean }) {
  const st = useStore((s) => s.state);
  const zoom = useStore((s) => s.zoom);
  const slicer = useStore((s) => s.slicer);
  const setSlicer = useStore((s) => s.setSlicer);
  const selection = useStore((s) => s.selection);
  const data = useStore((s) => s.data);
  const info = useStore((s) => s.info);
  const sample = st?.sample;
  const wtAtp = 3.0;

  const rows = [
    { key: "ATP/ADP", v: fmt(sample?.atpAdp, 2), sub: `WT ${fmt(wtAtp, 1)} · ATP ${fmt(sample?.atp, 1)} mM` },
    { key: "μ GROWTH", v: `${fmt(sample?.mu, 3)}/h`, sub: `${fmt((sample?.muRatio ?? 1) * 100, 0)}% WT` },
    { key: "MEMBRANE", v: `${fmt((sample?.integrity ?? 1) * 100, 0)}%`, sub: V.lipid < 0.6 ? "LIPID SYNTHESIS STALLED" : "integrity" },
    { key: "DIVISION", v: `${fmt(((sample?.volume ?? 1) - 1) * 100, 0)}%`, sub: `V ${fmt(sample?.volume, 2)}× · gen ${sample?.generation ?? 0}` },
  ];
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const botRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const upd = () => {
      const a = hud.alpha;
      const root = rootRef.current;
      if (!root) return;
      const narrow = hud.w < 520 || hud.h < 330;
      rowRefs.current.forEach((el) => { if (el) el.style.display = narrow ? "none" : "flex"; });
      root.style.opacity = String(Math.min(1, a * 1.4));
      root.style.visibility = a < 0.03 ? "hidden" : "visible";
      if (a < 0.03) return;
      rows.forEach((_, i) => {
        const el = rowRefs.current[i];
        if (!el) return;
        const rr = hud.rpx * RINGS[i].k;
        el.style.transform = `translate(${hud.cx - 10}px, ${hud.cy - rr - 1}px) translate(-100%, -50%)`;
      });
      const b = botRef.current;
      if (b) b.style.transform = `translate(${hud.cx}px, ${Math.min(hud.cy + hud.rpx * 1.58 + 6, hud.h - 40)}px) translate(-50%, 0)`;
    };
    hud.listeners.add(upd);
    return () => { hud.listeners.delete(upd); };
  }, []);

  const hover = useSyncExternalStore(
    (cb) => { hoverBus.listeners.add(cb); return () => { hoverBus.listeners.delete(cb); }; },
    () => hoverBus.value,
  );
  const hg = hover && data ? data.genes[hover.gene] : null;

  const panel: React.CSSProperties = {
    background: "var(--glass, rgba(10,18,24,.62))", border: "1px solid var(--border, rgba(120,220,255,.28))", color: "var(--text, #d8f3ff)",
    fontFamily: mono, fontSize: 10, letterSpacing: "0.08em", backdropFilter: "blur(10px)",
  };
  const btn = (on: boolean): React.CSSProperties => ({
    ...panel, background: on ? "var(--cyan, #38e1ff)" : "var(--glass, rgba(10,18,24,.62))", color: on ? "var(--bg, #05080b)" : "var(--text, #d8f3ff)",
    padding: "4px 9px", cursor: "pointer", textTransform: "uppercase", border: `1px solid ${on ? "var(--cyan, #38e1ff)" : "var(--border, rgba(120,220,255,.28))"}`,
  });
  const dtH = st?.steady?.doublingTimeH;
  const wtDt = info && info.wtGrowthPerH ? Math.LN2 / info.wtGrowthPerH : undefined;

  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none", fontFamily: mono }}>
      <div ref={rootRef}>
        {rows.map((r, i) => (
          <div key={r.key} ref={(el) => { rowRefs.current[i] = el; }} style={{ position: "absolute", left: 0, top: 0, willChange: "transform", whiteSpace: "nowrap", font: `10px ${mono}`, letterSpacing: "0.06em", display: "flex", gap: 7, alignItems: "baseline" }}>
            <span style={{ color: "var(--text-dim, #7fa6b8)", fontSize: 9, letterSpacing: "0.14em" }}>{r.key}</span>
            <span style={{ color: RING_LABEL_COLOR[i], fontWeight: 700, fontSize: 12 }}>{r.v}</span>
            <span style={{ color: r.sub.startsWith("LIPID") ? "var(--danger, #ff5d73)" : "var(--text-dim, #7fa6b8)", fontSize: 9 }}>{r.sub}</span>
          </div>
        ))}
        <div ref={botRef} style={{ position: "absolute", left: 0, top: 0, textAlign: "center", willChange: "transform", whiteSpace: "nowrap" }}>
          <div style={{ display: "flex", gap: 4, justifyContent: "center", marginBottom: 3 }}>
            {PHASES.map((p) => (
              <span key={p} style={{ fontSize: 8.5, letterSpacing: "0.1em", padding: "1px 5px", border: `1px solid ${sample?.phase === p ? PHASE_COLOR[p] : "var(--border, rgba(120,220,255,.2))"}`, color: sample?.phase === p ? PHASE_COLOR[p] : "var(--text-dim, #7fa6b8)", opacity: sample?.phase === p ? 1 : 0.55 }}>
                {p.toUpperCase()}
              </span>
            ))}
          </div>
          <div style={{ fontSize: 10, letterSpacing: "0.12em" }}>
            <span style={{ color: "var(--text-dim, #7fa6b8)" }}>JCVI-SYN3A · {Math.round((sample?.radiusNm ?? 200) * 2)} NM · DOUBLING TIME </span>
            <span style={{ color: "var(--text, #d8f3ff)", fontWeight: 600 }}>{dtH ? `${fmt(dtH, 2)} h` : st?.steady?.viable === false ? "NON-VIABLE" : "–"}</span>
            <span style={{ color: "var(--text-dim, #7fa6b8)" }}>  ·  WT {fmt(wtDt, 2)} h</span>
          </div>
        </div>
      </div>

      {/* zoom crumbs */}
      <div style={{ position: "absolute", right: 12, top: 12, display: "flex", gap: 0, pointerEvents: "auto" }}>
        {(["macro", "meso", "micro"] as const).map((z) => {
          const disabled = z === "micro" && selection?.kind !== "gene";
          return (
            <button
              key={z}
              disabled={disabled}
              onClick={() => camApi.flyTo?.(z)}
              style={{ ...btn(zoom === z), marginRight: z === "micro" ? 0 : -1, opacity: disabled ? 0.4 : 1, cursor: disabled ? "default" : "pointer" }}
              title={z === "macro" ? "Whole cell + telemetry rings" : z === "meso" ? "iMB155 metabolic circuit + flux" : "Selected gene focus"}
            >
              {z}
            </button>
          );
        })}
      </div>

      {/* slicer controls */}
      <div style={{ position: "absolute", left: 12, bottom: 12, display: "flex", gap: 6, alignItems: "center", pointerEvents: "auto", flexWrap: "wrap", maxWidth: 360 }}>
        <button style={btn(slicer.enabled)} onClick={() => setSlicer({ enabled: !slicer.enabled })} title="Optical slicer: tomographic clipping plane">
          ◐ Slicer
        </button>
        {slicer.enabled && (
          <>
            {(["x", "y", "z"] as const).map((a) => (
              <button key={a} style={btn(slicer.axis === a)} onClick={() => setSlicer({ axis: a })}>{a}</button>
            ))}
            <button style={btn(false)} onClick={() => { V.sliceSign = -V.sliceSign; }} title="Flip the removed side">⇄</button>
            <input
              type="range" min={-1} max={1} step={0.01} value={slicer.offset}
              onChange={(e) => setSlicer({ offset: parseFloat(e.target.value) })}
              style={{ width: 120, accentColor: "var(--cyan, #38e1ff)" }}
            />
            <span style={{ ...panel, padding: "3px 6px", border: "none", background: "transparent" }}>{slicer.offset >= 0 ? "+" : ""}{slicer.offset.toFixed(2)} R</span>
          </>
        )}
      </div>

      {hover && (hg || hover.label) && (
        <div style={{ position: "absolute", left: hover.x + 14, top: hover.y + 12, ...panel, padding: "5px 8px", maxWidth: 260, lineHeight: 1.35 }}>
          {hover.label ? (
            <>
              <div style={{ color: "var(--cyan, #38e1ff)", fontWeight: 600 }}>{hover.label}</div>
              <div style={{ color: "var(--text-dim, #7fa6b8)" }}>{hover.kind}{hover.sub ? ` · ${hover.sub}` : ""} · click to select</div>
            </>
          ) : (
            hg && (
              <>
                <div style={{ color: "var(--cyan, #38e1ff)", fontWeight: 600 }}>{hg.symbol || hg.locus} <span style={{ color: "var(--text-dim, #7fa6b8)", fontWeight: 400 }}>{hg.locus}</span></div>
                <div style={{ whiteSpace: "normal", letterSpacing: "0.02em" }}>{hg.product}</div>
                <div style={{ color: "var(--text-dim, #7fa6b8)" }}>{hover.kind} · {hg.category} · click to inspect</div>
              </>
            )
          )}
        </div>
      )}

      {loading && (
        <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
          <div style={{ ...panel, padding: "10px 16px", letterSpacing: "0.18em" }}>BUILDING MOLECULAR MODEL …</div>
        </div>
      )}
    </div>
  );
}
