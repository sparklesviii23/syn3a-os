import { memo, useMemo, useRef, useState } from "react";
import type { GeneRecord, MediaRecord, PathwayRecord } from "@syn3a/engine";
import { emptyPerturbation } from "@syn3a/engine";
import { useStore } from "../../store";
import type { Data } from "../../data";
import {
  Bar,
  Chip,
  Dot,
  IconReset,
  InfoButton,
  Loading,
  SearchBox,
  Section,
  Tag,
  fnum,
  fpct,
  fx,
  serial,
  useDraft,
  type Tone,
} from "./ui";
import {
  MODULE_ASSUMPTION,
  UNMODELED_NOTE,
  buildIndex,
  geneName,
  phenoTone,
  phenotype,
  searchIndex,
  selectGene,
  useKnockedOut,
} from "./geneUtil";
import { PhenoTags, geneTitle } from "./GeneBits";
import { StimRange, StimResetButton, fmtMult, useStimControl } from "./StimSlider";

type ErrFn = (m: string | null) => void;

/* ================================================================== panel */

export default function PerturbPanel() {
  const ready = useStore((s) => s.ready);
  const data = useStore((s) => s.data);
  const [err, setErr] = useState<string | null>(null);
  if (!ready || !data) return <Loading />;
  return (
    <div className="pn" aria-label="Perturbation workbench">
      <Header onError={setErr} />
      {err && (
        <div className="pn-err" role="alert">
          {err}
        </div>
      )}
      <SteadyStrip />
      <KnockoutSection data={data} onError={setErr} />
      <MediaSection data={data} onError={setErr} />
      <StimSection data={data} onError={setErr} />
    </div>
  );
}

/* ================================================================== header */

function Header({ onError }: { onError: ErrFn }) {
  const counts = useStore((s) => {
    const p = s.state?.perturbation;
    return p ? `${p.knockouts.length}/${Object.keys(p.media).length}/${Object.keys(p.stimulate).length}` : "0/0/0";
  });
  const [ko, media, stim] = counts.split("/").map(Number);
  const any = ko + media + stim > 0;
  return (
    <div className="pn-row" style={{ flex: "0 0 auto" }}>
      <span className="pn-label">Perturbation</span>
      <span className="pn-mono pn-dim pn-grow" aria-live="polite">
        {any ? `${ko} KO / ${media} media / ${stim} stim` : "none (wild type)"}
      </span>
      <button type="button" className="pn-btn danger" disabled={!any} onClick={() => void serial(() => useStore.getState().clearPerturbation(), onError)}>
        Clear all
      </button>
    </div>
  );
}

/* ================================================================== predicted steady state */

function statusOf(st: {
  status: string;
  viable: boolean;
  growthRatio: number;
  blockedModules: string[];
}): { label: string; tone: Tone; detail: string } {
  if (st.status === "infeasible")
    return { label: "Not viable", tone: "danger", detail: "No steady-state flux distribution satisfies the constraints (for example an essential nutrient cannot be taken up). Treated as non-viable." };
  if (st.status !== "optimal") return { label: "Solver error", tone: "danger", detail: "The LP solver did not return an optimal solution." };
  if (st.blockedModules.length) return { label: "Not viable", tone: "danger", detail: "A growth-critical machinery module is knocked out (modelling assumption), so growth is forced to 0." };
  if (!st.viable) return { label: "Not viable", tone: "danger", detail: "Predicted growth is below 1% of wild type." };
  if (st.growthRatio < 0.95) return { label: "Impaired", tone: "amber", detail: "Viable, but predicted growth is below 95% of wild type." };
  if (st.growthRatio > 1.05) return { label: "Above WT", tone: "emerald", detail: "Predicted growth exceeds wild type." };
  return { label: "WT-like", tone: "emerald", detail: "Predicted growth within 5% of wild type." };
}

