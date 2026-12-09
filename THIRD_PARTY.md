# Third-party data and notices

The MIT licence in [LICENSE](LICENSE) covers only the original source code and documentation of this repository.
It does not apply to the third-party data in this file. That data keeps the terms of its owners.

## Included data

| Path | Content | Origin | Terms (status of check) |
|---|---|---|---|
| `data/raw/iMB155.json` | Metabolic model `iMB155` | `Luthey-Schulten-Lab/Minimal_Cell`, commit `db048aca5fe85438e0129819bbf0314b037dd931`, file `CME_ODE/model_data/FBA/iMB155.json`. Model of Breuer et al., eLife 2019;8:e36842 | The repository has no licence file. The publisher of the article, eLife, uses open licences for articles. The licence of the supplementary model file was not checked. **Unclear.** |
| `data/raw/syn3A.gb` | Genome record CP016816.2 | Same repository (copy of a GenBank record) | NCBI states that it places no restrictions on the use of GenBank data. Submitters can hold separate claims. This statement was not re-checked. |
| `data/raw/Syn3A_annotation_compilation.xlsx` | Gene annotation compilation | Same repository | No licence file. **Unclear.** |
| `data/raw/mRNA_counts.csv` | Transcript counts | Same repository | No licence file. **Unclear.** |
| `data/raw/proteomics.xlsx` | Proteomics table | Same repository | No licence file. **Unclear.** |
| `data/raw/uniprot_mmycoides.tsv` | UniProt entries of *Mycoplasma mycoides* | UniProt REST API (`taxonomy_id:2102`) | UniProt data is published under CC BY 4.0 (as understood; not re-checked). Attribution: UniProt Consortium. |
| `data/processed/*.json`, `apps/web/public/data/*.json` | Values derived from the files above by `server/scripts/build_data.py` | This project | Same terms as the source files. |

Not included: AlphaFold structures. The web page requests them at run time from `alphafold.ebi.ac.uk`.
The AlphaFold Protein Structure Database is published under CC BY 4.0 (as understood; not re-checked).

## Notice and removal

Some of the data above has no stated licence. Redistribution without permission can be a problem for the owner of the data.

If an owner of any file in this repository objects to its presence:

1. Open an issue in this repository, or contact the repository owner (`sparklesviii23`) through the GitHub profile.
2. State the file, the claim and the proof of ownership.
3. The repository owner removes the file and the files derived from it on request.

The code does not depend on the presence of the raw files. `data/fetch_raw.sh` downloads them from the original sources.
`data/processed` contains derived values and is necessary to run the web application without a rebuild.
