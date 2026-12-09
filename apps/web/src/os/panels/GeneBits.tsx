import type { GeneRecord } from "@syn3a/engine";
import type { Data } from "../../data";
import { Bar, Tag, fnum, fx, type Tone } from "./ui";
import { MODULE_ASSUMPTION, UNMODELED_NOTE, fbaTone, geneName, phenotype } from "./geneUtil";

/** Modelled-phenotype tags of one gene: FBA class, machinery module (assumption), or "no modeled phenotype". */
export function PhenoTags({ g, short, bar }: { g: GeneRecord; short?: boolean; bar?: boolean }) {
  const p = phenotype(g);
  return (
    <>
      {p.fba && bar && (
        <span style={{ width: 30, flex: "0 0 30px", display: "inline-flex" }} title={`single-KO growth ratio ${fx(p.fba.ratio, 2)} (tick = wild type)`}>
          <Bar value={p.fba.ratio} max={1.25} refValue={1} tone={fbaTone[p.fba.cls]} />
        </span>
      )}
      {p.fba && (
        <Tag
          tone={fbaTone[p.fba.cls]}
          title={`iMB155 single-gene knockout (FBA): growth ratio ${fx(p.fba.ratio, 3)} of wild type. lethal < 0.01, impaired < 0.95.`}
        >
          {p.fba.cls}
          {short ? "" : ` ${fx(p.fba.ratio, 2)}`}
        </Tag>
      )}
      {p.module && (
        <Tag tone="amber" title={`Machinery module "${p.module}" (by assumption). ${MODULE_ASSUMPTION}`}>
          {p.moduleEffect === "growth" ? "blocks growth" : "blocks cell cycle"}
        </Tag>
      )}
      {!p.modeled && (
        <Tag tone="dim" title={UNMODELED_NOTE}>
          {short ? "unmodeled" : "no modeled phenotype"}
        </Tag>
      )}
    </>
  );
}

export function geneTitle(g: GeneRecord): string {
  return `${geneName(g)} | ${g.locus} | ${g.mm}\n${g.product}\n${g.category} (${g.type})`;
}

/** Flux against its wild-type reference: bar fill = |flux|, tick = |reference|, both relative to the larger of the two. */
export function FluxCompare({ flux, refFlux }: { flux: number; refFlux: number }) {
  const m = Math.max(Math.abs(flux), Math.abs(refFlux));
  const off = Math.abs(refFlux) < 1e-9;
  const ratio = off ? null : flux / refFlux;
  const tone: Tone = ratio === null ? "dim" : ratio < 0.05 ? "danger" : ratio < 0.95 ? "amber" : ratio > 1.05 ? "emerald" : "cyan";
  return (
    <span className="pn-row" style={{ gap: 6 }}>
      <Bar value={Math.abs(flux)} max={m || 1} refValue={off ? null : Math.abs(refFlux)} tone={tone} />
      <span className="pn-num" style={{ minWidth: "7ch", textAlign: "right" }}>
        {fnum(flux)}
      </span>
      <span className="pn-num pn-dim" style={{ minWidth: "7ch", textAlign: "right" }} title="wild-type reference flux">
        {fnum(refFlux)}
      </span>
    </span>
  );
}

export function pathwayIdByName(data: Data | null, name: string): string | null {
  return data?.pathways.find((p) => p.name === name || p.id === name)?.id ?? null;
}
