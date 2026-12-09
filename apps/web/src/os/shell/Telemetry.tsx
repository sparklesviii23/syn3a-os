import { memo, useMemo, type ReactNode } from "react";
import { useStore } from "../../store";
import { DASH, doublingFromMu, fmt, fmtDoubling, fmtDur, fmtPct, phaseMeta, type Tone } from "./format";
import { resolveGene } from "./genes";
import { Icon } from "./icons";
import { useShell } from "./shellStore";
import { Chip, Spark } from "./ui";

const MU_DOMAIN_PAD = 1.2;
const UNIT_DOMAIN: [number, number] = [0, 1.05];
const MODULES = ["translation", "transcription", "replication", "division", "proteostasis"];

function PhaseBadge() {
  const phase = useStore((s) => s.state?.sample.phase);
  const m = phaseMeta(phase);
  return (
    <span className="os-phase" data-tone={m.tone} title={m.note} aria-label={`Cell phase: ${m.label}`}>
      <span className="os-phase-dot" />
      {phase ? m.label : "Loading"}
    </span>
  );
}

function Row({ label, value, unit, sub, spark, title }: { label: ReactNode; value: ReactNode; unit?: string; sub?: ReactNode; spark?: ReactNode; title?: string }) {
  return (
    <div className="os-row" title={title}>
      <span className="os-label">{label}</span>
      <span className="os-readout">
        <span className="os-val">{value}</span>
        {unit && <span className="os-unit">{unit}</span>}
        {sub != null && <span className="os-sub">{sub}</span>}
      </span>
      <span className="os-row-spark">{spark}</span>
    </div>
  );
}

/** Collapsible HUD card; open state persists with the panel layout. */
function HudCard({ id, title, defaultOpen = true, aside, className, children }: { id: string; title: string; defaultOpen?: boolean; aside?: ReactNode; className: string; children: ReactNode }) {
  const open = useShell((s) => s.panels[id]?.open) ?? defaultOpen;
  const setPanel = useShell((s) => s.setPanel);
  return (
    <section className={`os-card os-hud ${className}`} data-open={open} aria-label={title}>
      <header className="os-card-head">
        <button type="button" className="os-card-toggle" aria-expanded={open} onClick={() => setPanel(id, { open: !open })}>
          <Icon name="chevron" size={12} className="os-chev" />
          <span className="os-card-title">{title}</span>
        </button>
        <span className="os-grow" />
        {aside}
      </header>
      {open && children}
    </section>
  );
}

function Tile({ label, value, unit, sub, spark, title, lead }: { label: ReactNode; value: ReactNode; unit?: string; sub?: ReactNode; spark?: ReactNode; title?: string; lead?: boolean }) {
  return (
    <div className="os-tile" data-lead={lead || undefined} title={title}>
      <span className="os-label">{label}</span>
      <span className="os-tile-val">
        <b>{value}</b>
        {unit && <span className="os-unit">{unit}</span>}
      </span>
      <span className="os-sub os-tile-sub">{sub ?? "\u00a0"}</span>
      {spark && <span className="os-tile-spark">{spark}</span>}
    </div>
  );
}

const SPARK_W = 104;
const SPARK_H = 16;

const HudLive = memo(function HudLive() {
  const sample = useStore((s) => s.state?.sample);
  const history = useStore((s) => s.history);
  const wt = useStore((s) => s.info?.wtGrowthPerH ?? 0.342);

  const series = useMemo(
    () => ({
      mu: history.map((h) => h.mu),
      atp: history.map((h) => h.atpAdp),
      integ: history.map((h) => h.integrity),
    }),
    [history],
  );
  const muDomain = useMemo<[number, number]>(() => [0, Math.max(wt * MU_DOMAIN_PAD, ...series.mu)], [wt, series.mu]);

  const td = sample ? doublingFromMu(sample.mu) : null;
  const arrested = sample && (sample.phase === "arrested" || sample.phase === "lysed");
  const m = phaseMeta(sample?.phase);
  const t = sample?.t ?? 0;

  return (
    <HudCard id="hud.live" title="Live cell" className="os-hud-live" aside={<PhaseBadge />}>
      <div className="os-tiles" data-tone={m.tone}>
        <Tile
          lead
          label={<>Growth <i className="os-nocase">μ</i></>}
          value={fmt(sample?.mu, 3)}
          unit="/h"
          sub={sample ? `${fmt(sample.muRatio, 2)}× WT` : DASH}
          spark={<Spark values={series.mu} domain={muDomain} baseline={wt} tone={m.tone} w={SPARK_W} h={SPARK_H} />}
          title="Instantaneous growth rate from the coupled kinetic + FBA simulation, relative to wild type"
        />
        <Tile
          label="Doubling"
          value={arrested ? DASH : fmtDoubling(td)}
          sub={td && !arrested ? `${(td * 60).toFixed(0)} min` : ""}
          title="ln 2 / μ. Em dash when the cell is not growing."
        />
        <Tile
          label="ATP / ADP"
          value={fmt(sample?.atpAdp, 2)}
          sub={sample ? `ATP ${fmt(sample.atp, 2)} mM` : ""}
          spark={<Spark values={series.atp} tone="info" w={SPARK_W} h={SPARK_H} />}
          title="Adenylate energy ratio"
        />
        <Tile label="ATP supply" value={fmtPct(sample?.atpSupplyRatio, 0)} sub="of WT" title="ATP production relative to wild type" />
        <Tile
          label="Membrane"
          value={fmt(sample?.integrity, 3)}
          sub="integrity"
          spark={<Spark values={series.integ} domain={UNIT_DOMAIN} tone={sample && sample.integrity < 0.6 ? "bad" : "ok"} w={SPARK_W} h={SPARK_H} />}
          title="Membrane integrity (lysis below 0.3)"
        />
        <Tile label="Volume" value={fmt(sample?.volume, 2)} unit="V0" sub={sample ? `r ${sample.radiusNm.toFixed(0)} nm` : ""} title="Cell volume relative to birth volume; radius in nm" />
        <Tile label="Generation" value={sample ? String(sample.generation) : DASH} sub="divisions" title="Completed divisions along this experiment lineage" />
        <Tile label="Sim time" value={fmtDur(t)} sub={`${t.toFixed(0)} min`} title="Simulated time since the experiment started" />
      </div>
    </HudCard>
  );
});

