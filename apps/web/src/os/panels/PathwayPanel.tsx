import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PathwayRecord } from "@syn3a/engine";
import { useStore } from "../../store";
import type { PathwayInspection } from "../../backend";
import { Bar, Chip, IconBack, Loading, Section, Segmented, Tag, fnum, usePoll, type Tone } from "./ui";
import { geneName, selectGene, selectPathway, usePerturbationKey } from "./geneUtil";
import { FluxCompare } from "./GeneBits";
import { StimRange, StimResetButton, fmtMult, useStimControl } from "./StimSlider";

const BOUNDARY = new Set(["exchange", "biomass"]);

type SortKey = "flux" | "ref" | "change" | "name";

const ratioTone = (r: number | null): Tone => (r === null ? "dim" : r < 0.05 ? "danger" : r < 0.95 ? "amber" : r > 1.05 ? "emerald" : "cyan");
const ratioClass: Record<Tone, string> = { dim: "pn-dim", danger: "pn-danger", amber: "pn-amber", emerald: "pn-emerald", cyan: "pn-dim" };

/* ================================================================== panel */

export default function PathwayPanel() {
  const ready = useStore((s) => s.ready);
  const data = useStore((s) => s.data);
  const selId = useStore((s) => (s.selection?.kind === "pathway" ? s.selection.id : null));
  if (!ready || !data) return <Loading />;
  const p = selId ? data.pathways.find((x) => x.id === selId) : undefined;
  return (
    <div className="pn pn-fill" aria-label="Pathways">
      {p ? <PathwayDetail p={p} /> : <PathwayList pathways={data.pathways} />}
    </div>
  );
}

/* ================================================================== list */

function PathwayList({ pathways }: { pathways: PathwayRecord[] }) {
  const [sort, setSort] = useState<SortKey>("flux");
  const [order, setOrder] = useState<{ ids: string[]; scale: number }>(() => ({ ids: pathways.map((p) => p.id), scale: 1 }));
  const hovering = useRef(false);
  const pkey = usePerturbationKey();

  // Re-sorting at the 4 Hz sim rate would make rows jump under the cursor. Sort when the perturbation or sort key
  // changes, and refresh every few seconds while the pointer is elsewhere.
  const recompute = useCallback(() => {
    const pf = useStore.getState().state?.pathwayFlux;
    if (!pf) return;
    const val = (p: PathwayRecord) => {
      const x = pf[p.id];
      if (!x) return 0;
      if (sort === "flux") return x.flux;
      if (sort === "ref") return x.ref;
      return Math.abs(x.flux - x.ref);
    };
    const sorted = [...pathways].sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : val(b) - val(a) || a.name.localeCompare(b.name)));
    let max = 0;
    for (const p of pathways) max = Math.max(max, pf[p.id]?.ref ?? 0);
    setOrder((prev) => {
      const ids = sorted.map((p) => p.id);
      const same = prev.ids.length === ids.length && prev.ids.every((x, i) => x === ids[i]) && prev.scale === Math.max(max, 1e-6) * 1.5;
      return same ? prev : { ids, scale: Math.max(max, 1e-6) * 1.5 };
    });
  }, [pathways, sort]);

  useEffect(() => {
    recompute();
  }, [recompute, pkey]);
  useEffect(() => {
    const t = setInterval(() => {
      if (!hovering.current) recompute();
    }, 4000);
    return () => clearInterval(t);
  }, [recompute]);

  const byId = useMemo(() => new Map(pathways.map((p) => [p.id, p])), [pathways]);

  return (
    <>
      <div className="pn-row" style={{ flex: "0 0 auto" }}>
        <span className="pn-label">sort</span>
        <Segmented<SortKey>
          label="Sort pathways"
          value={sort}
          onChange={setSort}
          options={[
            { value: "flux", label: "flux", title: "Current total flux, highest first" },
            { value: "ref", label: "WT", title: "Wild-type reference flux" },
            { value: "change", label: "change", title: "Largest absolute change from wild type" },
            { value: "name", label: "name" },
          ]}
        />
      </div>
      <div className="pn-dim" style={{ fontSize: 10, flex: "0 0 auto" }}>
        Flux = sum of |v| over the pathway's reactions (mmol/gDW/h). Solid bar: current. Dashed bar: wild type. Bar length is proportional to sqrt(flux) so small pathways stay visible.
      </div>
      <div
        className="pn-list pn-grow"
        role="list"
        aria-label="Pathways sorted by flux"
        style={{ minHeight: 160 }}
        onPointerEnter={() => (hovering.current = true)}
        onPointerLeave={() => (hovering.current = false)}
        onFocus={() => (hovering.current = true)}
        onBlur={() => (hovering.current = false)}
      >
        {order.ids.map((id) => {
          const p = byId.get(id);
          return p ? <PwRow key={id} p={p} scale={order.scale} /> : null;
        })}
      </div>
    </>
  );
}

