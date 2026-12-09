import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { GeneRecord } from "@syn3a/engine";
import { useStore } from "../../store";
import type { GeneInspection } from "../../backend";
import ProteinInspector from "../../viz/ProteinInspector";
import {
  Bar,
  Chip,
  CopyButton,
  IconBack,
  InfoButton,
  Loading,
  SearchBox,
  Section,
  Tag,
  fnum,
  fx,
  serial,
  usePoll,
} from "./ui";
import {
  MODULE_ASSUMPTION,
  UNMODELED_NOTE,
  buildIndex,
  fbaTone,
  geneName,
  phenotype,
  searchIndex,
  selectGene,
  selectPathway,
  useKnockedOut,
  usePerturbationKey,
  type GeneIdx,
} from "./geneUtil";
import { FluxCompare, PhenoTags, pathwayIdByName } from "./GeneBits";

/* ================================================================== panel */

type SortKey = "locus" | "name" | "protein" | "ko";
interface Filters {
  q: string;
  category: string;
  types: string[];
  imb: boolean;
  essential: boolean;
  ko: boolean;
  sort: SortKey;
}
const DEFAULT_FILTERS: Filters = { q: "", category: "", types: [], imb: false, essential: false, ko: false, sort: "locus" };

export default function GenePanel() {
  const ready = useStore((s) => s.ready);
  const data = useStore((s) => s.data);
  const geneId = useStore((s) => (s.selection?.kind === "gene" ? s.selection.id : null));
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const scroll = useRef(0);
  if (!ready || !data) return <Loading />;
  const gene = geneId ? data.geneByMM.get(geneId) ?? data.geneByLocus.get(geneId) : undefined;
  return (
    <div className="pn pn-fill" aria-label="Genes">
      {gene ? <GeneDetail g={gene} /> : <GeneList genes={data.genes} filters={filters} setFilters={setFilters} scroll={scroll} />}
    </div>
  );
}

/* ================================================================== list */

const ROW_H = 42;
const TYPE_CHIPS: { id: string; label: string; match: (t: string) => boolean }[] = [
  { id: "CDS", label: "CDS", match: (t) => t === "CDS" },
  { id: "tRNA", label: "tRNA", match: (t) => t === "tRNA" },
  { id: "rRNA", label: "rRNA", match: (t) => t === "rRNA" },
  { id: "other", label: "other RNA", match: (t) => t !== "CDS" && t !== "tRNA" && t !== "rRNA" },
];

