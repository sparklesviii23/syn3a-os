import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useStore } from "../../store";
import type { Comparison, ExperimentNode } from "../../backend";
import { DASH, fmt, fmtDur, phaseMeta, truncate, type Tone } from "./format";
import { Icon } from "./icons";
import { toast, useShell } from "./shellStore";
import { Chip, Segmented, useOsRoot } from "./ui";

const SPEEDS = [1, 5, 20, 100, 500];
const SP = 88; // x spacing
const LH = 40; // lane height
const PADX = 22;
const PADY = 14;

const creatorTone = (c: string): Tone => (c === "human" ? "info" : c === "agent" ? "agent" : "mute");

// ---------------------------------------------------------------- tree layout

interface Placed {
  node: ExperimentNode;
  depth: number;
  lane: number;
}

function layoutTree(nodes: ExperimentNode[]) {
  const ids = new Set(nodes.map((n) => n.id));
  const kids = new Map<string, ExperimentNode[]>();
  const roots: ExperimentNode[] = [];
  for (const n of nodes) {
    if (n.parent && ids.has(n.parent) && n.parent !== n.id) {
      const l = kids.get(n.parent) ?? [];
      l.push(n);
      kids.set(n.parent, l);
    } else roots.push(n);
  }
  const placed = new Map<string, Placed>();
  let lane = -1;
  const visit = (n: ExperimentNode, depth: number, ln: number) => {
    if (placed.has(n.id)) return;
    placed.set(n.id, { node: n, depth, lane: ln });
    (kids.get(n.id) ?? []).forEach((k, i) => visit(k, depth + 1, i === 0 ? ln : ++lane));
  };
  for (const r of roots) visit(r, 0, ++lane);
  for (const n of nodes) if (!placed.has(n.id)) visit(n, 0, ++lane); // cycles / orphans
  const list = [...placed.values()];
  const edges: [Placed, Placed][] = [];
  for (const p of list) {
    const par = p.node.parent ? placed.get(p.node.parent) : undefined;
    if (par && par !== p) edges.push([par, p]);
  }
  return {
    list,
    edges,
    lanes: Math.max(1, lane + 1),
    depth: Math.max(0, ...list.map((p) => p.depth)),
  };
}

function perturbationSummary(n: ExperimentNode): string {
  const p = n.perturbation;
  const parts: string[] = [];
  if (p.knockouts.length) parts.push(`${p.knockouts.length} KO`);
  const m = Object.keys(p.media).length;
  if (m) parts.push(`${m} media`);
  const s = Object.keys(p.stimulate).length;
  if (s) parts.push(`${s} stim`);
  return parts.join(" · ") || "wild type";
}

// ---------------------------------------------------------------- experiment tree