function SteadyStrip() {
  const st = useStore((s) => s.state?.steady);
  const wt = useStore((s) => s.info?.wtGrowthPerH);
  // true when stimulation is the only perturbation, so it must be what made the LP infeasible
  const stimOnly = useStore((s) => {
    const p = s.state?.perturbation;
    return !!p && Object.keys(p.stimulate).length > 0 && p.knockouts.length === 0 && Object.keys(p.media).length === 0;
  });
  const [open, setOpen] = useState(false);
  if (!st) return null;
  const s = statusOf(st);
  return (
    <div className={`pn-steady${s.tone === "danger" ? " t-danger" : s.tone === "amber" ? " t-amber" : ""}`} aria-label="Predicted steady state">
      <div className="pn-row">
        <span className="pn-label">Predicted steady state</span>
        <InfoButton open={open} onClick={() => setOpen(!open)} label="About this readout" />
        <span className="pn-grow" />
        {st.status === "infeasible" && (
          <Tag tone="danger" title="The LP has no feasible steady-state flux distribution under these constraints.">
            LP infeasible
          </Tag>
        )}
        <Tag tone={s.tone} title={s.detail}>
          {s.label}
        </Tag>
      </div>
      {open && (
        <div className="pn-note" role="note">
          FBA optimum of iMB155 for the current perturbation (what the cell converges to), not the instantaneous dynamic state. Viable means growth {"≥"} 1% of wild type.
          {" "}
          {s.detail}
        </div>
      )}
      <div className="pn-row">
        <span className="pn-big" style={{ color: `var(--${s.tone === "dim" ? "text-dim" : s.tone})` }}>
          {fpct(st.growthRatio, 1)}
        </span>
        <Bar value={st.growthRatio} max={1.25} refValue={1} tone={s.tone} large label="Predicted growth relative to wild type" />
      </div>
      <div className="pn-kpis">
        <div className="pn-kpi">
          <span className="pn-label">growth</span>
          <span className="v">{fx(st.growth, 3)}/h</span>
        </div>
        <div className="pn-kpi">
          <span className="pn-label">doubling</span>
          <span className="v">{st.doublingTimeH ? `${fx(st.doublingTimeH, 2)} h` : "--"}</span>
        </div>
        <div className="pn-kpi">
          <span className="pn-label">ATP supply</span>
          <span className="v">{fpct(st.atpSupplyRatio, 0)}</span>
        </div>
        <div className="pn-kpi">
          <span className="pn-label">WT growth</span>
          <span className="v pn-dim">{wt ? `${fx(wt, 3)}/h` : "--"}</span>
        </div>
        <div className="pn-kpi">
          <span className="pn-label">rxns off</span>
          <span className="v">{st.disabledReactions.length}</span>
        </div>
        <div className="pn-kpi">
          <span className="pn-label">modules</span>
          <span className={`v ${st.blockedModules.length ? "pn-danger" : "pn-dim"}`}>{st.blockedModules.length ? `${st.blockedModules.length} blocked` : "intact"}</span>
        </div>
      </div>
      {st.blockedModules.length > 0 && (
        <div className="pn-row" style={{ flexWrap: "wrap" }} title={MODULE_ASSUMPTION}>
          <span className="pn-label">blocked (by assumption)</span>
          {st.blockedModules.map((m) => (
            <Tag key={m} tone="danger">
              {m}
            </Tag>
          ))}
        </div>
      )}
      {st.status === "infeasible" && stimOnly && (
        <div className="pn-warn" role="status">
          <b>Stimulation can make the LP infeasible.</b> A pathway that already runs at its nutrient limit cannot be forced above 1x, and strong down-regulation can starve the biomass reaction. Lower the multiplier or raise uptake in Media.
        </div>
      )}
      {st.unmodeled.length > 0 && <UnmodeledWarning loci={st.unmodeled} />}
      <DynamicNow />
    </div>
  );
}