const PwRow = memo(function PwRow({ p, scale }: { p: PathwayRecord; scale: number }) {
  const flux = useStore((s) => s.state?.pathwayFlux[p.id]?.flux ?? 0);
  const ref = useStore((s) => s.state?.pathwayFlux[p.id]?.ref ?? 0);
  const stim = useStore((s) => s.state?.perturbation.stimulate[p.id]);
  const ratio = ref > 1e-9 ? flux / ref : null;
  const tone = ratioTone(ratio);
  const sq = Math.sqrt(scale);
  return (
    <div role="listitem" className="pn-irow">
      <button
        type="button"
        className="pn-item"
        style={{ minHeight: 58, gap: 3 }}
        title={`${p.name}\n${p.reactions.length} reactions, ${p.genes.length} genes`}
        onClick={() => selectPathway(p.id)}
      >
        <span className="l1">
          <span className="pn-ell" style={{ fontWeight: 600 }}>
            {p.name}
          </span>
          <span className="pn-grow" />
          {stim !== undefined && <Tag tone="cyan">stim {fmtMult(stim)}</Tag>}
          <span className={`pn-num ${ratioClass[tone]}`} style={{ minWidth: "7ch", textAlign: "right" }}>
            {ratio === null ? (ref > 1e-9 ? "--" : "no WT flux") : `${ratio.toFixed(2)}× WT`}
          </span>
        </span>
        <Bar value={Math.sqrt(Math.max(0, flux))} max={sq} tone={tone === "dim" ? "cyan" : tone} />
        <Bar value={Math.sqrt(Math.max(0, ref))} max={sq} ghost />
        <span className="l2 pn-num">
          <span style={{ minWidth: "11ch" }}>flux {fnum(flux)}</span>
          <span style={{ minWidth: "10ch" }}>WT {fnum(ref)}</span>
          <span className="pn-grow" />
          <span>
            {p.reactions.length} rxn | {p.genes.length} gene{p.genes.length === 1 ? "" : "s"}
          </span>
        </span>
      </button>
    </div>
  );
});

/* ================================================================== detail */