function ExperimentTree({
  nodes,
  currentId,
  picks,
  compare,
  onPick,
}: {
  nodes: ExperimentNode[];
  currentId: string | undefined;
  picks: { a?: string; b?: string };
  compare: boolean;
  onPick: (id: string) => void;
}) {
  const lay = useMemo(() => layoutTree(nodes), [nodes]);
  const [hover, setHover] = useState<{ node: ExperimentNode; x: number; y: number } | null>(null);
  const curRef = useRef<SVGGElement>(null);
  const osRoot = useOsRoot();
  const w = PADX * 2 + lay.depth * SP + 40;
  const h = PADY * 2 + (lay.lanes - 1) * LH + 30;
  const pos = (p: Placed) => ({ x: PADX + p.depth * SP, y: PADY + p.lane * LH });

  useEffect(() => {
    curRef.current?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [currentId, nodes.length]);

  const key = (e: KeyboardEvent, id: string) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onPick(id);
    }
  };

  if (!nodes.length) return <div className="os-tree-empty os-dim os-mono">No experiments yet</div>;

  return (
    <div className="os-tree" data-compare={compare || undefined}>
      <svg width={w} height={h} role="group" aria-label="Experiment tree">
        {lay.edges.map(([a, b]) => {
          const p = pos(a);
          const q = pos(b);
          const d =
            p.y === q.y ? `M${p.x} ${p.y}H${q.x}` : `M${p.x} ${p.y}C${p.x + SP * 0.45} ${p.y} ${q.x - SP * 0.45} ${q.y} ${q.x} ${q.y}`;
          return <path key={a.node.id + b.node.id} d={d} className="os-edge" data-tone={creatorTone(b.node.createdBy)} />;
        })}
        {lay.list.map((pl) => {
          const { x, y } = pos(pl);
          const n = pl.node;
          const cur = n.id === currentId;
          const ph = phaseMeta(n.phase);
          const tag = picks.a === n.id ? "A" : picks.b === n.id ? "B" : null;
          return (
            <g
              key={n.id}
              ref={cur ? curRef : undefined}
              className="os-node"
              data-current={cur || undefined}
              data-tone={creatorTone(n.createdBy)}
              transform={`translate(${x} ${y})`}
              role="button"
              tabIndex={0}
              aria-label={`${n.label}, ${n.createdBy}, growth ${fmt(n.growthRatio, 2)} times wild type, ${n.phase}${cur ? ", current" : ""}`}
              aria-current={cur || undefined}
              onClick={() => onPick(n.id)}
              onKeyDown={(e) => key(e, n.id)}
              onPointerEnter={(e) => setHover({ node: n, x: e.clientX, y: e.clientY })}
              onPointerMove={(e) => setHover({ node: n, x: e.clientX, y: e.clientY })}
              onPointerLeave={() => setHover(null)}
              onFocus={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setHover({ node: n, x: r.left + r.width / 2, y: r.top });
              }}
              onBlur={() => setHover(null)}
            >
              <circle r="14" className="os-node-hit" />
              {cur && <circle r="11" className="os-node-pulse" />}
              <circle r="8" className="os-node-ring" data-ptone={ph.tone} />
              <circle r="4.2" className="os-node-core" />
              {tag && (
                <g transform="translate(9 -9)">
                  <rect x="-5" y="-5" width="10" height="10" className="os-node-tag" />
                  <text className="os-node-tagtext" textAnchor="middle" dy="3">{tag}</text>
                </g>
              )}
              <text className="os-node-label" y="21" textAnchor="middle">{truncate(n.label, 13)}</text>
              <text className="os-node-sub" y="31" textAnchor="middle">×{fmt(n.growthRatio, 2)}</text>
            </g>
          );
        })}
      </svg>
      {hover && osRoot && createPortal(
        <div className="os-tip" style={{ left: hover.x, top: hover.y }} role="tooltip">
          <div className="os-tip-title">{hover.node.label}</div>
          <div className="os-tip-row">
            <Chip tone={creatorTone(hover.node.createdBy)}>{hover.node.createdBy}</Chip>
            <Chip tone={phaseMeta(hover.node.phase).tone}>{hover.node.phase}</Chip>
          </div>
          <div className="os-mono os-small">
            growth ×{fmt(hover.node.growthRatio, 3)} WT · t {fmtDur(hover.node.t)}
          </div>
          <div className="os-mono os-small os-dim">{perturbationSummary(hover.node)}</div>
        </div>,
        osRoot,
      )}
    </div>
  );
}

// ---------------------------------------------------------------- compare popover

function Pair({ label, a, b, unit }: { label: ReactNode; a: ReactNode; b: ReactNode; unit?: string }) {
  return (
    <div className="os-cmp-row">
      <span className="os-label">{label}</span>
      <span className="os-val os-cmp-a">{a}{unit && <i>{unit}</i>}</span>
      <span className="os-val os-cmp-b">{b}{unit && <i>{unit}</i>}</span>
    </div>
  );
}

function DiffPairs({ title, rec }: { title: string; rec: Record<string, [number | null, number | null]> }) {
  const e = Object.entries(rec);
  if (!e.length) return null;
  return (
    <div className="os-cmp-sec">
      <div className="os-label">{title}</div>
      {e.map(([k, [a, b]]) => (
        <div key={k} className="os-diff os-mono">
          <span>{k}</span>
          <span>
            {a == null ? "default" : a} <Icon name="chevron" size={10} /> {b == null ? "default" : b}
          </span>
        </div>
      ))}
    </div>
  );
}

