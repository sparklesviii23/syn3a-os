"""Build the bundled SYN3A-OS data set from raw public sources in ../data/raw.

Outputs (../data/processed):
  model.json     iMB155 stoichiometry, bounds, parsed GPR trees, pathway labels
  genes.json     every gene feature of the JCVI-syn3A genome (CP016816.2) + annotation,
                 expression estimates, iMB155 links, FBA essentiality, AlphaFold homolog hint
  pathways.json  pathway -> reactions / genes
  media.json     exchange reactions with default uptake bounds
  meta.json      provenance + counts

Run:  uv run python scripts/build_data.py
"""
from __future__ import annotations

import collections
import csv
import difflib
import json
import re
from pathlib import Path

import cobra
import openpyxl
from Bio import SeqIO

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data" / "processed"
OUT.mkdir(parents=True, exist_ok=True)

# ---------------------------------------------------------------- GPR parsing
_TOK = re.compile(r"\(|\)|[^\s()]+")


def parse_gpr(rule: str):
    """'a and (b or c)' -> ['and', 'a', ['or', 'b', 'c']]; single gene -> 'a'; '' -> None."""
    toks = _TOK.findall(rule or "")
    if not toks:
        return None
    pos = 0

    def parse_or():
        nonlocal pos
        terms = [parse_and()]
        while pos < len(toks) and toks[pos].lower() == "or":
            pos += 1
            terms.append(parse_and())
        return terms[0] if len(terms) == 1 else ["or", *terms]

    def parse_and():
        nonlocal pos
        terms = [parse_atom()]
        while pos < len(toks) and toks[pos].lower() == "and":
            pos += 1
            terms.append(parse_atom())
        return terms[0] if len(terms) == 1 else ["and", *terms]

    def parse_atom():
        nonlocal pos
        t = toks[pos]
        pos += 1
        if t == "(":
            node = parse_or()
            assert toks[pos] == ")", rule
            pos += 1
            return node
        return t

    node = parse_or()
    assert pos == len(toks), rule
    return node


# ---------------------------------------------------------------- annotation
def load_annotation():
    wb = openpyxl.load_workbook(RAW / "Syn3A_annotation_compilation.xlsx", read_only=True, data_only=True)
    rows = list(wb.worksheets[0].iter_rows(values_only=True))
    out = {}
    for r in rows[1:]:
        if not r[5] or not str(r[5]).startswith("MMSYN1_"):
            continue
        num = int(str(r[5]).split("_")[1])
        out[num] = {
            "annotation": (str(r[8]).strip() if r[8] not in (None, "None") else ""),
            "confidence": (str(r[9]).strip() if r[9] not in (None, "None") else ""),
            "category": (str(r[10]).strip() if r[10] not in (None, "None") else ""),
            "rast_function": (str(r[24]).strip() if len(r) > 24 and r[24] not in (None, "None") else ""),
            "rast_subsystem": (str(r[25]).strip() if len(r) > 25 and r[25] not in (None, "None") else ""),
        }
    return out


# ---------------------------------------------------------------- proteomics
def load_proteomics():
    wb = openpyxl.load_workbook(RAW / "proteomics.xlsx", read_only=True, data_only=True)
    rows = list(wb.worksheets[0].iter_rows(values_only=True))
    hdr = rows[1]
    med_cols = [i for i, h in enumerate(hdr[:14]) if h and str(h).endswith("median")]
    out = []
    for r in rows[2:]:
        if not r[0] or not r[4]:
            continue
        vals = [float(r[i]) for i in med_cols if isinstance(r[i], (int, float))]
        if not vals:
            continue
        out.append({"acc": r[0], "desc": str(r[1] or ""), "len": int(r[4]), "signal": sum(vals) / len(vals)})
    return out


def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9 ]", "", s.lower())


