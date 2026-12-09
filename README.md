# SYN3A-OS

SYN3A-OS is a whole-cell simulation and verification environment for the minimal bacterium JCVI-syn3A.
It combines a flux-balance model, a coarse expression and growth model, an exact search for synthetic-lethal gene sets,
Lean 4 checked lethality certificates, an MCP server for external software agents, and a 3D web interface.

The text in this file follows the rules of Simplified Technical English (ASD-STE100) as closely as practical.
It is not a certified document. [SPEC.md](SPEC.md) contains the original requirements.

Status: research prototype. Computed values are model predictions. No prediction in this project was compared
with new laboratory data. The licence and third-party terms are in Section 12. Section 10 lists all known limits.

---

## Contents

2. [Summary of functions](#2-summary-of-functions)
3. [System architecture](#3-system-architecture)
4. [Data and provenance](#4-data-and-provenance)
5. [Methods](#5-methods)
6. [Interfaces](#6-interfaces)
7. [Web interface](#7-web-interface)
8. [Installation and operation](#8-installation-and-operation)
9. [Verification](#9-verification)
10. [Limits](#10-limits)
11. [Repository layout](#11-repository-layout)
12. [Licence, attribution and references](#12-licence-attribution-and-references)

---

## 2. Summary of functions

| Function | Implementation | Where it runs |
|---|---|---|
| Flux balance analysis (FBA), parsimonious FBA (pFBA), flux variability analysis (FVA) on `iMB155` | HiGHS linear programming | Browser (WebAssembly) and local station (Python) |
| Gene knockout, media change, pathway throttle and up-regulation | Bound changes on the linear program | Both |
| Coupled growth, expression and cell-cycle dynamics | Dynamic FBA with per-gene mRNA and protein balances | Both |
| Experiment tree: fork, check out, compare | In-memory tree of simulation states | Both |
| Exact search for minimal cut sets (2 to 4 genes) | Lazy hitting-set enumeration | Local station only |
| Lethality certificates checked by Lean 4 | Exact rational dual solution, integer-scaled Lean file, kernel check | Local station only |
| REST, WebSocket and MCP interfaces | FastAPI, MCP Python SDK | Local station only |
| 3D laboratory, research console, cell viewport, protein inspector | React, three.js, react-three-fiber | Browser |

Two compute modes exist:

* **Browser mode.** The page runs the engine in a Web Worker. No server is necessary. MCS search and Lean checks are not available.
* **Local station mode.** A Python process serves the same user interface and adds all functions in the table.

---

## 3. System architecture

```
                      +--------------------------------------------+
                      | apps/web  (Vite, React 19, three.js, R3F)  |
                      |  LabScene | ResearchOS shell | CellViewport |
                      |  panels   | ProteinInspector | audio        |
                      +-----------------+--------------------------+
                                        | Backend interface (src/backend/types.ts)
                    +-------------------+--------------------+
                    |                                        |
        BrowserBackend (Web Worker)               RemoteBackend (REST + WebSocket)
                    |                                        |
        packages/engine (TypeScript)             server/syn3a (Python, FastAPI)
        HiGHS WASM: FBA, pFBA, FVA,              HiGHS (highspy): same engine ported,
        kinetics, experiments                    + MCS, certificates, Lean, MCP, telemetry
                                                             |
                                                  lean/ (Lean 4.36.0, core only)
```

Rules of the design:

* The user interface depends only on the `Backend` interface. Two classes implement it.
* The TypeScript engine and the Python engine implement the same algorithms and use the same constants.
  Tests compare both with COBRApy results and with each other (Section 9).
* All data is bundled as JSON in `data/processed`. A copy is in `apps/web/public/data`.
* The station serialises all linear-program work on one worker thread. The linear-program objects are not thread-safe.
* The station mounts the built web application (`apps/web/dist`) when it exists.

---

## 4. Data and provenance

### 4.1 Sources

| Item | Source | Use |
|---|---|---|
| Metabolic model `iMB155` | `CME_ODE/model_data/FBA/iMB155.json` in the `Luthey-Schulten-Lab/Minimal_Cell` repository, commit `db048aca5fe85438e0129819bbf0314b037dd931` (Breuer et al., 2019) | Stoichiometry, bounds, gene-protein-reaction (GPR) rules |
| Genome | `syn3A.gb` in the same repository (GenBank record CP016816.2, 543,379 bp) | Gene coordinates, products, protein sequences |
| Functional annotation | `Syn3A_annotation_compilation.xlsx` in the same repository | Functional category per gene |
| Transcript counts | `mRNA_counts.csv` in the same repository | Baseline mRNA copies per cell |
| Proteomics | `proteomics.xlsx` in the same repository | Protein abundance proxy |
| Homolog table | UniProt REST query `taxonomy_id:2102` (*Mycoplasma mycoides*), 1,201 entries | AlphaFold link of the nearest homolog |
| Protein structures | AlphaFold DB, requested by the browser at run time | Protein inspector |

The files are stored in `data/raw`. `data/fetch_raw.sh` downloads them again. The script pins the GitHub files to one commit and checks their SHA-256 sums
(`data/raw.sha256`). The script was run in an empty directory. All five checksums matched.
The UniProt table is not pinned. In the same test it was byte-identical to the table used for the bundled data.

### 4.2 Derived data

`server/scripts/build_data.py` writes five files to `data/processed`:

| File | Content |
|---|---|
| `model.json` | 305 metabolites, 339 reactions, parsed GPR trees, reaction pathway label, objective, wild-type growth |
| `genes.json` | 496 gene features (458 CDS, 38 RNA genes) with annotation, baseline expression, `iMB155` links, single-knockout growth ratio, AlphaFold hint |
| `pathways.json` | Pathway to reaction and gene lists |
| `media.json` | 84 exchange reactions with default bounds |
| `meta.json` | Counts, source list, assumptions |

Construction rules:

* **Gene identifiers.** Locus tags `JCVISYN3A_nnnn` (GenBank) and `MMSYN1_nnnn` (`iMB155`) share the number `nnnn`. The build joins on this number.
* **Pathway labels.** `iMB155` has no subsystem field. A reaction receives the most frequent functional category of its genes.
  Reactions without genes receive `Exchange`, `Biomass`, `Transport` (reaction with both extracellular and cytosolic metabolites)
  or `Non-enzymatic / pooled`. These labels are a project convention, not curated pathways.
* **mRNA copies.** The value is the `Count` column of `mRNA_counts.csv`. The sum over 455 genes is 139.24 transcripts per cell.
* **Protein copies.** Proteomics rows and CDS genes are matched by protein length (tolerance of 1 residue) and by name similarity
  (`difflib` ratio of at least 0.45, best pair first). 290 of 428 proteomics rows (68 %) were matched. This gives a measured proxy for 290 of 458 CDS genes (63 %). The abundance proxy is `signal / length` (an iBAQ-style molar proxy).
  The proxies are scaled to a total of 130,000 proteins per cell. This total is an estimate from
  0.2 g/mL protein density, a cell radius of 200 nm and an average mass of 30 kDa. It is not a measurement.
  Unmatched CDS genes receive 5 % of the smallest matched proxy.
* **Homolog hints.** UniProt has no entry for syn3A or syn1.0 proteins. For each CDS, the build compares 6-mers with all UniProt
  *M. mycoides* sequences. The best entry with a 6-mer similarity of at least 0.5 and an AlphaFold cross-reference is stored.
  398 of 458 CDS genes have a hint. The structure shown to the user is the structure of the homolog.
* **Single-knockout growth ratio.** COBRApy `single_gene_deletion` on `iMB155`.
  114 of 155 genes give a ratio below 0.01.

---

## 5. Methods

### 5.1 Flux balance analysis

The linear program is

```
maximize    v_obj
subject to  S v = 0
            l <= v <= u
```

`S` is the 305 x 339 stoichiometric matrix. `v_obj` is the flux of `EX_biomass_e`. The units are mmol/gDW/h for exchange fluxes
and 1/h for the growth rate. Wild-type growth is 0.34222 1/h. This gives a doubling time of ln(2)/0.34222 = 2.03 h.
The project did not compare this value with a measured doubling time.

Three reactions have a positive lower bound in the model: `GHMT2` (0.01), `Protein_degrad` (0.00035) and `RNA_degrad` (0.0077).
The model must carry these fluxes in all conditions. Some knockouts or media make the linear program infeasible for this reason.
The engine reports such cases as `status: "infeasible"` and treats them as non-viable.

**Gene knockout.** A knockout sets the gene to false in every GPR tree. The tree is a Boolean expression: `and` for complex subunits,
`or` for isozymes. A reaction with a false GPR receives `l = u = 0`.

**Media.** For compound `x` with exchange reaction `EX_x_e`, the uptake limit `q` sets `l = -q`. The value `q = 0` removes the compound.
Most exchange reactions have `l = -1000` in the source model. Glucose has `l = -7.4`. Glycerol has `l = -0.1934`.

**Viability.** The interface classifies a state as viable when growth is at least 1 % of wild type.
The MCS search uses a stricter rule: lethal means maximum growth of at most 1e-7 1/h, or an infeasible program.

**pFBA.** After the growth maximum `g*` is known, a second program minimises the sum of absolute fluxes
subject to `v_obj >= g*(1 - 1e-9) - 1e-12`. Each reversible reaction is split into a forward and a reverse variable.
A small deterministic weight `1 + 1e-6 * h(j)` per reaction removes ties between alternative optima.
`h(j) = ((j * 2654435761) mod 1000) / 1000`. All displayed fluxes (wild-type reference, steady state, dynamic state) are pFBA fluxes.
Without this step, equal-cost alternative flux distributions caused visible jumps and wrong comparisons.

**FVA.** For a growth fraction `f`, the engine fixes `v_obj >= f * g*` and solves two programs per reaction
(minimum and maximum flux).

### 5.2 Pathway throttle and up-regulation

`stimulate(key, m)` accepts a pathway identifier or a reaction identifier. The reference flux `v_ref` is the wild-type pFBA flux.

* **Throttle (`m < 1`).** The upper bound of each affected reaction with `v_ref > 0` becomes `m * v_ref`.
  The lower bound becomes `m * v_ref` for `v_ref < 0`. The throttle is always applied in full.
  A throttle that starves the cell gives an infeasible or non-viable result. The engine does not weaken it.
* **Up-regulation (`m > 1`).** The lower bound of the reaction is forced to `m * v_ref` (limited by the upper bound).
  If the nutrient bounds cannot support this, the engine finds the largest feasible fraction `s` of the requested excess by bisection
  (8 steps) and applies `1 + (m - 1) s`. The result reports `stimulationScale = s`.
  With default media, glucose uptake is at its bound, so any forced glycolytic increase is infeasible and `s` is close to 0.
  An increase of the glucose uptake bound makes larger values of `s` possible.

### 5.3 Machinery modules

`iMB155` covers 155 genes. The genome has 496 gene features. The other genes have no flux phenotype in FBA.
The model maps a gene to a module by its functional category:

| Module | Categories (and RNA types) | Effect of loss of capacity |
|---|---|---|
| `translation` | Translation, Ribosome biogenesis, tRNA genes, rRNA genes | Growth is zero |
| `transcription` | Transcription | Growth is zero |
| `proteostasis` | Protein export, Protein folding | Growth is zero |
| `replication` | DNA replication | The cell does not replicate its DNA, so it does not divide |
| `division` | Cell division, Chromosome segregation | The cell does not divide |

The rule "every gene of the category is required" is an assumption. It is not derived from data.
A knocked-out gene with no `iMB155` link and no module has no modelled phenotype. The engine lists such genes in `unmodeled`.

### 5.4 Coupled dynamics

The dynamic model is a dynamic-FBA scheme with expression balances. It is not the stochastic reaction-diffusion model of the source laboratory.

**State.** Cell volume `V` (relative to the initial volume), DNA content `D`, generation counter,
ATP concentration, membrane integrity `I`, and for each of the 458 CDS genes the mRNA concentration `m_i` and protein concentration `p_i`
(copies per initial volume).

**Expression balances.** For gene `i`, with growth rate `mu`:

```
dm_i/dt = a_i * phi_tx * s_i * (1 - KO_i) - (d_m + mu) * m_i
dp_i/dt = b_i * m_i * phi_tl * (1 - KO_i) - (d_p + mu) * p_i
```

* `d_m = ln2 / 5 min`. `d_p = ln2 / 24 h`.
* `phi_tx` and `phi_tl` are the capacities of the transcription and translation modules.
  A module capacity is the minimum of `p_i / p_i0` over the genes of the module, limited to 0 to 1.
* `s_i` is the stimulation factor (greater than 1 only for genes of up-regulated pathways).
* `KO_i` is 1 for a knocked-out gene.
* `a_i = m_i0 (d_m + mu_0)` and `b_i = p_i0 (d_p + mu_0) / m_i0`. This calibration makes the wild-type steady state equal to the baseline
  copy numbers. `m_i0` has a floor of 0.02. `p_i0` has a floor of 1.
* The solver updates the linear balances with the exact exponential solution over 4 sub-steps per outer step, with production frozen in each sub-step.

**Enzyme capacity.** For reaction `j` with a GPR, the relative capacity `c_j` is evaluated on the GPR tree with `p_i / p_i0`:
`and` takes the minimum over subunits, `or` takes the mean over isozymes. If `c_j < 0.999` and `v_ref,j != 0`, the reaction receives the bound
`|v| <= H |v_ref,j| c_j` with headroom `H = 3`. A limit below 1e-7 becomes 0. In dynamic mode, a gene deletion does not set `l = u = 0`.
The enzyme remains until dilution and degradation remove it. This gives a decline of growth over hours.
The steady-state function applies the knockout at once. In the dynamic model, growth falls toward the steady-state value but does not reach it in finite time. In the test for one essential metabolic gene, the growth ratio was 0.062 after 30 h of simulated time.

**Growth.** `mu = min(mu_FBA, mu_0 * phi_tl)`. The value is zero if a growth-critical module has capacity of at most 1e-3,
or if the cell has lysed.

**Cell cycle.** `dV/dt = mu V`. `D` grows with `mu` while the `replication` module has capacity above 0.5.
Division happens when `V >= 2`, `D >= 1.999` and the `division` module has capacity above 0.5. At division, `V` and `D` are both halved
and the generation counter increases. A knocked-out division gene stops division. The volume then grows without limit.
The viewport limits the drawn radius.

**Energy proxy.** The model has no adenylate pool in FBA. The engine uses a phenomenological proxy:

```
supply  = min(1, ATP_production / ATP_production_ref)      (ATP_production = sum of positive net production of atp_c over reactions)
ATP*    = 3.0 mM * (0.15 + 0.85 * supply)                  (0.15 mM when the program is infeasible)
dATP/dt = (ATP* - ATP) / 0.5 min        ADP = 4.0 mM - ATP
```

The displayed ATP/ADP ratio is `ATP / ADP`. It is not a prediction of the real ratio.

**Membrane integrity.** With `E = supply` (zero if infeasible):

```
dI/dt = 1.2 E (1 - I) - 0.8 (1 - E)^2 I          (per hour)
```

The cell is lysed when `I < 0.3`. The rate constants are not fitted.

**Phase label.** `lysed` if `I < 0.3`. Otherwise `starving` if `mu < 0.05 mu_0` and `E < 0.3` for more than 5 min,
`arrested` if `mu < 0.05 mu_0`, `stressed` if `mu < 0.7 mu_0` or `I < 0.8`, `dividing` if `V > 1.7`, and `growing` in all other cases.

### 5.5 Experiments, actors and telemetry

* An experiment holds one simulation state, one perturbation set, a parent and a creator.
* `fork` copies the state of the current experiment into a new child experiment.
* Each actor has a cursor. The actor `human` serves the web interface. An MCP client is an actor named `agent:<client name>`.
  A new agent actor starts in a new experiment that is a child of the baseline.
* An actor can advance only its own experiments. A `run` call on an experiment of another actor returns the state without advancing it.
* Each tool call produces two events (start and result). The station sends them to all WebSocket clients. An event carries the tool name,
  arguments, a summary, and the genes, reactions and pathways that the call touched.
* `pause` blocks all agent tool calls until `resume`. The block uses a thread event outside the linear-program thread.
* `fork` of an agent session creates a human-owned child of the current agent experiment.
* An optional `hypothesis` argument creates a numbered hypothesis record. The interface shows these records as a tree.

### 5.6 Minimal cut set search

**Definition.** A cut set is a set `K` of genes whose joint knockout is lethal. A minimal cut set has no lethal proper subset.
Lethality is monotone: a superset of a lethal set is lethal.

**Candidate genes.** The search excludes the single-lethal genes (114 of 155). 41 non-essential metabolic genes remain.
A set that contains a single-lethal gene cannot be minimal.

**Algorithm (lazy hitting-set enumeration).**

1. Start with `K = {}`.
2. Solve the linear program for `K`. If the result is lethal, check that all subsets `K - {g}` are non-lethal. If so, record `K`. Stop this branch.
3. If `|K|` equals the cardinality limit, stop this branch.
4. Otherwise obtain a viable flux vector `v` of minimal total absolute flux (pFBA with growth of at least 1e-3 times wild type).
5. Let `N` be the set of candidate genes that appear in the GPR of a reaction with `v != 0`, minus `K`. Branch on each `g` in `N` with `K' = K + {g}`.
6. Memoise visited sets. Skip a set that contains a recorded cut set.

**Completeness argument.** Let `C` be a minimal cut set and `K` a proper subset of `C`. `K` is not lethal, so a viable vector `v` exists.
`C` is lethal, so `v` is infeasible under `C`. Therefore `C` disables a reaction with `v != 0`, and the disabled reaction is enabled under `K`.
A gene of `C - K` occurs in the GPR of that reaction. This gene is in `N`. By induction the search reaches `C`.
The choice of `v` changes only the size of `N`, not the completeness.
Recorded sets are minimal because the search checks all subsets of one size less, and lethality is monotone.

**Result.** At cardinality 4 the search returns 41 sets of size 2, 10 of size 3 and 1 of size 4.
The search used 16,395 linear programs in 4.4 s. Brute-force enumeration of all subsets up to size 4 of the 41 candidates
returned the same 52 sets in 15.8 s. The size-4 set is `dgk, dnk, lon, gapdh` (gene symbols as given in the GenBank record).

The option `target_pathway` restricts the candidate genes to the genes of one pathway label.
It does not change the definition of lethality. Results use the default medium.

### 5.7 Lean 4 lethality certificate

**Claim.** For a knockout set, every flux vector that satisfies `S v = 0` and the knockout bounds has `v_obj <= 0`.
In the case where the linear program is infeasible, the claim holds because no such vector exists.

**Weak-duality certificate.** Let `y` be a vector of multipliers for the metabolite rows and `t >= 0` a scalar.
Define `d = t e_obj - S^T y`. For all feasible `v`:

```
t v_obj = d . v + y . (S v) = d . v <= sum_j max(d_j u_j, d_j l_j) =: B
```

If `t > 0` and `B <= 0`, then `v_obj <= 0`. If `t = 0` and `B < 0`, no feasible `v` exists (Farkas infeasibility witness).

**Exact multipliers.**

1. HiGHS solves the linear program in floating point.
2. If the optimum is zero, the code reads the optimal basis and solves `B^T y = c_B` exactly in the rationals with `python-flint`.
   Model coefficients are converted from their shortest decimal representation (`Fraction(repr(x))`), so the exact data equals the data of the JSON file.
3. If the program is infeasible, the code reads the HiGHS dual ray and rationalises it with denominators from 10^3 to 10^10
   until the exact bound `B` is negative.
4. The code computes `B` exactly in `Fraction`. A certificate is accepted only if the exact check passes.
5. A greedy pass removes multipliers while the exact bound stays valid.

If the maximum biomass flux is greater than 1e-7 the function reports "not lethal" and issues no certificate.
If the exact bound is positive, the function issues no certificate.

**Integer scaling.** Any rational flux vector can be written `v = w / (L N)` with integers `w` and `N > 0`.
`L` is the least common multiple of the denominators of all bounds in the certificate. Each used row is multiplied by the least common
multiple of its denominators. The multipliers are multiplied by a common denominator `D`. The Lean file contains only integers.

**Lean file.** `lean/Syn3a/Farkas.lean` (core Lean 4, no Mathlib) defines `dot`, `vadd`, `vsmul`, `comb`, `unit`, `bsum`,
`InBounds`, `Net`, `Cert`, `Feasible`, `reducedCost` and `check`. It proves:

* `dot_vadd`, `dot_vsmul`, `dot_comb_zero`, `dot_unit`, `dot_le_bsum`, and
* `sound : check net c = true -> Feasible net w N -> dot (unit net.n net.obj) w <= 0`.

A generated file (`lean/Certs/Cert_<hash>.lean`) lists the sparse rows, bounds and multipliers of one certificate. It states
`cert_ok : check net cert = true := by decide +kernel` and `biomass_flux_le_zero` by `sound`.
The comment block of the file names the knockout genes, the metabolite rows and the reactions (columns).
The file ends with `#print axioms`. The result is `propext`, `Classical.choice`, `Quot.sound`.

**Scope of the proof.** The generated file contains only the rows with non-zero multiplier and the columns that these rows touch,
plus the objective column. Omitted constraints only enlarge the feasible set, so the bound also holds for the full model.
The Lean kernel checks the arithmetic and the soundness proof. The following steps are outside Lean and are trusted:
the mapping from the knockout genes to the disabled reactions, the model data, and the Python extraction of the multipliers.

**Result.** 8 certificates were checked by Lean 4.36.0: 7 of the infeasibility type, 1 of the dual type
(for example the set `MMSYN1_0165, MMSYN1_0394, MMSYN1_0886`). The infeasibility certificates need up to 208 columns.
The dual certificate needed 22 columns. One check takes about 10 s.

---

## 6. Interfaces

### 6.1 REST (prefix `/api`)

| Method and path | Function |
|---|---|
| `GET /info` | Model name, counts, capabilities, Lean version |
| `GET /state` | `CellState` of the human cursor |
| `POST /perturbation` | Replace the perturbation `{knockouts, media, stimulate}`. Unknown genes give HTTP 400 |
| `POST /run` | Advance the human experiment `{minutes, dt}` |
| `POST /reset` | Reset the human experiment |
| `GET /levels` | mRNA, protein and relative protein level for all CDS genes |
| `POST /fork`, `POST /checkout`, `GET /experiments`, `GET /compare?a=&b=` | Experiment tree |
| `GET /gene/{id}`, `GET /pathway/{id}` | Inspection |
| `POST /pfba`, `POST /fva` | Steady-state utilities |
| `POST /mcs` | `{maxCardinality, targetPathway}` |
| `POST /prove` | `{genes}`; returns Lean source, status and log |
| `POST /agent/pause`, `/agent/resume`, `/agent/fork` | Agent control |
| `GET /agent/events` | Last 200 events |
| `POST /tools/{name}` | Agent tools with header `X-Agent` |

The WebSocket `/ws` sends `connection`, `experiments`, `state` and `agent` messages.

If an API key is set, the key must be sent as `Authorization: Bearer <key>` or as the query parameter `key`.
The station refuses to listen on a non-loopback address without a key.

### 6.2 MCP

Transport: Streamable HTTP at `/mcp/`, or stdio with `syn3a mcp`. The stdio server with `--station URL` forwards calls to a running station.
Without `--station` it starts its own station.

| Tool | Arguments | Result |
|---|---|---|
| `get_cell_state` | none | Sample, steady state, modules, top fluxes, pathway flux versus wild type |
| `inspect_gene` | `gene_id` | Annotation, reactions with flux, levels, knockout state, homolog link |
| `inspect_pathway` | `pathway_id` | Reactions, genes, flux versus wild type |
| `perturb_knockout` | `gene_ids`, `minutes=120`, `hypothesis?`, `parent_hypothesis?` | Steady state, trajectory of about 13 points, flux changes |
| `perturb_media` | `compound_id`, `uptake_bound`, `minutes=120`, `hypothesis?`, `parent_hypothesis?` | Same |
| `stimulate_pathway` | `pathway_or_rxn_id`, `multiplier`, `minutes=120`, `hypothesis?`, `parent_hypothesis?` | Same |
| `find_minimal_cut_sets` | `max_cardinality=3`, `target_pathway?` | Cut sets, single-essential genes, LP count, time |
| `prove_mcs_lean` | `gene_ids`, `hypothesis?`, `parent_hypothesis?` | Certificate type, Lean source, kernel verdict |
| `fork_experiment` | `label` | New experiment node |
| `compare_experiments` | `id_a`, `id_b` | Perturbation diff, growth, ATP/ADP, flux changes |
| `list_experiments` | none | All experiments |
| `note_hypothesis` | `text`, `parent?`, `status?` | Hypothesis record |

The last two tools are additions to the list in [SPEC.md](SPEC.md).
Perturbations accumulate inside the experiment of the calling actor.
The `steadyState` field of a result is the FBA fixed point. The `trajectory` field comes from the dynamic model.
For a gene knockout, the two can differ for hours of simulated time. The result carries a note that states this.

---

## 7. Web interface

* **Laboratory scene** (`src/scene`). A react-three-fiber scene with a reflective floor, a glazed wall and a bacta tank.
  About 170 to 240 instanced cells move by Brownian motion and divide by pinching. The division rate follows the growth ratio
  of the simulation. A glass console shows live values. A click on the console starts a camera flight of about 2 s.
  The flight writes the value `dock` (0 to 1) in every frame. The research console fades in as a function of `dock`. The lab canvas stops drawing at `dock = 1`.
* **Audio** (`src/audio`). A Web Audio synthesis of a piano and a violin voice in the style of a nocturne (E-flat major, 12/8),
  with a generated convolution reverb. The melodies are original. They are not a transcription. The audio starts on the first pointer event.
  The focus state applies a low-pass sweep from 20 kHz to 900 Hz. The mute control suspends the audio context.
* **Research console** (`src/os/shell`). Docks, a top bar, a telemetry panel, a timeline with the experiment tree, an agent console
  with a hypothesis tree, a command palette (Cmd/Ctrl+K), and a settings dialog for the station URL and key.
  Two themes exist: obsidian (dark) and clinical (light).
* **Panels** (`src/os/panels`). Perturbation workbench, gene browser (496 genes), pathway view, and cut-set panel with Lean result view.
* **Cell viewport** (`src/viz/cell`). GPU-instanced scene with about 7,000 enzyme complexes, 640 ribosomes, 1,100 tRNAs,
  460 membrane transporters and 214 mRNA strands, a twisted 543 kb chromosome with gene loci, and a membrane shader.
  Motion runs in the vertex shader. Selection dims all unrelated objects to glass. A clipping plane (slicer) cuts the cell.
  Three zoom levels exist: macro (telemetry rings), meso (force-layout graph of the `iMB155` network with flux particles), micro (selected gene).
  The numbers of drawn objects are stylised and do not equal the model copy numbers.
* **Protein inspector** (`src/viz/protein`). The page requests the AlphaFold record and the PDB file of the homolog from `alphafold.ebi.ac.uk`.
  The inspector draws the C-alpha trace as a tube, coloured by pLDDT. The panel states that the structure belongs to a homolog and shows the 6-mer similarity.

Development pages `apps/web/viz-preview.html` and `apps/web/panels-preview.html` render single components. The production build does not include them.

---

## 8. Installation and operation

### 8.1 Requirements

* Node.js and `pnpm`.
* `uv`. `server/pyproject.toml` requires Python `>=3.11,<3.14`. The development environment used Python 3.12.
* Lean through `elan` (optional). `lean/lean-toolchain` pins `leanprover/lean4:v4.36.0`. The development machine had this version installed already.
  The behaviour of `elan` with a missing version was not tested.
* The development machine was macOS on Apple silicon. No other platform was tested.

### 8.2 Browser mode

```bash
pnpm install
pnpm dev                       # http://localhost:5173
```

### 8.2.1 Hosted build (GitHub Pages)

The workflow `.github/workflows/pages.yml` runs the engine tests, builds the web application with `VITE_BASE=/<repository>/`,
and deploys `apps/web/dist` to GitHub Pages. The hosted page runs in browser mode only. It contains no server and no MCP endpoint.
The page loads the bundled JSON data from its own path. It requests AlphaFold structures from `alphafold.ebi.ac.uk`.

The hosted page cannot use a local station by default. The station allows only the origins `localhost` and `127.0.0.1` (CORS).
To use a local station, open the interface from `http://localhost:5173` or from the station itself.
The hosted build was tested under a sub-path with `vite preview`. It was not tested on a Windows or Linux browser.

### 8.3 Local station

```bash
cd server
uv sync
uv run syn3a serve             # http://127.0.0.1:8787 : /api, /ws, /mcp/
```

To use the station with the development server, open `http://localhost:5173/?station=http://127.0.0.1:8787`.
The settings dialog stores the URL in `localStorage` (`syn3a.station`, `syn3a.apikey`).
To serve the interface from the station, run `pnpm --filter @syn3a/web build` first. The station then serves `apps/web/dist` at `/`.

WARNING: To listen on a non-loopback address, set `--api-key` (or `SYN3A_API_KEY`). The station has no TLS.

### 8.4 Agents

```bash
uv run --project server syn3a mcp --station http://127.0.0.1:8787   # stdio proxy; the interface shows the calls
```

For HTTP clients, use the URL `http://127.0.0.1:8787/mcp/`.

### 8.5 Rebuild of the data

```bash
bash data/fetch_raw.sh
pnpm data                      # runs server/scripts/build_data.py and copies data/processed to apps/web/public/data
```

---

## 9. Verification

| Test set | Command | Count | What it covers |
|---|---|---|---|
| Engine (TypeScript) | `pnpm test` | 20 | Growth parity with COBRApy (wild type, media, knockouts); all 155 single-gene knockouts within 2e-3 of the COBRApy ratio; pFBA total flux; kinetics (steady state, division time, gradual decay, lysis, fork); stimulation semantics; canonical fluxes; bounded volume over 30 generations |
| Python | `cd server && uv run pytest` | 23 | Same parity checks in Python; MCS equals brute force up to size 3 and checks size 4; certificates (existence, rejection of a non-lethal set, Lean round-trip of 8 sets); REST, WebSocket, pause and resume, agent fork, API key, in-process MCP |

The Lean round-trip test needs the Lean toolchain and takes about 100 s.

Additional checks done by hand, without automated tests:

* MCP over Streamable HTTP and over stdio (proxy and stand-alone mode) with the MCP Python client.
* The production build, served by the station, in a browser: camera flight, console, live agent events, cut-set panel, protein inspector.
  The browser console showed no errors in this session.
* The cell viewport measured 94 to 120 frames per second at about 1280 x 800 px on one Apple-silicon laptop.
  The count of triangles was 3.6 to 5.3 million.

Not verified:

* The audio output was measured (levels, filter state, scheduling). A person did not listen to it.
* The frame rate on weaker graphics hardware.
* The Lean verification through the browser interface. The interface path was tested with canned results.
  The API path was tested with the real kernel.
* Any biological prediction against new experimental data.

---

## 10. Limits

**Model scope**

1. Only 155 genes have a flux phenotype. The module mapping for the other genes is a category-level assumption (Section 5.3).
   It treats all genes of a growth-critical category as essential.
2. FBA assumes a steady state. It has no regulation, no kinetics and no thermodynamic constraints other than the bounds of the model.
3. The model forces three maintenance fluxes. Many knockouts are lethal only because the program becomes infeasible.
   The certificate reports which case applies.
4. The default medium has unlimited uptake for most compounds. The medium is not a measured recipe.

**Dynamic model**

5. The rate constants (half-lives, headroom `H = 3`, ATP and membrane constants) are not fitted to data.
6. ATP, ADP and membrane integrity are proxies. They do not come from metabolite balances.
7. The model has one deterministic cell. It does not model noise, spatial structure or a population.
8. The protein total is an estimate (130,000 per cell). Only 290 of 458 CDS genes (63 %) have a proteomics-based value. The other genes have a low floor value.
9. The wild-type doubling time of 2.03 h is a model result. The project did not validate it.
10. Without division, the volume grows without limit (division and replication knockouts).

**Cut sets and certificates**

11. The search covers metabolic genes only (41 candidates) in the default medium. It does not cover machinery genes.
12. The search is exact for the model. A conclusion about the real cell needs experimental support.
13. Lean checks the arithmetic and the soundness of the weak-duality argument. The gene-to-reaction mapping and the exact-multiplier
    extraction are outside the proof. The Lean theorem is stated for integer-scaled fluxes. This is equivalent to the rational statement.
14. The proof uses the axioms `propext`, `Classical.choice` and `Quot.sound`.

**Structures and visualisation**

15. AlphaFold structures belong to *M. mycoides* homologs (6-mer similarity of at least 0.5). A low similarity means a weak link to the syn3A protein.
    The inspector needs a network connection to `alphafold.ebi.ac.uk`.
16. The cell viewport shows stylised counts. The viewport does not show real positions or real copy numbers.
17. Object picking ignores the deformation of a dividing cell.
18. The time ruler of the timeline cannot seek, because the backend has no seek function.

**Service**

19. The station keeps all state in memory. A restart removes experiments. The station has one human cursor.
20. API-key authentication is a single shared bearer token. There is no TLS, no rate limit and no user separation.
    CORS allows only origins `localhost` and `127.0.0.1`.
21. MCS search and Lean verification run in the request thread. A long request blocks other linear-program work.
22. Browser mode has no MCS search and no Lean verification.

---

## 11. Repository layout

```
SPEC.md                    original requirements
data/
  raw/                     third-party source files (see THIRD_PARTY.md)
  fetch_raw.sh, raw.sha256 download script and checksums of the source files
  processed/               bundled JSON data
packages/engine/           TypeScript engine and its tests (vitest)
  src/{fba,engine,kinetics,gpr,types}.ts
apps/web/                  front end (Vite)
  src/backend/             Backend interface, worker, BrowserBackend, RemoteBackend
  src/{scene,audio,os,viz}/
  public/data/             copy of data/processed
.github/workflows/pages.yml  build and deploy to GitHub Pages
server/                    local station (uv project)
  syn3a/{fba,engine,kinetics,mcs,certificate,station,api,mcp_server,cli,data}.py
  scripts/build_data.py
  tests/
lean/                      Lean 4 project: Syn3a/Farkas.lean, Certs/ (generated certificates are not tracked)
LICENSE, THIRD_PARTY.md    licence of the code; terms and removal notice for the third-party data
```

---

## 12. Licence, attribution and references

The original source code and documentation are published under the MIT licence ([LICENSE](LICENSE)).

The repository includes third-party data in `data/raw`, and values derived from it in `data/processed`.
The MIT licence does not cover this data. [THIRD_PARTY.md](THIRD_PARTY.md) lists the origin and the terms of each file.
The upstream repository `Luthey-Schulten-Lab/Minimal_Cell` has no licence file. For this reason, the terms of the model, annotation,
transcript and proteomics files are unclear.

If an owner of the data objects to its presence, the repository owner removes the affected files on request.
To make a request, open an issue in this repository or contact `sparklesviii23` through GitHub.

References:

* Breuer M, Earnest TM, Merryman C, et al. Essential metabolism for a minimal cell. *eLife* 2019;8:e36842.
* Hutchison CA, Chuang RY, Noskov VN, et al. Design and synthesis of a minimal bacterial genome. *Science* 2016;351(6280):aad6253.
* Huangfu Q, Hall JAJ. Parallelizing the dual revised simplex method. *Math. Program. Comput.* 2018;10:119-142 (HiGHS).
* Ebrahim A, Lerman JA, Palsson BO, Hyduke DR. COBRApy: COnstraints-Based Reconstruction and Analysis for Python. *BMC Syst. Biol.* 2013;7:74.
* Klamt S, Gilles ED. Minimal cut sets in biochemical reaction networks. *Bioinformatics* 2004;20(2):226-234.
* Haus UU, Klamt S, Stephen T. Computing knock-out strategies in metabolic networks. *J. Comput. Biol.* 2008;15(3):259-268.

The reference list was written from memory and was not checked against a bibliographic database.