function UnmodeledWarning({ loci }: { loci: string[] }) {
  return (
    <div className="pn-warn" role="status">
      <b>{loci.length} knocked-out gene{loci.length > 1 ? "s have" : " has"} no modeled phenotype</b> ({loci.slice(0, 4).join(", ")}
      {loci.length > 4 ? `, +${loci.length - 4} more` : ""}). {loci.length > 1 ? "They are" : "It is"} not in iMB155 and not assigned to a machinery module, so {loci.length > 1 ? "their" : "its"} knockout changes
      nothing here. That is a limit of the model, not evidence that {loci.length > 1 ? "they are" : "it is"} dispensable in the real cell.
    </div>
  );
}

/** instantaneous dynamic state; separate component so the 4 Hz sim tick only re-renders this line */
function DynamicNow() {
  const sm = useStore((s) => s.state?.sample);
  if (!sm) return null;
  return (
    <>
      <div className="pn-row pn-mono" style={{ fontSize: 10, color: "var(--text-dim)" }} title="Dynamic whole-cell simulation: lags the steady-state target (enzymes persist until diluted/degraded).">
        <span className="pn-label">now</span>
        <span style={{ minWidth: "9ch" }}>{fx(sm.mu, 3)}/h</span>
        <span style={{ minWidth: "5ch" }}>{fpct(sm.muRatio, 0)}</span>
        <span className="pn-ell">{sm.phase}</span>
      </div>
      {sm.phase === "lysed" && (
        <div className="pn-warn pn-row" role="status">
          <span className="pn-grow">The simulated cell has lysed. Removing the perturbation does not revive it.</span>
          <button type="button" className="pn-btn sm warn" onClick={() => void serial(() => useStore.getState().resetSim())}>
            Reset simulation
          </button>
        </div>
      )}
    </>
  );
}

/* ================================================================== knockouts */

function KnockoutSection({ data, onError }: { data: Data; onError: ErrFn }) {
  const [q, setQ] = useState("");
  const [note, setNote] = useState(false);
  const kos = useKnockedOut();
  const idx = useMemo(() => buildIndex(data.genes), [data.genes]);
  const all = useMemo(() => (q.trim() ? searchIndex(idx, q) : []), [idx, q]);
  const shown = all.slice(0, 50);
  const listRef = useRef<HTMLDivElement>(null);

  const toggle = (g: GeneRecord) => {
    void serial(() => useStore.getState().knockout([g.mm], !kos.has(g.mm)), onError);
  };
  const koGenes = [...kos].map((mm) => ({ mm, g: data.geneByMM.get(mm) }));

  return (
    <Section
      title="Gene knockouts"
      right={<span className="pn-mono pn-dim">{kos.size ? `${kos.size} active` : ""}</span>}
    >
      <div className="pn-row">
        <div className="pn-grow">
          <SearchBox
            value={q}
            onChange={setQ}
            label="Search genes to knock out"
            placeholder="symbol, locus tag, MMSYN1 id, product"
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                listRef.current?.querySelector<HTMLElement>("button.pn-item")?.focus();
              }
            }}
          />
        </div>
        <InfoButton open={note} onClick={() => setNote(!note)} label="How knockout phenotypes are modeled" />
      </div>
      {note && (
        <div className="pn-note" role="note">
          <b>iMB155 genes (155):</b> knockout is applied through the GPR rules; the tag shows the single-KO FBA growth ratio (lethal {"<"} 0.01, impaired {"<"} 0.95).{" "}
          <b>Other genes:</b> {MODULE_ASSUMPTION} <b>Unmodeled:</b> {UNMODELED_NOTE}
        </div>
      )}

      {koGenes.length > 0 && (
        <div className="pn-wrap" role="list" aria-label="Active knockouts">
          {koGenes.map(({ mm, g }) => (
            <span role="listitem" key={mm} style={{ display: "contents" }}>
              <Chip
                tone="danger"
                title={g ? geneTitle(g) : mm}
                onClick={() => selectGene(mm)}
                onRemove={() => void serial(() => useStore.getState().knockout([mm], false), onError)}
                removeLabel={`Remove knockout of ${g ? geneName(g) : mm}`}
              >
                <Dot tone={g ? phenoTone(phenotype(g)) : "dim"} />
                {g ? geneName(g) : mm}
              </Chip>
            </span>
          ))}
        </div>
      )}

      {q.trim() === "" ? (
        <div className="pn-dim" style={{ fontSize: 10.5 }}>
          Search {data.genes.length} genes; click a result to knock it out (click again to restore).
        </div>
      ) : (
        <>
          <div className="pn-mono pn-dim" style={{ fontSize: 10 }} aria-live="polite">
            {all.length} match{all.length === 1 ? "" : "es"}
            {all.length > shown.length ? ` (showing ${shown.length})` : ""}
          </div>
          {shown.length > 0 && (
            <div
              className="pn-list"
              ref={listRef}
              role="list"
              style={{ maxHeight: 232 }}
              onKeyDown={(e) => {
                const el = document.activeElement as HTMLElement | null;
                const row = el?.closest(".pn-irow");
                if (!row) return;
                const next = e.key === "ArrowDown" ? row.nextElementSibling : e.key === "ArrowUp" ? row.previousElementSibling : null;
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  (next?.querySelector("button.pn-item") as HTMLElement | null)?.focus();
                }
              }}
            >
              {shown.map(({ g }) => (
                <KoResult key={g.mm} g={g} ko={kos.has(g.mm)} onToggle={toggle} />
              ))}
            </div>
          )}
        </>
      )}
    </Section>
  );
}