def main():
    # ----------------------------------------------------------- model
    cm = cobra.io.load_json_model(str(RAW / "iMB155.json"))
    raw_model = json.load(open(RAW / "iMB155.json"))
    ann = load_annotation()

    gene_cat = {}
    for g in cm.genes:
        n = int(g.id.split("_")[1])
        gene_cat[g.id] = ann.get(n, {}).get("category") or "Unclear"

    reactions = []
    pathway_rx = collections.defaultdict(list)
    for r in raw_model["reactions"]:
        rid = r["id"]
        gpr_rule = r.get("gene_reaction_rule", "") or ""
        tree = parse_gpr(gpr_rule)
        genes = sorted({t for t in re.findall(r"MMSYN1_\d+", gpr_rule)})
        mets = r["metabolites"]
        comp = {m.rsplit("_", 1)[-1] for m in mets}
        if rid.startswith("EX_"):
            pw = "Exchange"
        elif rid in ("BIOMASS",):
            pw = "Biomass"
        elif genes:
            cats = collections.Counter(gene_cat[g] for g in genes)
            pw = cats.most_common(1)[0][0]
        elif "e" in comp and "c" in comp:
            pw = "Transport"
        else:
            pw = "Non-enzymatic / pooled"
        reactions.append(
            {
                "id": rid,
                "name": r.get("name", rid),
                "s": mets,
                "lb": r["lower_bound"],
                "ub": r["upper_bound"],
                "gpr": tree,
                "genes": genes,
                "pathway": pw,
            }
        )
        pathway_rx[pw].append(rid)

    metabolites = [
        {"id": m["id"], "name": m.get("name", m["id"]), "formula": m.get("formula", ""), "comp": m.get("compartment", "")}
        for m in raw_model["metabolites"]
    ]

    # ----------------------------------------------------------- single-gene FBA essentiality (COBRApy reference)
    from cobra.flux_analysis import single_gene_deletion

    wt = cm.slim_optimize()
    sgd = single_gene_deletion(cm)
    ess = {}
    for idx, row in sgd.iterrows():
        (gid,) = tuple(row["ids"])
        gr = row["growth"]
        gr = 0.0 if gr != gr else float(gr)
        ess[gid] = gr / wt if wt else 0.0

    # ----------------------------------------------------------- genome
    rec = next(SeqIO.parse(RAW / "syn3A.gb", "genbank"))
    mrna = {r["LocusTag"]: float(r["Count"]) for r in csv.DictReader(open(RAW / "mRNA_counts.csv"))}

    feats = [f for f in rec.features if f.type == "gene"]
    sub = {}
    for f in rec.features:
        if f.type in ("CDS", "tRNA", "rRNA", "ncRNA", "tmRNA"):
            lt = f.qualifiers.get("locus_tag", [None])[0]
            if lt:
                sub[lt] = f

    # proteomics -> locus mapping (length + description similarity)
    prot = load_proteomics()
    cds = {lt: f for lt, f in sub.items() if f.type == "CDS" and "translation" in f.qualifiers}
    pairs = []
    for pi, p in enumerate(prot):
        for lt, f in cds.items():
            if abs(len(f.qualifiers["translation"][0]) - p["len"]) > 1:
                continue
            prod = f.qualifiers.get("product", [""])[0]
            r = difflib.SequenceMatcher(None, norm(p["desc"]), norm(prod)).ratio()
            pairs.append((r, pi, lt))
    pairs.sort(reverse=True)
    prot_map: dict[str, float] = {}
    used_p: set[int] = set()
    matched = 0
    for r, pi, lt in pairs:
        if r < 0.45 or pi in used_p or lt in prot_map:
            continue
        prot_map[lt] = prot[pi]["signal"] / prot[pi]["len"]  # iBAQ-style molar proxy
        used_p.add(pi)
        matched += 1
    TOTAL_PROTEINS = 130_000  # ~0.2 g/mL protein x 0.0335 fL cell / ~30 kDa (estimate; see meta.json)
    tot = sum(prot_map.values()) or 1.0
    floor = 0.05 * (min(prot_map.values()) if prot_map else 1.0)

    # AlphaFold homolog hint: k-mer similarity to M. mycoides UniProt entries
    K = 6
    up_rows = list(csv.reader(open(RAW / "uniprot_mmycoides.tsv"), delimiter="\t"))[1:]
    idx = collections.defaultdict(set)
    for i, r in enumerate(up_rows):
        s = r[4]
        for j in range(len(s) - K + 1):
            idx[s[j : j + K]].add(i)

    def af_hint(seq: str):
        ks = {seq[j : j + K] for j in range(len(seq) - K + 1)}
        if not ks:
            return None
        c = collections.Counter()
        for k in ks:
            for i in idx.get(k, ()):
                c[i] += 1
        if not c:
            return None
        i, n = c.most_common(1)[0]
        sim = n / len(ks)
        r = up_rows[i]
        if sim < 0.5 or not r[5]:
            return None
        return {"uniprot": r[0], "similarity": round(sim, 3), "organism": r[6]}

    genes = []
    for f in feats:
        lt = f.qualifiers["locus_tag"][0]
        num = int(lt.split("_")[1])
        mm = f"MMSYN1_{num:04d}"
        sf = sub.get(lt)
        gtype = sf.type if sf else "gene"
        a = ann.get(num, {})
        seq = sf.qualifiers["translation"][0] if sf is not None and "translation" in sf.qualifiers else None
        product = (sf.qualifiers.get("product", [""])[0] if sf is not None else "") or a.get("annotation", "")
        entry = {
            "locus": lt,
            "mm": mm,
            "symbol": f.qualifiers.get("gene", [""])[0],
            "type": gtype,
            "product": product,
            "start": int(f.location.start) + 1,
            "end": int(f.location.end),
            "strand": int(f.location.strand or 1),
            "category": a.get("category", "") or ("RNA" if gtype != "CDS" else "Unclear"),
            "annotation_confidence": a.get("confidence", ""),
            "rast_subsystem": a.get("rast_subsystem", ""),
            "protein_id": (sf.qualifiers.get("protein_id", [""])[0] if sf is not None else ""),
            "aa_length": len(seq) if seq else 0,
            "sequence": seq,
            "mrna_copies": round(mrna.get(lt, 0.0), 4),
            "protein_copies": None,
            "in_imb155": mm in ess,
            "fba_growth_ratio": (round(ess[mm], 4) if mm in ess else None),
            "alphafold": af_hint(seq) if seq else None,
        }
        if gtype == "CDS":
            entry["protein_copies"] = int(round(TOTAL_PROTEINS * (prot_map.get(lt, floor)) / tot))
        genes.append(entry)

    # rescale protein copies so they sum to TOTAL_PROTEINS exactly
    s = sum(g["protein_copies"] for g in genes if g["protein_copies"])
    for g in genes:
        if g["protein_copies"]:
            g["protein_copies"] = max(1, int(round(g["protein_copies"] * TOTAL_PROTEINS / s)))

    # gene -> reactions
    g2r = collections.defaultdict(list)
    for r in reactions:
        for g in r["genes"]:
            g2r[g].append(r["id"])
    for g in genes:
        g["reactions"] = g2r.get(g["mm"], [])

    # ----------------------------------------------------------- media
    media = []
    met_name = {m["id"]: m["name"] for m in metabolites}
    for r in reactions:
        if r["id"].startswith("EX_") and r["id"] != "EX_biomass_e":
            (mid,) = r["s"].keys()
            media.append(
                {
                    "rxn": r["id"],
                    "met": mid,
                    "compound": mid[:-2] if mid.endswith("_e") else mid,
                    "name": met_name.get(mid, mid),
                    "lb": r["lb"],
                    "ub": r["ub"],
                }
            )

    pathways = [
        {"id": re.sub(r"[^a-z0-9]+", "-", k.lower()).strip("-"), "name": k, "reactions": v,
         "genes": sorted({g for rid in v for g in next(x for x in reactions if x["id"] == rid)["genes"]})}
        for k, v in sorted(pathway_rx.items(), key=lambda kv: -len(kv[1]))
    ]

    model = {
        "id": "iMB155",
        "objective": "EX_biomass_e",
        "wt_growth": wt,
        "metabolites": metabolites,
        "reactions": reactions,
        "genes": [g.id for g in cm.genes],
    }
    json.dump(model, open(OUT / "model.json", "w"), separators=(",", ":"))
    json.dump(genes, open(OUT / "genes.json", "w"), separators=(",", ":"))
    json.dump(pathways, open(OUT / "pathways.json", "w"), separators=(",", ":"))
    json.dump(media, open(OUT / "media.json", "w"), separators=(",", ":"))
    meta = {
        "sources": {
            "model": "Minimal_Cell repo (Luthey-Schulten Lab) CME_ODE/model_data/FBA/iMB155.json; Breuer et al. 2019 eLife 8:e36842",
            "genome": "GenBank CP016816.2 (JCVI-syn3A) via Minimal_Cell CME_ODE/model_data/syn3A.gb",
            "annotation": "Syn3A_annotation_compilation.xlsx (functional category / classification)",
            "mrna": "mRNA_counts.csv (mean transcripts per cell)",
            "proteomics": "proteomics.xlsx; iBAQ-style proxy, mapped by length+description",
            "alphafold": "nearest M. mycoides UniProt entry by 6-mer similarity (>=0.5); structure fetched at runtime from AlphaFold DB",
        },
        "counts": {
            "gene_features": len(genes),
            "cds": sum(1 for g in genes if g["type"] == "CDS"),
            "rna_genes": sum(1 for g in genes if g["type"] != "CDS"),
            "imb155_genes": len(model["genes"]),
            "imb155_reactions": len(reactions),
            "imb155_metabolites": len(metabolites),
            "proteomics_mapped": matched,
            "alphafold_hints": sum(1 for g in genes if g["alphafold"]),
            "genome_bp": len(rec.seq),
        },
        "assumptions": {
            "total_proteins_per_cell": TOTAL_PROTEINS,
            "note": "protein copies = iBAQ-style proteomics proxy scaled to estimated total; unmatched proteins get a low floor",
        },
        "wt_growth_per_h": wt,
    }
    json.dump(meta, open(OUT / "meta.json", "w"), indent=2)
    print(json.dumps(meta["counts"], indent=2))
    print("WT growth", wt, "1/h; doubling", 0.6931 / wt, "h")
    n_ess = sum(1 for k, v in ess.items() if v < 0.01)
    print("single-gene lethal (FBA):", n_ess, "of", len(ess))


if __name__ == "__main__":
    main()
