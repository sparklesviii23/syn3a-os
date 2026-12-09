"""The research station: experiment tree, per-actor cursors, agent telemetry, tool implementations.
All compute methods are synchronous; the API layer serialises them on a single worker thread."""
from __future__ import annotations

import copy
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable

import numpy as np

from .certificate import lean_available, prove_mcs_lean
from .data import Bundle
from .engine import Engine, empty_perturbation, gpr_string, module_of_gene
from .kinetics import WholeCellSim
from .mcs import find_minimal_cut_sets

HUMAN = "human"


@dataclass
class Experiment:
    id: str
    parent: str | None
    label: str
    created_by: str
    sim: WholeCellSim


class Station:
    def __init__(self, bundle: Bundle | None = None):
        self.bundle = bundle or Bundle.load()
        self.eng = Engine(self.bundle)
        self.exps: dict[str, Experiment] = {}
        self.cursors: dict[str, str] = {}
        self._n = 0
        self._hyp = 0
        self.subscribers: list[Callable[[dict], None]] = []
        self.paused = threading.Event()
        self.paused.set()  # set = running
        self.pause_flag = False
        self.events: list[dict] = []
        base = self._new_exp("baseline", None, HUMAN, WholeCellSim(self.eng))
        self.cursors[HUMAN] = base
        self.mcs_cache: dict[tuple, dict] = {}

    # ------------------------------------------------------------------ plumbing
    def subscribe(self, cb):
        self.subscribers.append(cb)
        return lambda: self.subscribers.remove(cb) if cb in self.subscribers else None

    def _push(self, msg: dict):
        for cb in list(self.subscribers):
            try:
                cb(msg)
            except Exception:
                pass

    def _new_exp(self, label, parent, by, sim) -> str:
        self._n += 1
        eid = f"exp{self._n}"
        self.exps[eid] = Experiment(eid, parent, label, by, sim)
        return eid

    def cursor(self, actor: str) -> Experiment:
        if actor not in self.cursors:
            base = next(iter(self.exps))  # agents start from the baseline experiment
            sim = self.exps[base].sim.fork()
            sim.reset()
            sim.set_perturbation(empty_perturbation())
            self.cursors[actor] = self._new_exp(f"{actor} session", base, actor, sim)
            self._push({"type": "experiments", "nodes": self.list_experiments()})
        return self.exps[self.cursors[actor]]

    def node(self, eid: str) -> dict:
        e = self.exps[eid]
        s = e.sim.samples[-1] if e.sim.samples else None
        return {"id": e.id, "parent": e.parent, "label": e.label, "createdBy": e.created_by, "t": e.sim.state["t"],
                "perturbation": copy.deepcopy(e.sim.perturbation), "growthRatio": s["muRatio"] if s else 1.0,
                "phase": s["phase"] if s else "growing"}

    def list_experiments(self) -> list[dict]:
        return [self.node(i) for i in self.exps]

    def info(self) -> dict:
        m = self.bundle.model
        return {"kind": "remote", "model": m["id"],
                "counts": {"reactions": len(m["reactions"]), "metabolites": len(m["metabolites"]),
                           "imb155Genes": len(m["genes"]), "genes": len(self.bundle.genes)},
                "wtGrowthPerH": self.eng.ref_growth,
                "capabilities": {"mcs": True, "lean": lean_available() is not None, "agents": True},
                "leanVersion": lean_available()}

    # ------------------------------------------------------------------ cell state
    def cell_state(self, eid: str) -> dict:
        e = self.exps[eid]
        sim = e.sim
        if not sim.samples:
            sim.step(1 / 60)
        eng = self.eng
        st = eng.steady(sim.perturbation, include_fluxes=False)
        pw = {}
        for pid, idx in eng.pathway_rx.items():
            pw[pid] = {"flux": float(np.abs(sim.last_flux[idx]).sum()), "ref": eng.ref_pathway_flux[pid]}
        sample = sim.samples[-1]
        return {
            "experimentId": eid, "label": e.label, "t": sim.state["t"],
            "perturbation": copy.deepcopy(sim.perturbation), "sample": sample,
            "steady": {k: st[k] for k in ("status", "growth", "growthRatio", "doublingTimeH", "viable", "blockedModules",
                                          "atpSupplyRatio", "disabledReactions", "unmodeled")},
            "fluxes": sim.fluxes(), "pathwayFlux": pw, "modules": sim.module_status(),
            "totalProtein": sample["totalProtein"],
        }

    def levels(self, eid: str) -> dict:
        sim = self.exps[eid].sim
        V = sim.state["V"]
        return {"locus": [g["locus"] for g in sim.kg], "mrna": (sim.state["m"] * V).tolist(),
                "protein": (sim.state["p"] * V).tolist(), "rel": sim.rel_vec().tolist()}

    # ------------------------------------------------------------------ human-facing operations
    def set_perturbation(self, actor: str, p: dict) -> dict:
        e = self.cursor(actor)
        e.sim.set_perturbation(p)
        return self.cell_state(e.id)

    def run(self, actor: str, minutes: float, dt: float = 1.0) -> dict:
        e = self.cursor(actor)
        if e.created_by == actor:
            e.sim.run(minutes, dt)
        return self.cell_state(e.id)

    def reset(self, actor: str) -> dict:
        e = self.cursor(actor)
        if e.created_by == actor:
            e.sim.reset()
        return self.cell_state(e.id)

    def fork(self, actor: str, label: str, source: str | None = None) -> dict:
        cur = self.exps[source] if source else self.cursor(actor)
        sim = cur.sim.fork()
        eid = self._new_exp(label, cur.id, actor, sim)
        self.cursors[actor] = eid
        self._push({"type": "experiments", "nodes": self.list_experiments()})
        return self.node(eid)

    def checkout(self, actor: str, eid: str) -> dict:
        if eid not in self.exps:
            raise KeyError(f"unknown experiment {eid}")
        self.cursors[actor] = eid
        return self.cell_state(eid)

    def compare(self, a: str, b: str) -> dict:
        A, B = self.exps[a], self.exps[b]
        pa, pb = A.sim.perturbation, B.sim.perturbation
        ka, kb = set(pa["knockouts"]), set(pb["knockouts"])
        dm = lambda x, y: {k: [x.get(k), y.get(k)] for k in set(x) | set(y) if x.get(k) != y.get(k)}
        fa, fb = A.sim.fluxes(), B.sim.fluxes()
        changes = sorted(({"rxn": r, "a": fa.get(r, 0.0), "b": fb.get(r, 0.0), "delta": fb.get(r, 0.0) - fa.get(r, 0.0)}
                          for r in set(fa) | set(fb)), key=lambda c: -abs(c["delta"]))[:15]
        sa = A.sim.samples[-1] if A.sim.samples else None
        sb = B.sim.samples[-1] if B.sim.samples else None
        return {"a": a, "b": b,
                "perturbationDiff": {"knockouts": {"onlyA": sorted(ka - kb), "onlyB": sorted(kb - ka)},
                                     "media": dm(pa["media"], pb["media"]), "stimulate": dm(pa["stimulate"], pb["stimulate"])},
                "growth": [sa["mu"] if sa else 0, sb["mu"] if sb else 0],
                "atpAdp": [sa["atpAdp"] if sa else 0, sb["atpAdp"] if sb else 0],
                "phase": [sa["phase"] if sa else "", sb["phase"] if sb else ""], "topFluxChanges": changes}

    def inspect_gene(self, actor: str, gid: str) -> dict:
        eng = self.eng
        g = eng.resolve_gene(gid)
        if g is None:
            raise ValueError(f"unknown gene {gid}")
        e = self.cursor(actor)
        sim = e.sim
        fl = sim.fluxes()
        rest = {k: v for k, v in g.items() if k != "sequence"}
        rest["sequenceLength"] = len(g["sequence"]) if g.get("sequence") else 0
        af = g.get("alphafold")
        return {
            "gene": rest,
            "knockedOut": any((eng.resolve_gene(k) or {}).get("mm") == g["mm"] for k in sim.perturbation["knockouts"]),
            "module": module_of_gene(g), "level": sim.gene_level(g["mm"]),
            "reactions": [{"id": rid, "name": eng.rx[eng.rxn_index[rid]]["name"], "flux": fl.get(rid, 0.0),
                           "refFlux": float(eng.ref_v[eng.rxn_index[rid]]), "pathway": eng.rx[eng.rxn_index[rid]]["pathway"],
                           "gpr": gpr_string(eng.rx[eng.rxn_index[rid]]["gpr"])} for rid in g["reactions"]],
            "singleKnockoutGrowthRatio": g["fba_growth_ratio"],
            "alphafold": ({**af, "entryUrl": f"https://alphafold.ebi.ac.uk/entry/{af['uniprot']}",
                           "apiUrl": f"https://alphafold.ebi.ac.uk/api/prediction/{af['uniprot']}"} if af else None),
        }

    def inspect_pathway(self, actor: str, pid: str) -> dict:
        eng = self.eng
        key = pid.lower()
        p = next((x for x in eng.pathways if x["id"] == key or x["name"].lower() == key), None)
        if p is None:
            raise ValueError(f"unknown pathway {pid}")
        fl = self.cursor(actor).sim.fluxes()
        rx = [{"id": r, "name": eng.rx[eng.rxn_index[r]]["name"], "flux": fl.get(r, 0.0),
               "refFlux": float(eng.ref_v[eng.rxn_index[r]]), "genes": eng.rx[eng.rxn_index[r]]["genes"]} for r in p["reactions"]]
        return {"id": p["id"], "name": p["name"], "reactions": rx, "genes": p["genes"],
                "totalFlux": sum(abs(r["flux"]) for r in rx), "refTotalFlux": eng.ref_pathway_flux[p["id"]]}

    def pfba(self, p: dict) -> dict:
        r = self.eng.pfba(p)
        return {"growth": r["growth"], "fluxes": r["fluxes"]}

    def fva(self, p: dict, frac: float = 0.9, rxns: list[str] | None = None) -> dict:
        return self.eng.fva(p, frac, rxns)

    def find_mcs(self, max_card: int, target: str | None = None, progress=None) -> dict:
        key = (max_card, target)
        if key not in self.mcs_cache:
            self.mcs_cache[key] = find_minimal_cut_sets(self.eng, max_card, target, progress=progress)
        res = dict(self.mcs_cache[key])
        res["sets"] = [{**s, "loci": [self.eng.gene_by_mm[g]["locus"] for g in s["genes"]],
                        "symbols": [self.eng.gene_by_mm[g]["symbol"] for g in s["genes"]]} for s in res["sets"]]
        return res

    def prove(self, genes: list[str]) -> dict:
        return prove_mcs_lean(self.eng, genes)

    # ------------------------------------------------------------------ agent telemetry
    def emit(self, actor: str, tool: str, args: Any, summary: str, **kw) -> dict:
        ev = {"id": uuid.uuid4().hex[:10], "ts": time.time() * 1000, "agent": actor, "tool": tool, "args": args,
              "summary": summary, "paused": self.pause_flag, **{k: v for k, v in kw.items() if v is not None}}
        self.events.append(ev)
        self.events = self.events[-1000:]
        self._push({"type": "agent", "event": ev})
        return ev

    def pause_agents(self):
        self.pause_flag = True
        self.paused.clear()
        self.emit("human", "pause", {}, "agent sessions paused by human")

    def resume_agents(self):
        self.pause_flag = False
        self.paused.set()
        self.emit("human", "resume", {}, "agent sessions resumed")

    def fork_agent(self, agent: str | None = None) -> dict:
        actor = agent or next((a for a in self.cursors if a != HUMAN), None)
        if actor is None:
            raise ValueError("no agent session to fork")
        cur = self.exps[self.cursors[actor]]
        node = self.fork(HUMAN, f"human fork of {actor} @ {cur.id}", source=cur.id)
        self.emit("human", "fork", {"agent": actor}, f"forked {actor}'s experiment {cur.id} -> {node['id']}", experimentId=node["id"])
        return node

    def new_hypothesis(self, text: str, parent: str | None, status: str | None = None) -> dict:
        self._hyp += 1
        return {"id": f"h{self._hyp}", "parent": parent, "text": text, "status": status or "open"}

    # ------------------------------------------------------------------ agent tool implementations
    def _trajectory(self, sim: WholeCellSim, minutes: float) -> list[dict]:
        dt = 5.0 if minutes >= 60 else 1.0
        samples = sim.run(minutes, dt)
        step = max(1, len(samples) // 12)
        keep = ["t", "mu", "muRatio", "volume", "atpAdp", "atpSupplyRatio", "integrity", "generation", "phase"]
        return [{k: s[k] for k in keep} for s in samples[::step]] + ([{k: samples[-1][k] for k in keep}] if samples and (len(samples) - 1) % step else [])

    def _perturb_result(self, e: Experiment, minutes: float) -> dict:
        sim = e.sim
        traj = self._trajectory(sim, minutes) if minutes > 0 else []
        st = self.eng.steady(sim.perturbation, include_fluxes=False)
        fl = sim.fluxes()
        changes = sorted(({"rxn": r, "flux": fl.get(r, 0.0), "wt": float(self.eng.ref_v[j]), "delta": fl.get(r, 0.0) - float(self.eng.ref_v[j])}
                          for r, j in self.eng.rxn_index.items() if abs(fl.get(r, 0.0) - self.eng.ref_v[j]) > 1e-6), key=lambda c: -abs(c["delta"]))[:10]
        last = sim.samples[-1]
        return {"experimentId": e.id, "perturbation": copy.deepcopy(sim.perturbation),
                "steadyState": {k: st[k] for k in ("status", "growth", "growthRatio", "doublingTimeH", "viable", "blockedModules",
                                                  "atpSupplyRatio", "disabledReactions", "unmodeled")},
                "trajectory": traj, "final": {k: last[k] for k in ("t", "mu", "muRatio", "atpAdp", "integrity", "phase", "volume")},
                "topFluxChanges": changes,
                "note": "steadyState = FBA fixed point (GPR knockout applied instantly); trajectory = dynamic model where a deleted gene's enzyme decays by dilution/degradation"}

    def tool(self, actor: str, name: str, args: dict) -> Any:
        """execute an agent tool call (blocking while agents are paused)"""
        self.paused.wait()
        e = self.cursor(actor)
        hyp = None
        if args.get("hypothesis"):
            hyp = self.new_hypothesis(args["hypothesis"], args.get("parent_hypothesis"))
        clean = {k: v for k, v in args.items() if k not in ("hypothesis", "parent_hypothesis")}
        fn = getattr(self, f"_tool_{name}", None)
        if fn is None:
            raise ValueError(f"unknown tool {name}")
        self.emit(actor, name, clean, f"{name} started", experimentId=e.id, hypothesis=hyp)
        t0 = time.time()
        result, meta = fn(actor, e, clean)
        meta.setdefault("experimentId", self.cursors[actor])
        self.emit(actor, name, clean, meta.pop("summary", f"{name} done") + f" ({time.time() - t0:.1f}s)", hypothesis=hyp, **meta)
        if self.cursors.get(HUMAN) == self.cursors[actor]:
            self._push({"type": "state", "state": self.cell_state(self.cursors[actor])})
        self._push({"type": "experiments", "nodes": self.list_experiments()})
        if hyp:
            result = {**result, "hypothesisId": hyp["id"]} if isinstance(result, dict) else result
        return result

    def _tool_get_cell_state(self, actor, e, a):
        cs = self.cell_state(e.id)
        top = sorted(cs["fluxes"].items(), key=lambda kv: -abs(kv[1]))[:15]
        return ({**{k: cs[k] for k in ("experimentId", "label", "t", "perturbation", "sample", "steady", "modules", "totalProtein")},
                 "topFluxes": top,
                 "pathwayFlux": {k: v for k, v in cs["pathwayFlux"].items() if v["ref"] > 0},
                 "wildTypeGrowthPerH": self.eng.ref_growth},
                {"summary": f"cell state: {cs['sample']['phase']}, mu={cs['sample']['mu']:.3f}/h"})

    def _tool_inspect_gene(self, actor, e, a):
        r = self.inspect_gene(actor, a["gene_id"])
        return r, {"summary": f"inspected {r['gene']['symbol'] or r['gene']['locus']}", "genes": [r["gene"]["mm"]],
                   "reactions": [x["id"] for x in r["reactions"]]}

    def _tool_inspect_pathway(self, actor, e, a):
        r = self.inspect_pathway(actor, a["pathway_id"])
        return r, {"summary": f"inspected pathway {r['name']}", "pathways": [r["id"]], "genes": r["genes"][:40]}

    def _tool_perturb_knockout(self, actor, e, a):
        ids = a["gene_ids"]
        mm, genes, unknown = self.eng.resolve_knockouts(ids)
        if unknown:
            raise ValueError(f"unknown gene(s): {', '.join(unknown)}")
        p = copy.deepcopy(e.sim.perturbation)
        p["knockouts"] = sorted(set(p["knockouts"]) | mm)
        e.sim.set_perturbation(p)
        res = self._perturb_result(e, float(a.get("minutes", 120)))
        return res, {"summary": f"knocked out {', '.join(g['symbol'] or g['locus'] for g in genes)}: growth {res['steadyState']['growthRatio']:.0%} of WT",
                     "genes": sorted(mm), "reactions": res["steadyState"]["disabledReactions"][:30]}

    def _tool_perturb_media(self, actor, e, a):
        p = copy.deepcopy(e.sim.perturbation)
        if self.eng.exchange_for(a["compound_id"]) is None:
            raise ValueError(f"no exchange reaction for compound {a['compound_id']}")
        p["media"][a["compound_id"]] = float(a["uptake_bound"])
        e.sim.set_perturbation(p)
        res = self._perturb_result(e, float(a.get("minutes", 120)))
        j = self.eng.exchange_for(a["compound_id"])
        return res, {"summary": f"{a['compound_id']} uptake <= {a['uptake_bound']}: growth {res['steadyState']['growthRatio']:.0%} of WT",
                     "reactions": [self.eng.rx[j]["id"]]}

    def _tool_stimulate_pathway(self, actor, e, a):
        key = a["pathway_or_rxn_id"]
        if not self.eng.resolve_target(key):
            raise ValueError(f"unknown pathway or reaction {key}")
        p = copy.deepcopy(e.sim.perturbation)
        p["stimulate"][key] = float(a["multiplier"])
        e.sim.set_perturbation(p)
        res = self._perturb_result(e, float(a.get("minutes", 120)))
        pw = next((x["id"] for x in self.eng.pathways if x["id"] == key.lower() or x["name"].lower() == key.lower()), None)
        return res, {"summary": f"stimulated {key} x{a['multiplier']}: growth {res['steadyState']['growthRatio']:.0%} of WT",
                     "pathways": [pw] if pw else None, "reactions": [key] if not pw else None}

    def _tool_find_minimal_cut_sets(self, actor, e, a):
        k = int(a.get("max_cardinality", 3))
        r = self.find_mcs(k, a.get("target_pathway"))
        sets = [s for s in r["sets"]]
        genes = sorted({g for s in sets[:10] for g in s["genes"]})
        return ({**r, "sets": sets}, {"summary": f"{len(sets)} minimal cut sets (<= {k} genes), {len(r['singleEssential'])} single-essential genes", "genes": genes})

    def _tool_prove_mcs_lean(self, actor, e, a):
        r = self.prove(a["gene_ids"])
        return r, {"summary": f"Lean certificate: {r['certificate']}, verified={r['verified']}", "genes": r["genes"]}

    def _tool_fork_experiment(self, actor, e, a):
        node = self.fork(actor, a["label"])
        return node, {"summary": f"forked -> {node['id']} '{a['label']}'", "experimentId": node["id"]}

    def _tool_compare_experiments(self, actor, e, a):
        r = self.compare(a["id_a"], a["id_b"])
        return r, {"summary": f"compared {a['id_a']} vs {a['id_b']}"}

    def _tool_list_experiments(self, actor, e, a):
        return self.list_experiments(), {"summary": "listed experiments"}

    def _tool_note_hypothesis(self, actor, e, a):
        h = self.new_hypothesis(a["text"], a.get("parent"), a.get("status"))
        self.emit(actor, "note_hypothesis", a, f"hypothesis {h['id']}: {a['text'][:80]}", hypothesis=h)
        return h, {"summary": f"hypothesis {h['id']} recorded"}