function ComparePopover({
  a,
  b,
  nodes,
  res,
  err,
  loading,
  onClose,
}: {
  a: string;
  b: string;
  nodes: ExperimentNode[];
  res: Comparison | null;
  err: string | null;
  loading: boolean;
  onClose: () => void;
}) {
  const name = (id: string) => nodes.find((n) => n.id === id)?.label ?? id;
  const maxD = res ? Math.max(1e-9, ...res.topFluxChanges.map((f) => Math.abs(f.delta))) : 1;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div className="os-card os-cmp" role="dialog" aria-label="Experiment comparison" tabIndex={-1} ref={ref} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <header className="os-card-head os-card-head-static">
        <span className="os-card-title">Compare</span>
        <span className="os-cmp-key">
          <b data-k="a">A</b> {truncate(name(a), 18)}
        </span>
        <span className="os-cmp-key">
          <b data-k="b">B</b> {truncate(name(b), 18)}
        </span>
        <span className="os-grow" />
        <button type="button" className="os-iconbtn" onClick={onClose} aria-label="Close comparison">
          <Icon name="close" size={13} />
        </button>
      </header>
      <div className="os-cmp-body">
        {loading && <div className="os-dim os-mono os-pad">comparing…</div>}
        {err && <div className="os-pad os-err os-mono">{err}</div>}
        {res && (
          <>
            <Pair label={<>Growth <i className="os-nocase">μ</i></>} a={fmt(res.growth[0], 3)} b={fmt(res.growth[1], 3)} unit="/h" />
            <Pair label="ATP / ADP" a={fmt(res.atpAdp[0], 2)} b={fmt(res.atpAdp[1], 2)} />
            <Pair
              label="Phase"
              a={<Chip tone={phaseMeta(res.phase[0]).tone}>{res.phase[0]}</Chip>}
              b={<Chip tone={phaseMeta(res.phase[1]).tone}>{res.phase[1]}</Chip>}
            />
            <div className="os-cmp-sec">
              <div className="os-label">Perturbation difference</div>
              {res.perturbationDiff.knockouts.onlyA.length === 0 &&
              res.perturbationDiff.knockouts.onlyB.length === 0 &&
              Object.keys(res.perturbationDiff.media).length === 0 &&
              Object.keys(res.perturbationDiff.stimulate).length === 0 ? (
                <div className="os-dim os-mono os-small">Identical perturbations</div>
              ) : (
                <div className="os-chips">
                  {res.perturbationDiff.knockouts.onlyA.map((g) => (
                    <Chip key={"a" + g} tone="info" title="Knocked out only in A">A KO {g}</Chip>
                  ))}
                  {res.perturbationDiff.knockouts.onlyB.map((g) => (
                    <Chip key={"b" + g} tone="agent" title="Knocked out only in B">B KO {g}</Chip>
                  ))}
                </div>
              )}
            </div>
            <DiffPairs title="Media (A to B)" rec={res.perturbationDiff.media} />
            <DiffPairs title="Stimulation (A to B)" rec={res.perturbationDiff.stimulate} />
            <div className="os-cmp-sec">
              <div className="os-label">Top flux changes (mmol/gDW/h)</div>
              {res.topFluxChanges.length === 0 && <div className="os-dim os-mono os-small">No flux differences</div>}
              <div className="os-flux">
                {res.topFluxChanges.slice(0, 10).map((f) => (
                  <div key={f.rxn} className="os-flux-row" title={`${f.rxn}: ${f.a.toFixed(3)} to ${f.b.toFixed(3)}`}>
                    <span className="os-mono os-flux-id">{f.rxn}</span>
                    <span className="os-flux-bar" data-neg={f.delta < 0 || undefined}>
                      <i style={{ width: `${(Math.abs(f.delta) / maxD) * 100}%` }} />
                    </span>
                    <span className="os-mono os-flux-d">{f.delta > 0 ? "+" : ""}{f.delta.toFixed(2)}</span>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- time ruler

function TimeRuler() {
  const history = useStore((s) => s.history);
  const [hover, setHover] = useState<number | null>(null);
  const first = history[0];
  const last = history[history.length - 1];
  const span = first && last ? Math.max(1e-6, last.t - first.t) : 1;
  const W = 400;
  const H = 22;
  const wt = useStore((s) => s.info?.wtGrowthPerH ?? 0.342);

  const path = useMemo(() => {
    if (history.length < 2) return "";
    const top = Math.max(wt * 1.1, ...history.map((s) => s.mu));
    const stride = Math.max(1, Math.ceil(history.length / 200));
    let d = "";
    for (let i = 0; i < history.length; i += stride) {
      const s = history[i];
      const x = ((s.t - history[0].t) / span) * W;
      const y = H - 4 - (s.mu / top) * (H - 8);
      d += `${d ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
    }
    return d;
  }, [history, span, wt]);

  const ticks = useMemo(() => {
    if (!first) return [] as number[];
    const raw = span / 6;
    const mag = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-6))));
    const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
    const out: number[] = [];
    for (let t = Math.ceil(first.t / step) * step; t <= first.t + span; t += step) out.push(t);
    return out;
  }, [first, span]);

  const hv = hover != null && history.length ? history[Math.min(history.length - 1, Math.max(0, Math.round(hover * (history.length - 1))))] : null;
  const shown = hv ?? last;

  return (
    <div className="os-ruler" aria-label="Simulated time (read only)">
      <div className="os-ruler-readout os-mono">
        <span className="os-val">{shown ? fmtDur(shown.t) : DASH}</span>
        <span className="os-sub">{shown ? (shown.t >= 120 ? `${shown.t.toFixed(0)} min · μ ${shown.mu.toFixed(3)}` : `μ ${shown.mu.toFixed(3)} /h`) : ""}</span>
      </div>
      <svg
        className="os-ruler-svg"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
        }}
        onPointerLeave={() => setHover(null)}
      >
        {first &&
          ticks.map((t) => {
            const x = ((t - first.t) / span) * W;
            return <line key={t} x1={x} x2={x} y1={H - 5} y2={H} className="os-tick" />;
          })}
        <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} className="os-tick" />
        {path && <path d={path} className="os-ruler-mu" />}
        <line x1={hover != null ? hover * W : W - 1} x2={hover != null ? hover * W : W - 1} y1="0" y2={H} className="os-playhead" data-hover={hover != null || undefined} />
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------- timeline bar

export default function Timeline() {
  const running = useStore((s) => s.running);
  const speed = useStore((s) => s.speed);
  const setRunning = useStore((s) => s.setRunning);
  const setSpeed = useStore((s) => s.setSpeed);
  const resetSim = useStore((s) => s.resetSim);
  const experiments = useStore((s) => s.experiments);
  const currentId = useStore((s) => s.state?.experimentId);
  const ready = useStore((s) => s.ready);
  const compareMode = useShell((s) => s.compareMode);
  const setCompareMode = useShell((s) => s.setCompareMode);

  const [forking, setForking] = useState(false);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [picks, setPicks] = useState<{ a?: string; b?: string }>({});
  const [cmp, setCmp] = useState<{ res: Comparison | null; err: string | null; loading: boolean }>({ res: null, err: null, loading: false });
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (forking) inputRef.current?.focus();
  }, [forking]);

  useEffect(() => {
    if (!compareMode) {
      setPicks({});
      setCmp({ res: null, err: null, loading: false });
    }
  }, [compareMode]);

  const doFork = async () => {
    const l = label.trim() || `Fork ${experiments.length + 1}`;
    setBusy(true);
    try {
      await useStore.getState().fork(l);
      toast(`Forked experiment "${l}"`, "ok");
      setForking(false);
      setLabel("");
    } catch (e) {
      toast(`Fork failed: ${(e as Error).message}`, "bad");
    } finally {
      setBusy(false);
    }
  };

  const runCompare = async (a: string, b: string) => {
    setCmp({ res: null, err: null, loading: true });
    try {
      const res = await useStore.getState().backend!.compare(a, b);
      setCmp({ res, err: null, loading: false });
    } catch (e) {
      setCmp({ res: null, err: (e as Error).message, loading: false });
    }
  };

  const onPick = async (id: string) => {
    if (!compareMode) {
      if (id === currentId) return;
      try {
        await useStore.getState().checkout(id);
        toast(`Checked out "${experiments.find((n) => n.id === id)?.label ?? id}"`, "info");
      } catch (e) {
        toast(`Checkout failed: ${(e as Error).message}`, "bad");
      }
      return;
    }
    if (!picks.a || (picks.a && picks.b)) {
      setPicks({ a: id });
      setCmp({ res: null, err: null, loading: false });
    } else if (id !== picks.a) {
      setPicks({ a: picks.a, b: id });
      void runCompare(picks.a, id);
    }
  };

  const nCompare = experiments.length;
  const hint = compareMode ? (!picks.a ? "Pick experiment A" : !picks.b ? "Pick experiment B" : "Comparison ready") : null;

  return (
    <div className="os-tl-wrap">
    <section className="os-card os-timeline" aria-label="Experiment timeline">
      <div className="os-tl-row">
        <div className="os-tl-ctl">
          <button
            type="button"
            className="os-btn os-btn-play"
            data-on={running || undefined}
            onClick={() => setRunning(!running)}
            disabled={!ready}
            aria-label={running ? "Pause simulation" : "Run simulation"}
            title={running ? "Pause (Space)" : "Run (Space)"}
          >
            <Icon name={running ? "pause" : "play"} size={14} />
          </button>
          <button type="button" className="os-iconbtn os-iconbtn-lg" onClick={() => void resetSim()} disabled={!ready} aria-label="Reset simulation" title="Reset simulation to t = 0 for this experiment">
            <Icon name="reset" />
          </button>
          <Segmented
            label="Simulation speed in simulated minutes per second"
            size="sm"
            value={speed}
            onChange={setSpeed}
            options={SPEEDS.map((v) => ({ value: v, label: `${v}×`, title: `${v} simulated minutes per real second` }))}
          />
          <span className="os-unit os-speed-unit">sim-min/s</span>
        </div>
        <TimeRuler />
        <div className="os-tl-actions">
          {forking ? (
            <form
              className="os-forkform"
              onSubmit={(e) => {
                e.preventDefault();
                void doFork();
              }}
            >
              <input
                ref={inputRef}
                className="os-input"
                value={label}
                maxLength={48}
                placeholder={`Fork ${experiments.length + 1}`}
                aria-label="Experiment label"
                onChange={(e) => setLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setForking(false);
                  }
                }}
              />
              <button type="submit" className="os-btn os-btn-primary" disabled={busy}>
                Fork
              </button>
              <button type="button" className="os-iconbtn" onClick={() => setForking(false)} aria-label="Cancel fork">
                <Icon name="close" size={13} />
              </button>
            </form>
          ) : (
            <>
              <button type="button" className="os-btn" onClick={() => setForking(true)} disabled={!ready} title="Branch the current state into a new experiment">
                <Icon name="fork" size={14} />
                <span className="os-btn-label">Fork</span>
              </button>
              <button
                type="button"
                className="os-btn"
                data-on={compareMode || undefined}
                aria-pressed={compareMode}
                onClick={() => setCompareMode(!compareMode)}
                disabled={nCompare < 2}
                title={nCompare < 2 ? "Fork an experiment first" : "Pick two experiments to compare"}
              >
                <Icon name="compare" size={14} />
                <span className="os-btn-label">Compare</span>
              </button>
            </>
          )}
        </div>
      </div>

      <div className="os-tl-treewrap">
        <div className="os-tl-side">
          <span className="os-label">Experiments</span>
          <span className="os-legend">
            <i data-tone="info" /> human
            <i data-tone="agent" /> agent
          </span>
        </div>
        {hint && <span className="os-tl-hint" role="status">{hint}</span>}
        <ExperimentTree nodes={experiments} currentId={currentId} picks={picks} compare={compareMode} onPick={(id) => void onPick(id)} />
      </div>

    </section>
      {compareMode && picks.a && picks.b && (
        <ComparePopover a={picks.a} b={picks.b} nodes={experiments} res={cmp.res} err={cmp.err} loading={cmp.loading} onClose={() => setCompareMode(false)} />
      )}
    </div>
  );
}
