"""Python port of packages/engine/src/kinetics.ts (coarse dynamic-FBA + expression model)."""
from __future__ import annotations

import copy
import math

import numpy as np

from .engine import Engine, GROWTH_CRITICAL_MODULES, gpr_capacity, module_of_gene, empty_perturbation

P = dict(
    mrnaHalfLifeMin=5, proteinHalfLifeH=24, headroom=3, atp0mM=3.0, adp0mM=1.0, atpTauMin=0.5,
    repairRate=1.2, damageRate=0.8, lysisIntegrity=0.3,
)
MODULES = ["translation", "transcription", "replication", "division", "proteostasis"]


class WholeCellSim:
    def __init__(self, eng: Engine):
        self.eng = eng
        self.mu0 = eng.ref_growth
        dm = math.log(2) / (P["mrnaHalfLifeMin"] / 60)
        dp = math.log(2) / P["proteinHalfLifeH"]
        self.kg = [g for g in eng.genes if g["type"] == "CDS"]
        self.by_mm = {g["mm"]: i for i, g in enumerate(self.kg)}
        self.m0 = np.array([max(g["mrna_copies"], 0.02) for g in self.kg])
        self.p0 = np.array([max(g["protein_copies"] or 1, 1) for g in self.kg], float)
        self.a = self.m0 * (dm + self.mu0)
        self.b = self.p0 * (dp + self.mu0) / self.m0
        self.module_idx: dict[str, list[int]] = {}
        for i, g in enumerate(self.kg):
            mod = module_of_gene(g)
            if mod:
                self.module_idx.setdefault(mod, []).append(i)
        self.perturbation = empty_perturbation()
        self.ko_set: set[str] = set()
        self.ko_idx: set[int] = set()
        self.stim_gene: dict[int, float] = {}
        self.samples: list[dict] = []
        self.reset()

    def reset(self):
        self.state = dict(t=0.0, V=1.0, dna=1.0, generation=0, atp=P["atp0mM"], integrity=1.0, low_energy_min=0.0,
                          m=self.m0.copy(), p=self.p0.copy())
        self.samples = []
        self.last_flux = self.eng.ref_v.copy()
        self.last_mu_fba = self.mu0

    def set_perturbation(self, p: dict):
        mm, _, unknown = self.eng.resolve_knockouts(p.get("knockouts", []))
        if unknown:
            raise ValueError(f"unknown gene(s): {', '.join(unknown)}")
        self.perturbation = {"knockouts": list(p.get("knockouts", [])), "media": dict(p.get("media", {})),
                             "stimulate": dict(p.get("stimulate", {}))}
        self.ko_set = mm
        self.ko_idx = {self.by_mm[g] for g in mm if g in self.by_mm}
        self.stim_gene = {}
        for key, mult in self.perturbation["stimulate"].items():
            for j in self.eng.resolve_target(key):
                for g in self.eng.rx[j]["genes"]:
                    i = self.by_mm.get(g)
                    if i is not None:
                        self.stim_gene[i] = max(self.stim_gene.get(i, 1.0), mult)

    def fork(self) -> "WholeCellSim":
        s = WholeCellSim.__new__(WholeCellSim)
        s.__dict__.update({k: v for k, v in self.__dict__.items() if k not in ("state", "samples", "last_flux")})
        s.state = {k: (v.copy() if isinstance(v, np.ndarray) else v) for k, v in self.state.items()}
        s.samples = list(self.samples)
        s.last_flux = self.last_flux.copy()
        s.perturbation = copy.deepcopy(self.perturbation)
        s.ko_set, s.ko_idx, s.stim_gene = set(self.ko_set), set(self.ko_idx), dict(self.stim_gene)
        return s

    def rel_vec(self) -> np.ndarray:
        return self.state["p"] / self.p0

    def _non_protein_blocked(self, mod: str) -> bool:
        for mm in self.ko_set:
            g = self.eng.gene_by_mm.get(mm)
            if g and g["type"] != "CDS" and module_of_gene(g) == mod:
                return True
        return False

    def module_status(self) -> dict[str, float]:
        rel = self.rel_vec()
        out = {}
        for mod in MODULES:
            if self._non_protein_blocked(mod):
                out[mod] = 0.0
                continue
            idx = self.module_idx.get(mod)
            out[mod] = float(max(0.0, min(1.0, rel[idx].min()))) if idx else 1.0
        return out

    def step(self, dt_min: float = 1.0) -> dict:
        eng, st = self.eng, self.state
        dt_h = dt_min / 60
        mods = self.module_status()
        phi_tl, phi_tx = mods["translation"], mods["transcription"]
        rel = self.rel_vec()
        lb, ub, _ = eng.build_bounds(self.perturbation, set())  # dynamic mode: enzyme persists after deletion
        for j, r in enumerate(eng.rx):
            if r["gpr"] is None:
                continue
            vref = abs(eng.ref_v[j])
            if vref < 1e-9:
                continue
            cap = gpr_capacity(r["gpr"], lambda g: rel[self.by_mm[g]] if g in self.by_mm else 1.0)
            if cap >= 0.999:
                continue
            lim = P["headroom"] * vref * cap
            lim = 0.0 if lim < 1e-7 else lim
            if eng.ref_v[j] > 0:
                ub[j] = min(ub[j], lim)
            else:
                lb[j] = max(lb[j], -lim)
        status, mu_fba, flux, _scale = eng.solve_bounds(lb, ub, self.perturbation["stimulate"], True)
        feasible = status == "optimal"
        if not feasible:
            flux = np.zeros(eng.n)
        blocked = any(mods[m] <= 1e-3 for m in GROWTH_CRITICAL_MODULES)
        mu = 0.0 if blocked else min(mu_fba, self.mu0 * max(phi_tl, 0.0))
        if st["integrity"] < P["lysisIntegrity"]:
            mu = 0.0
        self.last_flux, self.last_mu_fba = flux, mu_fba

        atp_prod = eng.atp_production(flux) if feasible else 0.0
        supply = min(1.0, atp_prod / eng.ref_atp) if eng.ref_atp else 0.0
        atp_target = P["atp0mM"] * (0.15 + 0.85 * supply) if feasible else P["atp0mM"] * 0.05
        k = 1 - math.exp(-dt_min / P["atpTauMin"])
        st["atp"] += (atp_target - st["atp"]) * k
        adp = P["atp0mM"] + P["adp0mM"] - st["atp"]
        energy = max(0.0, min(1.0, supply if feasible else 0.0))
        dI = P["repairRate"] * energy * (1 - st["integrity"]) - P["damageRate"] * (1 - energy) ** 2 * st["integrity"]
        st["integrity"] = max(0.0, min(1.0, st["integrity"] + dI * dt_h))
        st["low_energy_min"] = st["low_energy_min"] + dt_min if energy < 0.3 else 0.0

        dm = math.log(2) / (P["mrnaHalfLifeMin"] / 60)
        dp = math.log(2) / P["proteinHalfLifeH"]
        sub = 4
        h = dt_h / sub
        ko_mask = np.zeros(len(self.kg), bool)
        for i in self.ko_idx:
            ko_mask[i] = True
        stim = np.ones(len(self.kg))
        for i, s in self.stim_gene.items():
            stim[i] = s
        for _ in range(sub):
            syn_m = np.where(ko_mask, 0.0, self.a * phi_tx * stim)
            km = dm + mu
            m_new = syn_m / km + (st["m"] - syn_m / km) * math.exp(-km * h)
            syn_p = np.where(ko_mask, 0.0, self.b * st["m"] * phi_tl)
            kp = dp + mu
            st["p"] = syn_p / kp + (st["p"] - syn_p / kp) * math.exp(-kp * h)
            st["m"] = m_new

        st["V"] *= math.exp(mu * dt_h)
        if mods["replication"] > 0.5 and not self._non_protein_blocked("replication") and mu > 0:
            st["dna"] *= math.exp(mu * dt_h)  # uncapped so division carries the overshoot (V/dna stays 1)
        dividing = st["V"] > 1.7
        if st["V"] >= 2 and st["dna"] >= 1.999 and mods["division"] > 0.5 and not self._non_protein_blocked("division"):
            st["V"] /= 2
            st["dna"] /= 2
            st["generation"] += 1
            dividing = False
        st["t"] += dt_min

        if st["integrity"] < P["lysisIntegrity"]:
            phase = "lysed"
        elif mu < 0.05 * self.mu0 and st["low_energy_min"] > 5:
            phase = "starving"
        elif mu < 0.05 * self.mu0:
            phase = "arrested"
        elif mu < 0.7 * self.mu0 or st["integrity"] < 0.8:
            phase = "stressed"
        else:
            phase = "dividing" if dividing else "growing"
        sample = dict(
            t=st["t"], mu=mu, muRatio=mu / self.mu0, volume=st["V"], radiusNm=200 * st["V"] ** (1 / 3),
            atp=st["atp"], adp=adp, atpAdp=st["atp"] / max(adp, 1e-6), atpSupplyRatio=supply,
            integrity=st["integrity"], dna=min(2.0, st["dna"]), generation=st["generation"], phase=phase,
            phiTl=phi_tl, phiTx=phi_tx, totalProtein=float(st["p"].sum() * st["V"]),
        )
        self.samples.append(sample)
        return sample

    def run(self, minutes: float, dt_min: float = 1.0) -> list[dict]:
        n = max(1, round(minutes / dt_min))
        return [self.step(dt_min) for _ in range(n)]

    def fluxes(self) -> dict[str, float]:
        v = self.last_flux
        return {self.eng.rx[j]["id"]: float(v[j]) for j in np.nonzero(np.abs(v) > 1e-9)[0]}

    def gene_level(self, mm: str):
        i = self.by_mm.get(mm)
        if i is None:
            return None
        V = self.state["V"]
        return dict(mrna=float(self.state["m"][i] * V), protein=float(self.state["p"][i] * V),
                    relative=float(self.state["p"][i] / self.p0[i]))