const KoResult = memo(function KoResult({ g, ko, onToggle }: { g: GeneRecord; ko: boolean; onToggle: (g: GeneRecord) => void }) {
  return (
    <div className={`pn-irow${ko ? " ko" : ""}`} role="listitem">
      <button
        type="button"
        className="pn-item"
        aria-pressed={ko}
        title={`${ko ? "Restore" : "Knock out"} ${geneName(g)}\n${geneTitle(g)}`}
        onClick={() => onToggle(g)}
      >
        <span className="l1">
          <span className="nm pn-ell">{geneName(g)}</span>
          {g.symbol && <span className="id pn-ell">{g.mm}</span>}
          <span className="pn-grow" />
          {ko && <Tag tone="danger">KO</Tag>}
          <PhenoTags g={g} bar />
        </span>
        <span className="l2">
          <span className="pn-ell">{g.product}</span>
          <span className="pn-grow" />
          <span className="pn-ell" style={{ maxWidth: "45%" }}>
            {g.category} | {g.type}
          </span>
        </span>
      </button>
      <button type="button" className="pn-ibtn" aria-label={`Inspect ${geneName(g)} in the gene panel`} title="Inspect gene" onClick={() => selectGene(g.mm)}>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
          <circle cx="5" cy="5" r="3" />
          <path d="M7.3 7.3L10.5 10.5" />
        </svg>
      </button>
    </div>
  );
});

/* ================================================================== media */

type GroupId = "key" | "aa" | "carbon" | "nucleo" | "peptide" | "lipid" | "cofactor" | "ion" | "other";

const GROUPS: { id: GroupId; label: string }[] = [
  { id: "key", label: "Key substrates" },
  { id: "aa", label: "Amino acids" },
  { id: "carbon", label: "Other carbon / organic" },
  { id: "nucleo", label: "Nucleobases, nucleosides" },
  { id: "peptide", label: "Tetrapeptides" },
  { id: "lipid", label: "Lipids" },
  { id: "cofactor", label: "Cofactors, vitamins" },
  { id: "ion", label: "Ions, inorganic" },
  { id: "other", label: "Other" },
];

