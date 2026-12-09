# SYN3A-OS — Interactive Whole-Cell Research Station for JCVI-syn3A (project specification)

## 1. Vision & Core Identity
**SYN3A-OS**: a scientifically grounded, agent-routable whole-cell simulation and formal verification platform for **JCVI-syn3A** (~493-gene minimal synthetic bacterium, 543 kb genome, `iMB155` metabolic network). NOT a toy or game: a real computational-biology research station in a serene, cinematic spatial interface. Human researchers and external AI agents can perturb the cell (gene knockouts, media/compound additions, pathway stimulation), observe real-time multi-scale responses, discover exact 2-, 3-, 4-gene Minimal Cut Sets (synthetic lethality), and generate machine-checked **Lean 4** proofs.

## 2. User Experience & Spatial Flow

### A. 3D Minimalist Lab Room (entry scene) — React Three Fiber / Three.js
- Serene all-white architectural lab (matte white floor with subtle reflections, clean indirect studio lighting, minimal geometry).
- **Bacta Tank** centerpiece: large cylindrical glass bioreactor filled with gently illuminated liquid (subtle volumetric caustics, rising micro-bubbles, soft refraction) containing a living population of suspended JCVI-syn3A cells drifting and dividing.
- **Audio (Web Audio API)**: gentle expressive violin-and-piano piece evoking a Chopin Nocturne. On entering the console the audio low-passes into a calm focus state. Always-accessible audio/mute control.
- **Tank Console & camera transition**: sleek glass-and-aluminum research display mounted to the tank. Clicking it triggers a smooth damped camera fly-in that docks into the full-screen **Research OS** with zero hard cuts.

### B. Stark-Lab Research OS (UI & dual theme)
- Dedicated scientific OS: central 3D spatial viewport surrounded by modular collapsible HUD panels, global command palette (`Cmd+K`), experiment timeline/forking bar, live agent telemetry console.
- *Obsidian Holographic* (default on dock): deep translucent obsidian glass, razor-sharp geometric borders, luminous cyan/amber/emerald telemetry, monospace numerics.
- *Clinical Lab-Glass* (1-click toggle): ultra-clean frosted white glass and slate typography matching the physical white lab.

### C. Hybrid "Holographic Cryo-ET" Cell Visualizer (center viewport)
Dense Goodsell/cryo-ET molecular crowd + Stark-style holographic schematic via Focus-and-Context:
1. **Packed molecular reality (context)**: ~400 nm spherical cell with realistic crowding via GPU InstancedMesh + custom shaders: lipid bilayer with transmembrane transporters, tangled 543 kb circular DNA nucleoid, hundreds of ribosomes, mRNA/tRNA clouds, soluble enzyme complexes in soft translucent matte cryo-ET tones.
2. **Holographic telemetry overlay (focus)**:
   - *Focus isolation*: selecting any gene/protein/metabolite/pathway dims the crowd to ~15% translucent glass while illuminating the active DNA locus, mRNA transcripts, translating ribosomes, enzyme nodes, glowing metabolic flux highways.
   - *Interactive optical slicer*: draggable 3D tomographic clipping plane to peel open the membrane and slice through the cytoplasm.
   - *Semantic multi-scale zoom*: **Macro** whole cell with outer holographic telemetry rings (ATP/ADP, growth rate, doubling time, membrane integrity, viability state) and morphological response (healthy growth/division vs starvation/arrest/lysis). **Meso** 3D metabolic circuit (`iMB155` pathways) and active transcription/translation chains. **Micro** click any of the ~493 genes/proteins to inspect real annotations, copy number, reaction flux, and its 3D folded structure fetched from AlphaFold DB (Mol* or lightweight ribbon renderer).

## 3. Real Scientific & Mathematical Engine
Ground in real JCVI-syn3A data (`iMB155` from Breuer et al. 2019, NCBI/SynWiki annotations, AlphaFold DB, kinetic parameters informed by Luthey-Schulten et al.).
1. **Exact metabolic solver (FBA/pFBA/FVA)** on the real `iMB155` stoichiometric matrix `S·v = 0` with GPR rules and uptake bounds. Instant response to gene knockouts, media changes, enzyme inhibition, pathway stimulation.
2. **Coupled whole-cell kinetic & expression dynamics**: time-stepped state engine coupled to FBA fluxes tracking ATP/GTP pools, precursors, mRNA transcription, ribosome occupancy, protein copy numbers, cell volume, division/death over simulated minutes. Drives the 3D visualizer in real time (e.g. knocking out an essential lipid gene visibly stalls membrane growth and triggers stress; adding glucose accelerates ATP turnover and flux particles).
3. **MCS discovery & Lean 4 verification**: exact solver for 2-, 3-, 4-gene lethal combinations; **Lean 4 proof pipeline** emitting a replayable certificate (Farkas dual infeasibility witness) proving that knocking out a gene set forces maximum biomass flux to 0.

## 4. Dual Deployment & Agent-Routable Protocol
- **Browser-native (public web)**: `iMB155` FBA in a Web Worker via WASM HiGHS (`highs`) + browser kinetic solver — real simulations with zero setup. Heavy MCS + Lean route to a local backend / remote worker.
- **Local research station**: Python FastAPI + COBRApy/SciPy + Lean 4 verifier + MCP server, synced to the frontend over WebSockets.
- **MCP server** (stdio + Streamable HTTP with API keys) + REST/WebSocket: `get_cell_state()`, `inspect_gene(gene_id)`, `inspect_pathway(pathway_id)`, `perturb_knockout(gene_ids)`, `perturb_media(compound_id, uptake_bound)`, `stimulate_pathway(pathway_or_rxn_id, multiplier)`, `find_minimal_cut_sets(max_cardinality, target_pathway?)`, `prove_mcs_lean(gene_ids)`, `fork_experiment(label)`, `compare_experiments(id_a, id_b)`.
- **Live agent telemetry**: when an external AI agent runs experiments via MCP/API the OS highlights the active probes in the 3D cell, logs the agent's hypothesis tree in a side console, and lets a human pause, inspect, or fork the agent's session at any moment.

## 5. Phases
1. Spatial shell & data foundation. 2. Real metabolic & kinetic simulation with timeline/forking. 3. Hybrid holographic cryo-ET renderer. 4. Formal math (MCS + Lean 4) & agent routing.
