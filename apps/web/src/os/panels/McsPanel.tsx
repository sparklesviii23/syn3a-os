import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emptyPerturbation } from "@syn3a/engine";
import { useStore } from "../../store";
import type { LeanResult, McsResult } from "../../backend";
import { Chip, CopyButton, IconDownload, Loading, Section, Segmented, Tag, downloadText, fx, serial } from "./ui";
import { geneName, geneOf, selectGene } from "./geneUtil";
import { geneTitle } from "./GeneBits";

const STORE_KEY = "syn3a.mcs.v1";
const PAGE = 30;
const STATION_CMD = "cd syn3a-os/server && uv run syn3a serve";
const STATION_URL = "http://localhost:8787";

interface RunRecord {
  result: McsResult;
  k: number;
  pathway: string;
  at: number;
}
interface Persisted {
  k: number;
  pathway: string;
  run: RunRecord | null;
  lean: Record<string, LeanResult>;
}

function load(): Persisted {
  try {
    const raw = sessionStorage.getItem(STORE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Persisted;
      if (p && typeof p.k === "number") return { k: p.k, pathway: p.pathway ?? "", run: p.run ?? null, lean: p.lean ?? {} };
    }
  } catch {
    /* corrupt or unavailable storage: start fresh */
  }
  return { k: 3, pathway: "", run: null, lean: {} };
}

function save(p: Persisted) {
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(p));
  } catch {
    try {
      // quota: keep the run summary and drop the Lean sources
      const slim = { ...p, lean: Object.fromEntries(Object.entries(p.lean).map(([k, v]) => [k, { ...v, leanSource: "" }])) };
      sessionStorage.setItem(STORE_KEY, JSON.stringify(slim));
    } catch {
      /* storage unavailable */
    }
  }
}

const isNeedsLocal = (e: unknown) => (e as { code?: string } | null)?.code === "NEEDS_LOCAL";
const setKey = (genes: string[]) => [...genes].sort().join("+");

type Status = "idle" | "running" | "done" | "needs-local" | "error";

/* ================================================================== panel */