function GeneList({
  genes,
  filters,
  setFilters,
  scroll,
}: {
  genes: GeneRecord[];
  filters: Filters;
  setFilters: React.Dispatch<React.SetStateAction<Filters>>;
  scroll: React.MutableRefObject<number>;
}) {
  const kos = useKnockedOut();
  const idx = useMemo(() => buildIndex(genes), [genes]);
  const categories = useMemo(() => [...new Set(genes.map((g) => g.category))].sort(), [genes]);
  const patch = (p: Partial<Filters> | ((f: Filters) => Partial<Filters>)) => setFilters((f) => ({ ...f, ...(typeof p === "function" ? p(f) : p) }));
  const koKey = [...kos].sort().join("|");

  const rows = useMemo(() => {
    let r: GeneIdx[] = searchIndex(idx, filters.q);
    if (filters.category) r = r.filter((x) => x.g.category === filters.category);
    if (filters.types.length) {
      const ms = TYPE_CHIPS.filter((t) => filters.types.includes(t.id));
      r = r.filter((x) => ms.some((m) => m.match(x.g.type)));
    }
    if (filters.imb) r = r.filter((x) => x.g.in_imb155);
    if (filters.essential) r = r.filter((x) => phenotype(x.g).essential);
    if (filters.ko) r = r.filter((x) => kos.has(x.g.mm));
    // text search is relevance-ranked; explicit sorts override it
    if (filters.sort === "name") r = [...r].sort((a, b) => geneName(a.g).localeCompare(geneName(b.g), "en", { numeric: true }));
    else if (filters.sort === "protein") r = [...r].sort((a, b) => (b.g.protein_copies ?? -1) - (a.g.protein_copies ?? -1));
    else if (filters.sort === "ko") r = [...r].sort((a, b) => (a.g.fba_growth_ratio ?? 9) - (b.g.fba_growth_ratio ?? 9) || a.order - b.order);
    else if (!filters.q.trim()) r = [...r].sort((a, b) => a.order - b.order);
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, filters, koKey]);

  const [helpOpen, setHelpOpen] = useState(false);
  const active = filters.q || filters.category || filters.types.length || filters.imb || filters.essential || filters.ko;

  return (
    <>
      <SearchBox value={filters.q} onChange={(q) => patch({ q })} label="Search genes" placeholder="symbol, locus, MMSYN1 id, product" />
      <div className="pn-wrap" role="group" aria-label="Gene filters">
        {TYPE_CHIPS.map((t) => (
          <Chip
            key={t.id}
            pressed={filters.types.includes(t.id)}
            active={filters.types.includes(t.id)}
            onClick={() => patch((f) => ({ types: f.types.includes(t.id) ? f.types.filter((x) => x !== t.id) : [...f.types, t.id] }))}
          >
            {t.label}
          </Chip>
        ))}
        <Chip pressed={filters.imb} active={filters.imb} onClick={() => patch((f) => ({ imb: !f.imb }))} title="Genes in the iMB155 metabolic network (have a GPR-linked FBA phenotype)">
          in iMB155
        </Chip>
        <Chip
          pressed={filters.essential}
          active={filters.essential}
          onClick={() => patch((f) => ({ essential: !f.essential }))}
          title="Essential in this model: lethal single-KO in FBA, or in a growth-critical machinery module (translation, transcription, proteostasis; by assumption)"
        >
          essential
        </Chip>
        <Chip pressed={filters.ko} active={filters.ko} tone="danger" onClick={() => patch((f) => ({ ko: !f.ko }))} title="Currently knocked-out genes">
          knocked out
        </Chip>
        <InfoButton open={helpOpen} onClick={() => setHelpOpen(!helpOpen)} label="About these filters" />
      </div>
      {helpOpen && (
        <div className="pn-note" role="note">
          <b>essential</b> = single-KO growth ratio {"<"} 0.01 in iMB155, or the gene sits in a growth-critical machinery module. {MODULE_ASSUMPTION}
        </div>
      )}
      <div className="pn-row">
        <select className="pn-select pn-grow" aria-label="Filter by functional category" value={filters.category} onChange={(e) => patch({ category: e.target.value })}>
          <option value="">all categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select className="pn-select" aria-label="Sort genes" value={filters.sort} onChange={(e) => patch({ sort: e.target.value as SortKey })}>
          <option value="locus">sort: locus</option>
          <option value="name">sort: name</option>
          <option value="protein">sort: protein copies</option>
          <option value="ko">sort: KO growth</option>
        </select>
      </div>
      <div className="pn-row pn-mono pn-dim" style={{ fontSize: 10 }}>
        <span aria-live="polite">
          {rows.length} / {genes.length} genes
        </span>
        <span className="pn-grow" />
        {active ? (
          <button type="button" className="pn-btn sm" onClick={() => setFilters(DEFAULT_FILTERS)}>
            reset filters
          </button>
        ) : null}
      </div>
      <GeneVirtualList rows={rows} kos={kos} scroll={scroll} />
    </>
  );
}