function PathwayDetail({ p }: { p: PathwayRecord }) {
  const data = useStore((s) => s.data);
  const backend = useStore((s) => s.backend);
  const pkey = usePerturbationKey();
  const { data: ins, error } = usePoll<PathwayInspection>(() => backend!.inspectPathway(p.id), [backend, p.id, pkey], 1000, p.id);
  const ctl = useStimControl(p.id);
  const [showAll, setShowAll] = useState(false);
  const boundary = BOUNDARY.has(p.id);

  const total = useStore((s) => s.state?.pathwayFlux[p.id]?.flux ?? 0);
  const refTotal = useStore((s) => s.state?.pathwayFlux[p.id]?.ref ?? 0);
  const ratio = refTotal > 1e-9 ? total / refTotal : null;
  const noFlux = refTotal < 1e-9;

  const reactions = useMemo(() => {
    if (!ins) return [];
    return [...ins.reactions].sort((a, b) => Math.abs(b.refFlux) - Math.abs(a.refFlux) || a.id.localeCompare(b.id));
  }, [ins]);
  const changes = useMemo(() => {
    if (!ins) return [];
    return ins.reactions
      .map((r) => ({ ...r, delta: r.flux - r.refFlux }))
      .filter((r) => Math.abs(r.delta) > 1e-6)
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
      .slice(0, 8);
  }, [ins]);
  const shown = showAll ? reactions : reactions.slice(0, 25);

  return (
    <div className="pn-scroll">
      <div className="pn-row" style={{ flex: "0 0 auto" }}>
        <button type="button" className="pn-ibtn" aria-label="Back to pathway list" title="Back to list" onClick={() => useStore.getState().select(null)}>
          <IconBack />
        </button>
        <div className="pn-grow" style={{ minWidth: 0 }}>
          <div className="pn-ell" style={{ fontSize: 13, fontWeight: 600 }}>
            {p.name}
          </div>
          <div className="pn-mono pn-dim pn-ell">{p.id}</div>
        </div>
      </div>

      <div className="pn-card">
        <div className="pn-row">
          <span className="pn-label">total flux</span>
          <span className="pn-grow" />
          <span className="pn-num">{fnum(total)}</span>
          <span className="pn-num pn-dim">/ WT {fnum(refTotal)}</span>
          <span className={`pn-num ${ratioClass[ratioTone(ratio)]}`} style={{ minWidth: "7ch", textAlign: "right" }}>
            {ratio === null ? "--" : `${ratio.toFixed(2)}×`}
          </span>
        </div>
        <Bar value={total} max={Math.max(total, refTotal, 1e-9)} refValue={refTotal} tone={ratioTone(ratio) === "dim" ? "cyan" : ratioTone(ratio)} large label="Pathway flux relative to wild type" />
        <div className="pn-mono pn-dim" style={{ fontSize: 10 }}>
          {p.reactions.length} reactions | {p.genes.length} genes
        </div>
      </div>

      {!boundary && (
        <Section title="Stimulate">
          <div className="pn-row">
            <span className="pn-dim pn-grow">multiplier on WT flux, 0.1x to 3x (log)</span>
            <span className={`pn-num ${ctl.value !== 1 ? "pn-cyan" : "pn-dim"}`} style={{ minWidth: "5ch", textAlign: "right" }}>
              {fmtMult(ctl.value)}
            </span>
            <StimResetButton ctl={ctl} label={p.name} />
          </div>
          <StimRange ctl={ctl} label={p.name} disabled={noFlux} />
          <div className="pn-dim" style={{ fontSize: 10 }}>
            {noFlux
              ? "This pathway carries no flux in wild type, so it cannot be scaled."
              : "If a forced increase is infeasible the engine backs the request off; compare the live flux above with WT."}
          </div>
        </Section>
      )}

      <Section title="Top flux changes" right={<span className="pn-mono pn-dim">{changes.length}</span>}>
        {!ins ? (
          <div className="pn-dim">{error ? `inspect failed: ${error}` : "loading"}</div>
        ) : changes.length === 0 ? (
          <div className="pn-dim">No reaction differs from wild type.</div>
        ) : (
          <table className="pn-tbl">
            <thead>
              <tr>
                <th>reaction</th>
                <th>WT</th>
                <th>now</th>
                <th>delta</th>
              </tr>
            </thead>
            <tbody>
              {changes.map((r) => (
                <tr key={r.id}>
                  <td className="pn-mono" title={r.name} style={{ color: "var(--text)" }}>
                    {r.id}
                  </td>
                  <td>{fnum(r.refFlux)}</td>
                  <td>{fnum(r.flux)}</td>
                  <td className={r.delta < 0 ? "pn-amber" : "pn-emerald"}>
                    {r.delta > 0 ? "+" : ""}
                    {fnum(r.delta)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Reactions" right={<span className="pn-mono pn-dim">{p.reactions.length}</span>}>
        {!ins ? (
          <div className="pn-dim">{error ? `inspect failed: ${error}` : "loading"}</div>
        ) : (
          <>
            <div className="pn-row pn-label" style={{ gap: 6 }}>
              <span className="pn-grow">flux vs WT (mmol/gDW/h)</span>
              <span style={{ minWidth: "7ch", textAlign: "right" }}>live</span>
              <span style={{ minWidth: "7ch", textAlign: "right" }}>WT</span>
            </div>
            {shown.map((r) => (
              <div key={r.id} style={{ display: "flex", flexDirection: "column", gap: 2, paddingBottom: 4, borderBottom: "1px solid var(--border)" }}>
                <div className="pn-row">
                  <span className="pn-mono" style={{ fontWeight: 600 }}>
                    {r.id}
                  </span>
                  <span className="pn-dim pn-ell pn-grow" title={r.name}>
                    {r.name}
                  </span>
                </div>
                <FluxCompare flux={r.flux} refFlux={r.refFlux} />
                {r.genes.length > 0 && (
                  <div className="pn-wrap">
                    {r.genes.map((id) => {
                      const g = data?.geneByMM.get(id);
                      return (
                        <Chip key={id} title={g ? `${g.product}\n${g.locus}` : id} onClick={() => selectGene(id)}>
                          {g ? geneName(g) : id}
                        </Chip>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
            {reactions.length > 25 && (
              <button type="button" className="pn-btn sm" onClick={() => setShowAll(!showAll)}>
                {showAll ? "show fewer" : `show all ${reactions.length}`}
              </button>
            )}
          </>
        )}
      </Section>

      <Section title="Genes" defaultOpen={false} right={<span className="pn-mono pn-dim">{p.genes.length}</span>}>
        {p.genes.length === 0 ? (
          <div className="pn-dim">No genes are linked to this pathway (boundary or non-enzymatic reactions).</div>
        ) : (
          <div className="pn-wrap">
            {p.genes.map((id) => {
              const g = data?.geneByMM.get(id);
              return (
                <Chip key={id} title={g ? `${g.product}\n${g.locus}` : id} onClick={() => selectGene(id)}>
                  {g ? geneName(g) : id}
                </Chip>
              );
            })}
          </div>
        )}
      </Section>
    </div>
  );
}