function Delta({ cur, target }: { cur: number | undefined; target: number }) {
  if (cur == null) return null;
  const d = target - cur;
  const same = Math.abs(d) < 0.004;
  return (
    <span className="os-delta" data-tone={same ? "mute" : d > 0 ? "ok" : "warn"} title="Steady-state target minus current">
      {same ? "at target" : d > 0 ? `+${d.toFixed(3)}` : d.toFixed(3)}
    </span>
  );
}

function ModuleBars({ modules, blocked }: { modules: Record<string, number> | undefined; blocked: string[] }) {
  return (
    <div className="os-modules" aria-label="Machinery module capacity">
      {MODULES.map((m) => {
        const v = modules?.[m];
        const isBlocked = blocked.includes(m);
        const tone: Tone = v == null ? "mute" : isBlocked || v < 0.2 ? "bad" : v < 0.8 ? "warn" : "ok";
        return (
          <div key={m} className="os-mod" data-tone={tone} title={`${m}: capacity ${v == null ? DASH : (v * 100).toFixed(0) + "%"}${isBlocked ? " (blocked by knockout)" : ""}`}>
            <span className="os-mod-name">{m}</span>
            <span className="os-mod-val">{v == null ? DASH : `${(v * 100).toFixed(0)}%`}</span>
            <span className="os-mod-bar">
              <i style={{ width: `${Math.max(0, Math.min(1, v ?? 0)) * 100}%` }} />
            </span>
          </div>
        );
      })}
    </div>
  );
}

function PerturbationChips() {
  const knockouts = useStore((s) => s.state?.perturbation.knockouts.join("|") ?? "");
  const media = useStore((s) => JSON.stringify(s.state?.perturbation.media ?? {}));
  const stim = useStore((s) => JSON.stringify(s.state?.perturbation.stimulate ?? {}));
  const data = useStore((s) => s.data);
  const knock = useStore((s) => s.knockout);
  const setMedia = useStore((s) => s.setMedia);
  const stimulate = useStore((s) => s.stimulate);
  const select = useStore((s) => s.select);
  const clear = useStore((s) => s.clearPerturbation);

  const ko = knockouts ? knockouts.split("|") : [];
  const mediaE = Object.entries(JSON.parse(media) as Record<string, number>);
  const stimE = Object.entries(JSON.parse(stim) as Record<string, number>);
  const total = ko.length + mediaE.length + stimE.length;

  if (!total) return <div className="os-dim os-mono os-small">Wild type · no perturbations</div>;
  return (
    <div className="os-pert">
      <div className="os-chips">
        {ko.map((id) => {
          const g = resolveGene(data, id);
          return (
            <span key={id} className="os-chip os-chip-x" data-tone="bad">
              <button type="button" className="os-chip-main" onClick={() => g && select({ kind: "gene", id: g.rec.mm })} title={`Select ${id}`}>
                KO {g?.label ?? id}
              </button>
              <button type="button" className="os-chip-del" onClick={() => void knock([id], false)} aria-label={`Restore ${g?.label ?? id}`} title="Restore gene">
                <Icon name="close" size={10} />
              </button>
            </span>
          );
        })}
        {mediaE.map(([c, v]) => (
          <span key={c} className="os-chip os-chip-x" data-tone="warn">
            <span className="os-chip-main">{c} ≤{v}</span>
            <button type="button" className="os-chip-del" onClick={() => void setMedia(c, null)} aria-label={`Reset media ${c}`} title="Reset to default">
              <Icon name="close" size={10} />
            </button>
          </span>
        ))}
        {stimE.map(([k, v]) => (
          <span key={k} className="os-chip os-chip-x" data-tone="agent">
            <span className="os-chip-main">{k} ×{v}</span>
            <button type="button" className="os-chip-del" onClick={() => void stimulate(k, null)} aria-label={`Clear stimulation ${k}`} title="Clear stimulation">
              <Icon name="close" size={10} />
            </button>
          </span>
        ))}
      </div>
      <button type="button" className="os-btn os-btn-ghost os-btn-xs" onClick={() => void clear()}>
        Clear all
      </button>
    </div>
  );
}