function GeneVirtualList({ rows, kos, scroll }: { rows: GeneIdx[]; kos: ReadonlySet<string>; scroll: React.MutableRefObject<number> }) {
  const ref = useRef<HTMLDivElement>(null);
  const prevRows = useRef<GeneIdx[] | null>(null);
  const [top, setTop] = useState(0);
  const [h, setH] = useState(360);
  const [cur, setCurState] = useState(0);
  const curRef = useRef(0);
  const setCur = (n: number) => {
    curRef.current = n;
    setCurState(n);
  };
  const uid = useId();
  const optId = (i: number) => `${uid}-g${i}`;

  // restore the scroll position of the previous visit, and track viewport height
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollTop = scroll.current;
    setTop(el.scrollTop);
    setH(el.clientHeight || 360);
    const ro = new ResizeObserver(() => setH(el.clientHeight || 360));
    ro.observe(el);
    return () => {
      scroll.current = el.scrollTop; // remember where the user was before the list is replaced by the detail view
      ro.disconnect();
    };
  }, [scroll]);

  // a new result set starts at the top
  useEffect(() => {
    if (prevRows.current !== null && prevRows.current !== rows) {
      if (ref.current) ref.current.scrollTop = 0;
      scroll.current = 0;
      setTop(0);
      setCur(0);
    }
    prevRows.current = rows;
  }, [rows, scroll]);

  const pick = useCallback((i: number) => {
    const r = rows[i];
    if (r) selectGene(r.g.mm);
  }, [rows]);

  const reveal = (i: number) => {
    const el = ref.current;
    if (!el) return;
    const y0 = i * ROW_H;
    if (y0 < el.scrollTop) el.scrollTop = y0;
    else if (y0 + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = y0 + ROW_H - el.clientHeight;
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const page = Math.max(1, Math.floor(h / ROW_H) - 1);
    const c = curRef.current;
    let n = c;
    if (e.key === "ArrowDown") n = c + 1;
    else if (e.key === "ArrowUp") n = c - 1;
    else if (e.key === "PageDown") n = c + page;
    else if (e.key === "PageUp") n = c - page;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = rows.length - 1;
    else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick(c);
      return;
    } else return;
    e.preventDefault();
    n = Math.max(0, Math.min(rows.length - 1, n));
    setCur(n);
    reveal(n);
  };

  const first = Math.max(0, Math.floor(top / ROW_H) - 4);
  const last = Math.min(rows.length, Math.ceil((top + h) / ROW_H) + 4);
  const items = [];
  for (let i = first; i < last; i++) {
    const { g } = rows[i];
    const ko = kos.has(g.mm);
    items.push(
      <div
        key={g.mm}
        id={optId(i)}
        role="option"
        aria-selected={false}
        aria-posinset={i + 1}
        aria-setsize={rows.length}
        className={`pn-vrow${i === cur ? " cur" : ""}${ko ? " ko" : ""}`}
        style={{ top: i * ROW_H, height: ROW_H }}
        onClick={() => {
          setCur(i);
          pick(i);
        }}
      >
        <span className="l1">
          <span className="nm pn-ell">{geneName(g)}</span>
          {g.symbol && <span className="id pn-ell">{g.mm}</span>}
          <span className="pn-grow" />
          {ko && <Tag tone="danger">KO</Tag>}
          <PhenoTags g={g} short />
        </span>
        <span className="l2">
          <span className="pn-ell">{g.product}</span>
          <span className="pn-grow" />
          <span className="pn-ell" style={{ maxWidth: "42%" }}>
            {g.category}
          </span>
        </span>
      </div>,
    );
  }

  return (
    <div
      ref={ref}
      className="pn-vlist"
      role="listbox"
      tabIndex={0}
      aria-label="Genes. Arrow keys move, Enter opens the gene."
      aria-activedescendant={rows.length ? optId(Math.min(cur, rows.length - 1)) : undefined}
      onKeyDown={onKey}
      onScroll={(e) => {
        scroll.current = e.currentTarget.scrollTop;
        setTop(e.currentTarget.scrollTop);
      }}
    >
      <div style={{ height: rows.length * ROW_H, position: "relative" }}>{items}</div>
      {rows.length === 0 && <div className="pn-empty" style={{ position: "absolute", inset: 0 }}>No genes match these filters.</div>}
    </div>
  );
}

/* ================================================================== detail */

const MRNA_FLOOR = 0.0208;

function fasta(g: GeneRecord): string {
  const seq = g.sequence ?? "";
  const lines = seq.match(/.{1,60}/g) ?? [];
  return `>${g.mm} ${geneName(g)} ${g.product} [JCVI-syn3A ${g.locus}] ${g.aa_length} aa\n${lines.join("\n")}\n`;
}

function Kv({ k, children, title }: { k: string; children: React.ReactNode; title?: string }) {
  return (
    <>
      <dt title={title}>{k}</dt>
      <dd>{children}</dd>
    </>
  );
}