export default function McsPanel() {
  const ready = useStore((s) => s.ready);
  const data = useStore((s) => s.data);
  const info = useStore((s) => s.info);
  const [init] = useState(load);
  const [k, setK] = useState(init.k);
  const [pathway, setPathway] = useState(init.pathway);
  const [run, setRun] = useState<RunRecord | null>(init.run);
  const [lean, setLean] = useState<Record<string, LeanResult>>(init.lean);
  const [status, setStatus] = useState<Status>(init.run ? "done" : "idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const t0 = useRef(0);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => save({ k, pathway, run, lean }), [k, pathway, run, lean]);
  useEffect(() => {
    if (status !== "running") return;
    const t = setInterval(() => setElapsed((performance.now() - t0.current) / 1000), 250);
    return () => clearInterval(t);
  }, [status]);

  const start = useCallback(async () => {
    const b = useStore.getState().backend;
    if (!b) return;
    setStatus("running");
    setProgress(0);
    setError(null);
    setElapsed(0);
    t0.current = performance.now();
    try {
      const result = await b.findMinimalCutSets(k, pathway || undefined, (n) => alive.current && setProgress(n));
      if (!alive.current) return;
      setRun({ result, k, pathway, at: Date.now() });
      setLean({});
      setStatus("done");
    } catch (e) {
      if (!alive.current) return;
      if (isNeedsLocal(e)) setStatus("needs-local");
      else {
        setError((e as Error).message);
        setStatus("error");
      }
    }
  }, [k, pathway]);

  const prove = useCallback(async (genes: string[]) => {
    const b = useStore.getState().backend;
    if (!b) return;
    try {
      const r = await b.proveMcsLean(genes);
      if (alive.current) setLean((prev) => ({ ...prev, [setKey(genes)]: r }));
    } catch (e) {
      if (!alive.current) return;
      if (isNeedsLocal(e)) setStatus("needs-local");
      else throw e;
    }
  }, []);

  if (!ready || !data) return <Loading />;
  const pathways = data.pathways.filter((p) => p.id !== "exchange" && p.id !== "biomass" && p.genes.length > 0);
  const running = status === "running";

  return (
    <div className="pn pn-mcs" aria-label="Synthetic lethality">
      <div className="pn-mcs-body">
        <div className="pn-mcs-left">
          <div className="pn-card">
            <div className="pn-row" style={{ flexWrap: "wrap", rowGap: 6 }}>
              <span className="pn-label">max cardinality</span>
              <Segmented<number>
                label="Maximum cut set size"
                value={k}
                onChange={setK}
                options={[2, 3, 4].map((n) => ({ value: n, label: String(n) }))}
              />
              <span className="pn-grow" />
              <button type="button" className="pn-btn primary" onClick={() => void start()} disabled={running}>
                {running ? <span className="pn-spin" /> : null}
                {running ? "Running" : "Run search"}
              </button>
            </div>
            <label className="pn-row" style={{ gap: 6 }}>
              <span className="pn-label" style={{ flex: "0 0 auto" }}>
                target pathway
              </span>
              <select className="pn-select pn-grow" value={pathway} onChange={(e) => setPathway(e.target.value)} aria-label="Restrict candidate genes to a pathway">
                <option value="">any (whole network)</option>
                {pathways.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.genes.length})
                  </option>
                ))}
              </select>
            </label>
            <div className="pn-dim" style={{ fontSize: 10 }}>
              Minimal cut sets: gene sets whose joint knockout forces biomass flux to 0 while no proper subset does. Size 1 sets are reported separately as single-essential genes. A target pathway restricts the candidate genes to that pathway.
            </div>
            <div className="pn-mono pn-dim" style={{ fontSize: 10 }}>
              backend: {info?.kind ?? "?"}
              {info && !info.capabilities.mcs ? " (MCS search not available here)" : ""}
            </div>
            {running && (
              <div className="pn-row pn-mono" role="status" aria-live="polite">
                <span className="pn-spin" />
                <span>
                  {progress} cut set{progress === 1 ? "" : "s"} found | {elapsed.toFixed(0)} s
                </span>
              </div>
            )}
          </div>
          {status === "needs-local" && <NeedsLocalCard />}
          {status === "error" && (
            <div className="pn-err" role="alert">
              <b>Search failed.</b> {error}
            </div>
          )}
        </div>
        <div className="pn-mcs-right">
          {run && <Results run={run} lean={lean} prove={prove} stale={status === "needs-local"} />}
          {!run && status !== "needs-local" && status !== "running" && (
            <div className="pn-empty">Run a search to list synthetic-lethal gene sets. Results stay for this browser session.</div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ================================================================== needs local station */

function NeedsLocalCard() {
  const url = `${location.origin}${location.pathname}?station=${STATION_URL}`;
  return (
    <div className="pn-card t-amber" role="status">
      <h4>Needs the local research station</h4>
      <div>
        Minimal cut set search and Lean 4 verification are heavy exact computations. The public web build runs FBA and kinetics only, so this is expected here and not an error.
      </div>
      <div className="pn-label">1. start the station</div>
      <div className="pn-cmd">
        <code>{STATION_CMD}</code>
        <CopyButton text={STATION_CMD} label="Copy start command" />
      </div>
      <div className="pn-label">2. connect this app to it</div>
      <div className="pn-dim">Open the app with the station address, or store it once (then reload):</div>
      <div className="pn-cmd">
        <code>{url}</code>
        <CopyButton text={url} label="Copy URL with station parameter" />
      </div>
      <div className="pn-cmd">
        <code>{`localStorage.setItem("syn3a.station", "${STATION_URL}")`}</code>
        <CopyButton text={`localStorage.setItem("syn3a.station", "${STATION_URL}")`} label="Copy localStorage command" />
      </div>
      <div className="pn-dim" style={{ fontSize: 10 }}>
        If the station requires an API key, also set <span className="pn-code">localStorage.syn3a.apikey</span>. The header of this panel shows <span className="pn-code">backend: remote</span> once connected.
      </div>
    </div>
  );
}

/* ================================================================== results */

function Results({
  run,
  lean,
  prove,
  stale,
}: {
  run: RunRecord;
  lean: Record<string, LeanResult>;
  prove: (genes: string[]) => Promise<void>;
  stale: boolean;
}) {
  const data = useStore((s) => s.data);
  const r = run.result;
  const bySize = useMemo(() => {
    const m = new Map<number, McsResult["sets"]>();
    for (const s of r.sets) m.set(s.size, [...(m.get(s.size) ?? []), s]);
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  }, [r]);
  const candidates = (r as McsResult & { candidateGenes?: number }).candidateGenes;
  const pw = run.pathway ? data?.pathways.find((p) => p.id === run.pathway)?.name ?? run.pathway : null;

  return (
    <>
      <div className="pn-card">
        <div className="pn-row">
          <span className="pn-label">last run</span>
          <span className="pn-mono pn-dim pn-grow">
            k {"≤"} {run.k}
            {pw ? `, pathway: ${pw}` : ""} | {new Date(run.at).toLocaleTimeString()}
            {stale ? " | stored result" : ""}
          </span>
          {r.exact ? <Tag tone="emerald" title="Search ran to completion: every branch was explored.">exact</Tag> : <Tag tone="amber" title="Search stopped early: the list may be incomplete.">incomplete</Tag>}
        </div>
        <div className="pn-kpis" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
          <div className="pn-kpi">
            <span className="pn-label">cut sets</span>
            <span className="v">{r.sets.length}</span>
          </div>
          <div className="pn-kpi">
            <span className="pn-label">single ess.</span>
            <span className="v">{r.singleEssential.length}</span>
          </div>
          <div className="pn-kpi">
            <span className="pn-label">LP solves</span>
            <span className="v">{r.lpSolves.toLocaleString("en-US")}</span>
          </div>
          <div className="pn-kpi">
            <span className="pn-label">seconds</span>
            <span className="v">{fx(r.seconds, 1)}</span>
          </div>
        </div>
        {candidates !== undefined && <div className="pn-mono pn-dim" style={{ fontSize: 10 }}>{candidates} candidate (non-single-essential) genes searched</div>}
        {r.note && <div className="pn-note">{r.note}</div>}
      </div>

      <Section title="Single-essential genes" defaultOpen={false} right={<span className="pn-mono pn-dim">{r.singleEssential.length}</span>}>
        <div className="pn-dim" style={{ fontSize: 10 }}>
          Knocking out any one of these already kills growth in iMB155, so they are not part of larger minimal sets.
        </div>
        <div className="pn-wrap">
          {r.singleEssential.map((id) => {
            const g = geneOf(data, id);
            return (
              <Chip key={id} title={g ? geneTitle(g) : id} onClick={() => selectGene(g?.mm ?? id)}>
                {g ? geneName(g) : id}
              </Chip>
            );
          })}
        </div>
      </Section>

      {bySize.length === 0 && <div className="pn-empty">No cut sets of size 2..{run.k} exist{pw ? " within this pathway" : ""}.</div>}
      {bySize.map(([size, sets]) => (
        <SizeGroup key={size} size={size} sets={sets} lean={lean} prove={prove} />
      ))}
    </>
  );
}

function SizeGroup({ size, sets, lean, prove }: { size: number; sets: McsResult["sets"]; lean: Record<string, LeanResult>; prove: (g: string[]) => Promise<void> }) {
  const [n, setN] = useState(PAGE);
  return (
    <Section title={`Size ${size}`} right={<span className="pn-mono pn-dim">{sets.length} set{sets.length === 1 ? "" : "s"}</span>} defaultOpen={size <= 2 || sets.length <= 12}>
      {sets.slice(0, n).map((s) => (
        <CutSet key={setKey(s.genes)} genes={s.genes} verified={s.verified} lean={lean[setKey(s.genes)]} prove={prove} />
      ))}
      {sets.length > n && (
        <button type="button" className="pn-btn sm" onClick={() => setN(n + PAGE)}>
          show {Math.min(PAGE, sets.length - n)} more ({sets.length - n} left)
        </button>
      )}
    </Section>
  );
}

const CutSet = memo(function CutSet({
  genes,
  verified,
  lean,
  prove,
}: {
  genes: string[];
  verified: boolean;
  lean: LeanResult | undefined;
  prove: (g: string[]) => Promise<void>;
}) {
  const data = useStore((s) => s.data);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const apply = () =>
    void serial(() => useStore.getState().setPerturbation({ ...emptyPerturbation(), knockouts: genes }), (m) => alive.current && setErr(m));
  const doProve = async () => {
    setBusy(true);
    setErr(null);
    try {
      await prove(genes);
    } catch (e) {
      if (alive.current) setErr((e as Error).message);
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  return (
    <div className="pn-set">
      <div className="pn-row">
        <Tag tone={verified ? "emerald" : "amber"} title={verified ? "Lethality and minimality of this set were verified by LP." : "Not verified by the solver."}>
          {verified ? "LP verified" : "unverified"}
        </Tag>
        <span className="pn-grow" />
        <button
          type="button"
          className="pn-btn sm warn"
          onClick={apply}
          title="Replace the current perturbation with exactly these knockouts (media and stimulation reset: cut sets are computed for the default medium)"
        >
          Apply knockouts
        </button>
        <button type="button" className="pn-btn sm primary" onClick={() => void doProve()} disabled={busy} title="Generate and check a Farkas-dual infeasibility certificate (Lean 4)">
          {busy ? <span className="pn-spin" /> : null}
          Prove in Lean
        </button>
      </div>
      <div>
        {genes.map((id) => {
          const g = geneOf(data, id);
          return (
            <div className="pn-geneline" key={id}>
              <button type="button" onClick={() => selectGene(g?.mm ?? id)} title={g ? geneTitle(g) : id}>
                <span className="nm">{g ? geneName(g) : id}</span>
                <span className="pn-mono pn-dim" style={{ fontSize: 10 }}>{g ? g.locus : id}</span>
              </button>
              {g && (
                <span className="pn-dim pn-ell" style={{ fontSize: 10 }} title={g.product}>
                  {g.product}
                </span>
              )}
            </div>
          );
        })}
      </div>
      {err && <div className="pn-err" role="alert">{err}</div>}
      {lean && <LeanCard genes={genes} r={lean} />}
    </div>
  );
});

/* ================================================================== Lean certificate */

function LeanCard({ genes, r }: { genes: string[]; r: LeanResult }) {
  const [src, setSrc] = useState(false);
  const file = `mcs_${genes.map((g) => g.replace(/[^A-Za-z0-9_]/g, "")).join("_")}.lean`;
  const tone = r.verified === false ? "danger" : r.verified === true ? "emerald" : "amber";
  return (
    <div className={`pn-card t-${tone}`}>
      <div className="pn-row" style={{ flexWrap: "wrap" }}>
        <Tag tone={r.lethal ? "emerald" : "danger"}>{r.lethal ? "lethal" : "not lethal"}</Tag>
        <Tag tone="cyan">{r.certificate}</Tag>
        {r.verified === true && <Tag tone="emerald">Lean verified</Tag>}
        {r.verified === false && <Tag tone="danger">Lean check failed</Tag>}
        {r.verified === null && <Tag tone="amber">Lean not run</Tag>}
      </div>
      <dl className="pn-kv" style={{ gridTemplateColumns: "84px minmax(0, 1fr)" }}>
        <dt>biomass bound</dt>
        <dd className="pn-mono" title="Exact rational upper bound proven for the biomass flux">
          {"≤"} {r.bound}
        </dd>
        <dt>checker</dt>
        <dd className="pn-mono">{r.checker}</dd>
      </dl>
      {r.verified === null && (
        <div className="pn-note">
          The Lean toolchain is not installed on this station. Only the exact-arithmetic check ran (rational arithmetic on the Farkas certificate); the Lean kernel did not check it.
        </div>
      )}
      <div>{r.message}</div>
      {r.leanSource ? (
        <>
          <div className="pn-row">
            <button type="button" className="pn-btn sm" aria-expanded={src} onClick={() => setSrc(!src)}>
              {src ? "Hide" : "Show"} Lean source
            </button>
            <span className="pn-grow" />
            <CopyButton text={r.leanSource} label="Copy Lean source">
              copy
            </CopyButton>
            <button type="button" className="pn-btn sm" onClick={() => downloadText(file, r.leanSource)} title={`Download ${file}`}>
              <IconDownload />
              .lean
            </button>
          </div>
          {src && <pre className="pn-pre" tabIndex={0} aria-label="Lean source">{r.leanSource}</pre>}
        </>
      ) : (
        <div className="pn-dim">No Lean source was returned.</div>
      )}
    </div>
  );
}
