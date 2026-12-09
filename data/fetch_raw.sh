#!/usr/bin/env bash
# Download the public source files that build_data.py reads into data/raw/.
# GitHub files are pinned to one upstream commit and verified against data/raw.sha256.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p raw
COMMIT=db048aca5fe85438e0129819bbf0314b037dd931
BASE="https://raw.githubusercontent.com/Luthey-Schulten-Lab/Minimal_Cell/${COMMIT}/CME_ODE/model_data"
curl -fsSL "${BASE}/FBA/iMB155.json" -o raw/iMB155.json
curl -fsSL "${BASE}/syn3A.gb" -o raw/syn3A.gb
curl -fsSL "${BASE}/mRNA_counts.csv" -o raw/mRNA_counts.csv
curl -fsSL "${BASE}/proteomics.xlsx" -o raw/proteomics.xlsx
curl -fsSL "${BASE}/FBA/Syn3A_annotation_compilation.xlsx" -o raw/Syn3A_annotation_compilation.xlsx
# UniProt release content changes over time, so this file is not checksum-pinned.
curl -fsSL -G "https://rest.uniprot.org/uniprotkb/stream" \
  --data-urlencode "query=taxonomy_id:2102" \
  --data-urlencode "fields=accession,gene_primary,protein_name,length,sequence,xref_alphafolddb,organism_name" \
  --data-urlencode "format=tsv" -o raw/uniprot_mmycoides.tsv
(cd raw && shasum -a 256 -c ../raw.sha256 --ignore-missing)
echo "raw data ready in data/raw"