const KEY = new Set(["glc__D", "glyc", "o2"]);
const AA = new Set("ala__L arg__L asn__L asp__L cys__L gln__L glu__L gly his__L ile__L leu__L lys__L met__L phe__L pro__L ser__L thr__L trp__L tyr__L val__L".split(" "));
const CARBON = new Set("lac__L pyr ac gam man acmana acald for co2".split(" "));
const NUCLEO = new Set("ade gua ura cytd dcyt uri duri thymd adn dad_2 gsn dgsn".split(" "));
const LIPID = new Set("fatty_acid cholesterol triacylglycerol".split(" "));
const COFACTOR = new Set("riboflavin nac coa pyridoxal_phosphate thiamin_diphosphate 5_formyltetrahydrofolate lipoyllysine spermine L_homocysteine".split(" "));
const ION = new Set("na1 k mg2 ca2 cl pi h h2o nh3".split(" "));

function groupOf(c: string): GroupId {
  if (KEY.has(c)) return "key";
  if (AA.has(c)) return "aa";
  if (c.startsWith("Tetra_")) return "peptide";
  if (CARBON.has(c)) return "carbon";
  if (NUCLEO.has(c)) return "nucleo";
  if (LIPID.has(c)) return "lipid";
  if (COFACTOR.has(c)) return "cofactor";
  if (ION.has(c)) return "ion";
  return "other";
}

/** default max uptake of an exchange: -lb (0 when the compound is secretion-only) */
const defaultUptake = (m: MediaRecord) => Math.max(0, -m.lb);
const UNBOUNDED = 999;
const sliderMax = (def: number) => (def <= 0 ? 10 : def >= UNBOUNDED ? 20 : Math.max(def * 3, 1));
const fmtU = (v: number) => (v >= UNBOUNDED ? String(Math.round(v)) : String(Number(v.toFixed(3))));
const defLabel = (def: number) => (def <= 0 ? "none (no uptake)" : def >= UNBOUNDED ? "unbounded" : fmtU(def));

interface Preset {
  id: string;
  label: string;
  media: Record<string, number>;
  title: string;
}
const PRESETS: Preset[] = [
  { id: "default", label: "default", media: {}, title: "Remove every media override (iMB155 default medium)." },
  { id: "glc-limited", label: "glucose-limited", media: { glc__D: 3 }, title: "Glucose uptake capped at 3 mmol/gDW/h (default 7.4). Predicted growth scales with glucose supply." },
  { id: "no-o2", label: "no oxygen", media: { o2: 0 }, title: "Oxygen uptake set to 0." },
  { id: "rich", label: "rich", media: { glc__D: 20, glyc: 2, lac__L: 5, pyr: 5, gam: 5, man: 5, acmana: 5 }, title: "Glucose 20 and glycerol 2, plus uptake opened for lactate, pyruvate, glucosamine, mannose and ManNAc (5 each). Amino acids, nucleosides and vitamins are already unbounded in the default medium. The FBA optimum can then exceed wild type; the dynamic model caps growth by translation capacity." },
];

