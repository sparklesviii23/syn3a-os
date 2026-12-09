"""MCP server exposing every research capability as an agent tool (stdio and Streamable HTTP).

`call(actor, name, args)` is injected: in-process (station) or HTTP proxy to a running station."""
from __future__ import annotations

from typing import Any, Awaitable, Callable

from mcp.server.mcpserver import Context, MCPServer

Call = Callable[[str, str, dict], Awaitable[Any]]

INSTRUCTIONS = (
    "SYN3A-OS: whole-cell model of the minimal bacterium JCVI-syn3A (iMB155 flux-balance model + coarse kinetic/expression dynamics). "
    "Perturbations accumulate within your own experiment; use fork_experiment to branch. Gene ids: MMSYN1_xxxx, JCVISYN3A_xxxx or symbols. "
    "Only the 155 iMB155 metabolic genes have an FBA phenotype; other genes map to coarse machinery modules (see steadyState.unmodeled). "
    "Optionally pass `hypothesis` (and `parent_hypothesis`) to log your reasoning in the researcher's live hypothesis tree."
)


def actor_of(ctx: Context | None) -> str:
    try:
        info = ctx.session.client_params.client_info  # type: ignore[union-attr]
        return f"agent:{info.name}"
    except Exception:
        return "agent"


def build_mcp(call: Call, name: str = "syn3a-os") -> MCPServer:
    mcp = MCPServer(name, instructions=INSTRUCTIONS)

    @mcp.tool()
    async def get_cell_state(ctx: Context) -> dict:
        """Full cell summary for your current experiment: growth rate, ATP/ADP, volume, membrane integrity, phase, FBA steady state, machinery modules, top fluxes, per-pathway flux vs wild type."""
        return await call(actor_of(ctx), "get_cell_state", {})

    @mcp.tool()
    async def inspect_gene(gene_id: str, ctx: Context) -> dict:
        """Annotation, GPR-linked reactions with flux, copy numbers, knockout status, single-knockout growth ratio and AlphaFold homolog link for one gene (MMSYN1_xxxx, JCVISYN3A_xxxx or symbol)."""
        return await call(actor_of(ctx), "inspect_gene", {"gene_id": gene_id})

    @mcp.tool()
    async def inspect_pathway(pathway_id: str, ctx: Context) -> dict:
        """Reactions, genes and flux (current vs wild type) of a pathway (id or name, e.g. 'glucose-transport-catabolism')."""
        return await call(actor_of(ctx), "inspect_pathway", {"pathway_id": pathway_id})

    @mcp.tool()
    async def perturb_knockout(gene_ids: list[str], minutes: float = 120, hypothesis: str | None = None,
                               parent_hypothesis: str | None = None, ctx: Context = None) -> dict:  # type: ignore[assignment]
        """Knock out 1..N genes (added to your experiment) and recompute the FBA steady state plus a dynamic trajectory over `minutes` of simulated time."""
        return await call(actor_of(ctx), "perturb_knockout", {"gene_ids": gene_ids, "minutes": minutes, "hypothesis": hypothesis, "parent_hypothesis": parent_hypothesis})

    @mcp.tool()
    async def perturb_media(compound_id: str, uptake_bound: float, minutes: float = 120, hypothesis: str | None = None,
                            parent_hypothesis: str | None = None, ctx: Context = None) -> dict:  # type: ignore[assignment]
        """Set the maximal uptake rate (mmol/gDW/h; 0 = depleted) of an external compound, e.g. compound_id='glc__D'."""
        return await call(actor_of(ctx), "perturb_media", {"compound_id": compound_id, "uptake_bound": uptake_bound, "minutes": minutes, "hypothesis": hypothesis, "parent_hypothesis": parent_hypothesis})

    @mcp.tool()
    async def stimulate_pathway(pathway_or_rxn_id: str, multiplier: float, minutes: float = 120, hypothesis: str | None = None,
                                parent_hypothesis: str | None = None, ctx: Context = None) -> dict:  # type: ignore[assignment]
        """Up-regulate (>1) or throttle (<1) a pathway or reaction relative to its wild-type flux; also scales expression of its genes."""
        return await call(actor_of(ctx), "stimulate_pathway", {"pathway_or_rxn_id": pathway_or_rxn_id, "multiplier": multiplier, "minutes": minutes, "hypothesis": hypothesis, "parent_hypothesis": parent_hypothesis})

    @mcp.tool()
    async def find_minimal_cut_sets(max_cardinality: int = 3, target_pathway: str | None = None, ctx: Context = None) -> dict:  # type: ignore[assignment]
        """Exact enumeration of minimal synthetic-lethal gene sets of size 2..max_cardinality (<=4 recommended) among non-essential iMB155 genes; optionally restrict candidates to one pathway's genes."""
        return await call(actor_of(ctx), "find_minimal_cut_sets", {"max_cardinality": max_cardinality, "target_pathway": target_pathway})

    @mcp.tool()
    async def prove_mcs_lean(gene_ids: list[str], hypothesis: str | None = None, parent_hypothesis: str | None = None, ctx: Context = None) -> dict:  # type: ignore[assignment]
        """Emit an exact Farkas/dual certificate that knocking out these genes forces biomass flux <= 0 and have the Lean 4 kernel check it. Returns the Lean source and verification status."""
        return await call(actor_of(ctx), "prove_mcs_lean", {"gene_ids": gene_ids, "hypothesis": hypothesis, "parent_hypothesis": parent_hypothesis})

    @mcp.tool()
    async def fork_experiment(label: str, ctx: Context = None) -> dict:  # type: ignore[assignment]
        """Branch your current experiment (state, perturbation and dynamics are copied) and continue in the new branch."""
        return await call(actor_of(ctx), "fork_experiment", {"label": label})

    @mcp.tool()
    async def compare_experiments(id_a: str, id_b: str, ctx: Context = None) -> dict:  # type: ignore[assignment]
        """Diff two experiments: perturbations, growth, ATP/ADP, phase and the largest flux changes."""
        return await call(actor_of(ctx), "compare_experiments", {"id_a": id_a, "id_b": id_b})

    @mcp.tool()
    async def list_experiments(ctx: Context = None) -> list:  # type: ignore[assignment]
        """List all experiments (id, parent, label, creator, growth ratio, phase)."""
        return await call(actor_of(ctx), "list_experiments", {})

    @mcp.tool()
    async def note_hypothesis(text: str, parent: str | None = None, status: str | None = None, ctx: Context = None) -> dict:  # type: ignore[assignment]
        """Log a hypothesis (status open|supported|refuted) in the researcher's live hypothesis tree."""
        return await call(actor_of(ctx), "note_hypothesis", {"text": text, "parent": parent, "status": status})

    return mcp