const HudSteady = memo(function HudSteady() {
  const steady = useStore((s) => s.state?.steady);
  const modules = useStore((s) => s.state?.modules);
  const mu = useStore((s) => s.state?.sample.mu);
  const wt = useStore((s) => s.info?.wtGrowthPerH ?? 0.342);
  const perturbations = useStore((s) => {
    const p = s.state?.perturbation;
    return p ? p.knockouts.length + Object.keys(p.media).length + Object.keys(p.stimulate).length : 0;
  });
  const more = useShell((s) => s.panels["hud.steady.more"]?.open) ?? false;
  const setPanel = useShell((s) => s.setPanel);

  const tone: Tone = !steady ? "mute" : !steady.viable ? "bad" : steady.growthRatio < 0.85 ? "warn" : "ok";
  const frac = steady && mu != null ? Math.min(1, Math.max(0, mu / Math.max(steady.growth, wt * 0.05, 1e-6))) : 0;

  return (
    <HudCard
      id="hud.steady"
      title="Steady state"
      className="os-hud-steady"
      aside={
        <Chip tone={steady ? (steady.viable ? "ok" : "bad") : "mute"} title="FBA lethality threshold: growth below 1% of WT">
          {steady ? (steady.viable ? "viable" : "non-viable") : DASH}
        </Chip>
      }
    >
      <div className="os-hud-rows" data-tone={tone}>
        <Row
          label={<>FBA <i className="os-nocase">μ</i></>}
          value={fmt(steady?.growth, 3)}
          unit="/h"
          sub={steady ? `${fmt(steady.growthRatio, 2)}× WT` : DASH}
          title="Growth rate the exact FBA solution converges to for the current perturbation"
        />
        <div className="os-track" aria-hidden="true" title="Current μ as a fraction of the steady-state target">
          <i style={{ width: `${frac * 100}%` }} />
        </div>
        <Row label={<>Current <i className="os-nocase">μ</i></>} value={fmt(mu, 3)} sub={<Delta cur={mu} target={steady?.growth ?? 0} />} title="Dynamic μ now, and its distance to the FBA target" />
        <Row label="Doubling" value={fmtDoubling(steady?.doublingTimeH)} title="ln 2 / FBA growth rate" />
        <Row label="ATP supply" value={fmtPct(steady?.atpSupplyRatio, 0)} sub="of WT" title="Steady-state ATP production relative to wild type" />
      </div>
      {steady && (steady.blockedModules.length > 0 || steady.unmodeled.length > 0) && (
        <div className="os-hud-sec">
          <div className="os-chips">
            {steady.blockedModules.map((m) => (
              <Chip key={m} tone="bad" title="Module blocked by a knocked-out gene (modelling assumption, not a measured phenotype)">
                {m} blocked
              </Chip>
            ))}
            {steady.unmodeled.length > 0 && (
              <Chip tone="mute" title="Knocked-out genes that are neither in iMB155 nor linked to a machinery module">
                {steady.unmodeled.length} unmodeled
              </Chip>
            )}
          </div>
        </div>
      )}
      <button type="button" className="os-more" aria-expanded={more} onClick={() => setPanel("hud.steady.more", { open: !more })}>
        <Icon name="chevron" size={10} className="os-more-chev" />
        <span>Details</span>
        {perturbations > 0 && <Chip tone="warn">{perturbations}</Chip>}
        {steady && steady.status !== "optimal" && <Chip tone="bad">{steady.status}</Chip>}
      </button>
      {more && (
        <>
          <div className="os-hud-sec">
            <div className="os-label">Machinery capacity</div>
            <ModuleBars modules={modules} blocked={steady?.blockedModules ?? []} />
            {steady && steady.disabledReactions.length > 0 && <div className="os-dim os-small">{steady.disabledReactions.length} reactions disabled by GPR logic</div>}
          </div>
          <div className="os-hud-sec">
            <div className="os-label">Perturbation</div>
            <PerturbationChips />
          </div>
        </>
      )}
    </HudCard>
  );
});

/** The viz owns zoom + slicer controls; the shell only owns the telemetry overlay toggle. */
function HudToggle() {
  const hud = useShell((s) => s.hud);
  const setHud = useShell((s) => s.setHud);
  return (
    <div className="os-viewctl">
      <button
        type="button"
        className="os-iconbtn os-iconbtn-lg"
        data-on={hud || undefined}
        aria-pressed={hud}
        onClick={() => setHud(!hud)}
        title="Telemetry overlay"
        aria-label="Toggle telemetry overlay"
      >
        <Icon name="hud" />
      </button>
    </div>
  );
}

export default function Telemetry() {
  const hud = useShell((s) => s.hud);
  return (
    <>
      {hud && (
        <div className="os-hud-layer">
          <HudLive />
          <HudSteady />
        </div>
      )}
      <HudToggle />
    </>
  );
}