function MediaSection({ data, onError }: { data: Data; onError: ErrFn }) {
  const [q, setQ] = useState("");
  const [onlyMod, setOnlyMod] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({ key: true });
  const [note, setNote] = useState(false);
  const mediaKey = useStore((s) => (s.state ? JSON.stringify(s.state.perturbation.media) : "{}"));
  const media = useMemo(() => JSON.parse(mediaKey) as Record<string, number>, [mediaKey]);

  const rows = useMemo(
    () => data.media.map((rec) => ({ rec, def: defaultUptake(rec), grp: groupOf(rec.compound) })),
    [data.media],
  );
  const query = q.trim().toLowerCase();
  const modified = (c: string, def: number) => media[c] !== undefined && Math.abs(media[c] - def) > 1e-9;
  const nMod = rows.filter((r) => modified(r.rec.compound, r.def)).length;

  const applyPreset = (p: Preset) =>
    void serial(async () => {
      const st = useStore.getState();
      const cur = st.state?.perturbation ?? emptyPerturbation();
      await st.setPerturbation({ ...cur, media: { ...p.media } });
    }, onError);

  return (
    <Section title="Media" right={<span className="pn-mono pn-dim">{nMod ? `${nMod} changed` : ""}</span>}>
      <div className="pn-row" style={{ flexWrap: "wrap" }}>
        <span className="pn-label">presets</span>
        {PRESETS.map((p) => (
          <button key={p.id} type="button" className="pn-btn sm" title={p.title} onClick={() => applyPreset(p)}>
            {p.label}
          </button>
        ))}
        <InfoButton open={note} onClick={() => setNote(!note)} label="About media bounds" />
      </div>
      {note && (
        <div className="pn-note" role="note">
          Values are the maximum uptake of each exchange, mmol/gDW/h (0 = depleted). Defaults are the iMB155 lower bounds; compounds with no default uptake are secretion-only until you set a value.
          Presets replace all media overrides. Amino acids and glucose/glycerol/O2 carry an amber marker. Slider range is limited; type a value for anything outside it.
        </div>
      )}
      <div className="pn-row">
        <div className="pn-grow">
          <SearchBox value={q} onChange={setQ} label="Filter media compounds" placeholder="filter compounds" />
        </div>
        <Chip pressed={onlyMod} active={onlyMod} onClick={() => setOnlyMod(!onlyMod)} title="Show only compounds whose uptake differs from default">
          changed
        </Chip>
      </div>
      {GROUPS.map((gr) => {
        const items = rows.filter((r) => r.grp === gr.id && (!query || r.rec.name.toLowerCase().includes(query) || r.rec.compound.toLowerCase().includes(query)) && (!onlyMod || modified(r.rec.compound, r.def)));
        if (!items.length) return null;
        const isOpen = !!query || onlyMod || !!open[gr.id];
        const nm = items.filter((r) => modified(r.rec.compound, r.def)).length;
        return (
          <div className="pn-grp" key={gr.id}>
            <button type="button" className="pn-grp-h" aria-expanded={isOpen} onClick={() => setOpen({ ...open, [gr.id]: !open[gr.id] })}>
              <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" className="pn-chev" aria-hidden>
                <path d="M4 2.5L7.5 6 4 9.5" />
              </svg>
              <span>{gr.label}</span>
              <span className="pn-grow" />
              {nm > 0 && <Tag tone="cyan">{nm} changed</Tag>}
              <span className="pn-mono">{items.length}</span>
            </button>
            {isOpen && items.map((r) => <MediaRow key={r.rec.compound} rec={r.rec} def={r.def} highlight={r.grp === "key" || r.grp === "aa"} onError={onError} />)}
          </div>
        );
      })}
    </Section>
  );
}

const MediaRow = memo(function MediaRow({ rec, def, highlight, onError }: { rec: MediaRecord; def: number; highlight: boolean; onError: ErrFn }) {
  const stored = useStore((s) => s.state?.perturbation.media[rec.compound]);
  const { value, set } = useDraft<number>(
    stored ?? def,
    (v) => serial(() => useStore.getState().setMedia(rec.compound, Math.abs(v - def) < 1e-9 ? null : v), onError),
    200,
  );
  const [text, setText] = useState<string | null>(null);
  const mod = Math.abs(value - def) > 1e-9;
  const max = sliderMax(def);
  return (
    <div className={`pn-mrow${highlight ? " key" : ""}${mod ? " mod" : ""}`}>
      <div className="n">
        <span className="t">
          <b className="pn-ell" title={rec.name}>{rec.name}</b>
          <span className="pn-dim pn-mono pn-ell" style={{ fontSize: 9.5 }}>{rec.compound}</span>
        </span>
        <span className="pn-dim pn-mono" style={{ fontSize: 9.5 }}>default {defLabel(def)}</span>
      </div>
      <input
        className="pn-input i"
        type="number"
        min={0}
        step={0.1}
        inputMode="decimal"
        aria-label={`${rec.name} max uptake, mmol/gDW/h`}
        value={text ?? fmtU(value)}
        onChange={(e) => {
          setText(e.target.value);
          const n = parseFloat(e.target.value);
          if (Number.isFinite(n) && n >= 0) set(Math.round(n * 1000) / 1000);
        }}
        onBlur={() => setText(null)}
      />
      <button
        type="button"
        className="pn-ibtn r"
        style={{ visibility: stored !== undefined || mod ? "visible" : "hidden" }}
        aria-label={`Reset ${rec.name} to default`}
        title="Reset to default"
        onClick={() => {
          setText(null);
          set(def);
        }}
      >
        <IconReset />
      </button>
      <span className="pn-range s">
        <input
          type="range"
          min={0}
          max={max}
          step={0.05}
          value={Math.min(value, max)}
          aria-label={`${rec.name} max uptake slider`}
          aria-valuetext={`${fmtU(value)} mmol per gram dry weight per hour`}
          onChange={(e) => {
            setText(null);
            set(Math.round(parseFloat(e.target.value) * 100) / 100);
          }}
        />
      </span>
    </div>
  );
});