function GeneDetail({ g }: { g: GeneRecord }) {
  const data = useStore((s) => s.data);
  const backend = useStore((s) => s.backend);
  const volume = useStore((s) => s.state?.sample.volume ?? 1);
  const pkey = usePerturbationKey();
  const kos = useKnockedOut();
  const ko = kos.has(g.mm);
  const p = phenotype(g);
  const [modNote, setModNote] = useState(false);
  const { data: ins, error } = usePoll<GeneInspection>(() => backend!.inspectGene(g.mm), [backend, g.mm, pkey], 1000, g.mm);

  const lengthBp = g.end - g.start + 1;
  const af = ins?.alphafold ?? (g.alphafold ? { ...g.alphafold, entryUrl: `https://alphafold.ebi.ac.uk/entry/${g.alphafold.uniprot}` } : null);
  const level = ins?.level ?? null;
  // the kinetic model floors mRNA at ~0.02 copies/cell, so a baseline below the floor cannot be compared
  const mrnaFloor = g.mrna_copies < MRNA_FLOOR * 0.99;
  // live counts scale with cell volume; the baseline is per initial volume, so compare concentrations
  const mrnaRel = level && !mrnaFloor && g.mrna_copies > 0 ? level.mrna / (g.mrna_copies * volume) : null;

  return (
    <div className="pn-scroll">
      <div className="pn-row" style={{ flex: "0 0 auto" }}>
        <button type="button" className="pn-ibtn" aria-label="Back to gene list" title="Back to list" onClick={() => useStore.getState().select(null)}>
          <IconBack />
        </button>
        <div className="pn-grow" style={{ minWidth: 0 }}>
          <div className="pn-mono pn-ell" style={{ fontSize: 14, fontWeight: 600 }}>
            {geneName(g)}
          </div>
          <div className="pn-dim pn-ell" title={g.product}>
            {g.product}
          </div>
        </div>
        <button
          type="button"
          className={`pn-btn ${ko ? "" : "danger"}`}
          aria-pressed={ko}
          onClick={() => void serial(() => useStore.getState().knockout([g.mm], !ko))}
          title={ko ? "Remove this knockout" : "Knock out this gene (store.knockout)"}
        >
          {ko ? "Restore gene" : "Knock out"}
        </button>
      </div>
      <div className="pn-wrap">
        <Tag tone="cyan">{g.type}</Tag>
        {ko && <Tag tone="danger">knocked out</Tag>}
        <PhenoTags g={g} />
      </div>

      <Section title="Identity">
        <dl className="pn-kv">
          <Kv k="symbol">
            <span className="pn-mono">{g.symbol || "(none)"}</span>
          </Kv>
          <Kv k="locus tag">
            <span className="pn-mono">{g.locus}</span>
            <CopyButton text={g.locus} label="Copy locus tag" />
          </Kv>
          <Kv k="MMSYN1 id">
            <span className="pn-mono">{g.mm}</span>
            <CopyButton text={g.mm} label="Copy MMSYN1 id" />
          </Kv>
          <Kv k="protein id">
            <span className="pn-mono">{g.protein_id || "(none)"}</span>
          </Kv>
          <Kv k="category">{g.category}</Kv>
          <Kv k="annotation" title="Annotation confidence as given in the source annotation table">
            <span className="pn-mono">{g.annotation_confidence || "n/a"}</span>
          </Kv>
          <Kv k="RAST subsystem">{g.rast_subsystem || <span className="pn-dim">n/a</span>}</Kv>
          <Kv k="coordinates">
            <span className="pn-mono">
              {g.start.toLocaleString("en-US")}..{g.end.toLocaleString("en-US")} ({g.strand >= 0 ? "+" : "-"})
            </span>
          </Kv>
          <Kv k="length">
            <span className="pn-mono">
              {lengthBp.toLocaleString("en-US")} bp{g.type === "CDS" && g.aa_length ? `, ${g.aa_length} aa` : ""}
            </span>
          </Kv>
          <Kv k="AA sequence">
            {g.sequence ? (
              <>
                <span className="pn-mono pn-dim">{g.sequence.length} aa</span>
                <CopyButton text={() => fasta(g)} label="Copy amino-acid sequence as FASTA">
                  FASTA
                </CopyButton>
              </>
            ) : (
              <span className="pn-dim">{g.type === "CDS" ? "not available" : "non-coding"}</span>
            )}
          </Kv>
        </dl>
      </Section>

      <Section
        title="Model phenotype"
        right={<InfoButton open={modNote} onClick={() => setModNote(!modNote)} label="How phenotypes are modeled" />}
      >
        {modNote && (
          <div className="pn-note" role="note">
            {MODULE_ASSUMPTION}
          </div>
        )}
        <dl className="pn-kv">
          <Kv k="iMB155" title="Gene is in the iMB155 genome-scale metabolic reconstruction">
            {g.in_imb155 ? `yes, ${g.reactions.length} reaction${g.reactions.length === 1 ? "" : "s"}` : "no"}
          </Kv>
          <Kv k="single-KO growth" title="FBA growth ratio of the single-gene knockout relative to wild type">
            {p.fba ? (
              <>
                <Bar value={p.fba.ratio} max={1.25} refValue={1} tone={fbaTone[p.fba.cls]} label="Single knockout growth ratio" />
                <span className="pn-num" style={{ minWidth: "4ch", textAlign: "right" }}>
                  {fx(p.fba.ratio, 2)}
                </span>
                <Tag tone={fbaTone[p.fba.cls]}>{p.fba.cls}</Tag>
              </>
            ) : (
              <span className="pn-dim">not in iMB155</span>
            )}
          </Kv>
          <Kv k="module" title={MODULE_ASSUMPTION}>
            {p.module ? (
              <>
                <span className="pn-mono">{p.module}</span>
                <Tag tone="amber">{p.moduleEffect === "growth" ? "blocks growth" : "blocks cell cycle"}</Tag>
                <span className="pn-dim">(assumption)</span>
              </>
            ) : (
              <span className="pn-dim">none</span>
            )}
          </Kv>
        </dl>
        {!p.modeled && (
          <div className="pn-warn" role="status">
            <b>No modeled phenotype.</b> {UNMODELED_NOTE}
          </div>
        )}
      </Section>

      <Section title="Expression">
        {g.type !== "CDS" ? (
          <div className="pn-dim">Non-coding RNA gene: the kinetic model tracks mRNA and protein for coding genes only.</div>
        ) : (
          <table className="pn-tbl">
            <thead>
              <tr>
                <th />
                <th>live</th>
                <th title="concentration relative to wild type (live count / cell volume vs baseline)">vs WT</th>
                <th>baseline</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>mRNA / cell</td>
                <td>{level ? fnum(level.mrna) : "--"}</td>
                <td>{mrnaRel !== null ? `${mrnaRel.toFixed(2)}×` : "--"}</td>
                <td title="Measured mean copies per cell (transcriptomics)">{fnum(g.mrna_copies)}</td>
              </tr>
              <tr>
                <td>protein / cell</td>
                <td>{level ? fnum(level.protein) : "--"}</td>
                <td>{level ? `${level.relative.toFixed(2)}×` : "--"}</td>
                <td title="Estimate: iBAQ-style proteomics proxy scaled to an assumed ~130k proteins per cell">
                  {g.protein_copies === null || g.protein_copies <= 0 ? "unmapped" : `~${fnum(g.protein_copies)}`}
                </td>
              </tr>
            </tbody>
          </table>
        )}
        <div className="pn-dim" style={{ fontSize: 10 }}>
          Protein baseline is an estimate (proteomics proxy scaled to ~130k proteins/cell); mRNA baseline is the measured mean. Live values come from the kinetic simulation.
        </div>
      </Section>

      <Section title="GPR-linked reactions" right={<span className="pn-mono pn-dim">{g.reactions.length}</span>}>
        {g.reactions.length === 0 ? (
          <div className="pn-dim">No GPR-linked reactions: the gene is not part of iMB155.</div>
        ) : !ins ? (
          <div className="pn-dim">{error ? `inspect failed: ${error}` : "loading fluxes"}</div>
        ) : (
          <>
            <div className="pn-row pn-label" style={{ justifyContent: "flex-end", gap: 6 }}>
              <span className="pn-grow">flux vs WT reference (mmol/gDW/h)</span>
              <span style={{ minWidth: "7ch", textAlign: "right" }}>live</span>
              <span style={{ minWidth: "7ch", textAlign: "right" }}>WT</span>
            </div>
            {ins.reactions.map((r) => {
              const pid = pathwayIdByName(data, r.pathway);
              return (
                <div key={r.id} style={{ display: "flex", flexDirection: "column", gap: 2, paddingBottom: 4, borderBottom: "1px solid var(--border)" }}>
                  <div className="pn-row">
                    <span className="pn-mono" style={{ fontWeight: 600 }}>
                      {r.id}
                    </span>
                    <span className="pn-dim pn-ell pn-grow" title={r.name}>
                      {r.name}
                    </span>
                    {pid && (
                      <button type="button" className="pn-btn sm" title={`Open pathway: ${r.pathway}`} onClick={() => selectPathway(pid)}>
                        pathway
                      </button>
                    )}
                  </div>
                  <FluxCompare flux={r.flux} refFlux={r.refFlux} />
                  <div className="pn-mono pn-dim pn-ell" style={{ fontSize: 9.5 }} title={`GPR: ${r.gpr}`}>
                    GPR {r.gpr}
                  </div>
                </div>
              );
            })}
          </>
        )}
      </Section>

      <Section title="Structure (AlphaFold)" defaultOpen={false}>
        {g.type !== "CDS" ? (
          <div className="pn-dim">Non-coding gene: no protein structure.</div>
        ) : (
          <>
            {af ? (
              <div className="pn-note" role="note">
                No AlphaFold entry exists for the syn3A protein itself. Nearest <i>M. mycoides</i> homolog:{" "}
                <a href={af.entryUrl} target="_blank" rel="noopener noreferrer" className="pn-cyan">
                  {af.uniprot}
                </a>{" "}
                (6-mer similarity {fx(af.similarity, 2)}). Any structure shown belongs to the homolog, not the exact protein.
              </div>
            ) : (
              <div className="pn-dim">No AlphaFold homolog was found for this protein.</div>
            )}
            <ProteinInspector geneId={g.mm} />
          </>
        )}
      </Section>
    </div>
  );
}