/* ================================================================== pathway stimulation */

const BOUNDARY = new Set(["exchange", "biomass"]);

function StimSection({ data, onError }: { data: Data; onError: ErrFn }) {
  const [note, setNote] = useState(false);
  const pathways = useMemo(() => data.pathways.filter((p) => !BOUNDARY.has(p.id)), [data.pathways]);
  const nStim = useStore((s) => Object.keys(s.state?.perturbation.stimulate ?? {}).length);
  return (
    <Section title="Pathway stimulation" right={<span className="pn-mono pn-dim">{nStim ? `${nStim} active` : ""}</span>}>
      <div className="pn-row">
        <span className="pn-dim pn-grow" style={{ fontSize: 10.5 }}>
          Multiplier on the wild-type flux of each pathway, 0.1x to 3x (log). Double-click a slider to reset.
        </span>
        <InfoButton open={note} onClick={() => setNote(!note)} label="How stimulation is applied" />
      </div>
      {note && (
        <div className="pn-note" role="note">
          Below 1x the pathway reactions get an upper bound at the multiplier times their wild-type flux; above 1x a lower bound forces at least that flux.
          If the forced flux is infeasible the engine halves the request until the LP is solvable, so check the live flux against WT rather than assuming the slider value was reached.
          Pathways with no wild-type flux cannot be scaled.
        </div>
      )}
      <div className="pn-grp">
        {pathways.map((p) => (
          <StimRow key={p.id} p={p} onError={onError} />
        ))}
      </div>
    </Section>
  );
}

const StimRow = memo(function StimRow({ p, onError }: { p: PathwayRecord; onError: ErrFn }) {
  const ctl = useStimControl(p.id, onError);
  const flux = useStore((s) => s.state?.pathwayFlux[p.id]?.flux);
  const ref = useStore((s) => s.state?.pathwayFlux[p.id]?.ref);
  const noFlux = ref !== undefined && ref < 1e-9;
  const ratio = ref && ref > 1e-9 && flux !== undefined ? flux / ref : null;
  const tone = ratio === null ? "pn-dim" : ratio < 0.05 ? "pn-danger" : ratio < 0.95 ? "pn-amber" : ratio > 1.05 ? "pn-emerald" : "pn-dim";
  const mod = ctl.value !== 1;
  return (
    <div className={`pn-srow${mod ? " mod" : ""}`}>
      <span className="n pn-ell" title={`${p.name} (${p.reactions.length} reactions, ${p.genes.length} genes)`}>
        {p.name}
      </span>
      <span className={`v ${mod ? "pn-cyan" : "pn-dim"}`}>{fmtMult(ctl.value)}</span>
      <StimResetButton ctl={ctl} label={p.name} />
      <StimRange ctl={ctl} label={p.name} disabled={noFlux} className="s" />
      <span className="f">
        <span style={{ minWidth: "9ch" }}>flux {fnum(flux)}</span>
        <span style={{ minWidth: "8ch" }}>WT {fnum(ref)}</span>
        <span className={tone} style={{ marginLeft: "auto" }}>
          {noFlux ? "no WT flux" : ratio === null ? "--" : `${ratio.toFixed(2)}× WT`}
        </span>
      </span>
    </div>
  );
});

