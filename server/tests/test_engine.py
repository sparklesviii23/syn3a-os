import json
from pathlib import Path

import pytest

from syn3a.data import Bundle
from syn3a.engine import Engine, empty_perturbation
from syn3a.kinetics import WholeCellSim

REF = json.loads((Path(__file__).resolve().parents[2] / "packages/engine/test/reference.json").read_text())


@pytest.fixture(scope="module")
def eng():
    return Engine(Bundle.load())


def P(**k):
    return {**empty_perturbation(), **k}


def test_wt_growth(eng):
    assert eng.steady()["growth"] == pytest.approx(REF["wt"]["growth"], abs=1e-6)


def test_media(eng):
    assert eng.steady(P(media={"glc__D": 3.7}))["growth"] == pytest.approx(REF["glc3.7"]["growth"], abs=1e-6)
    assert eng.steady(P(media={"o2": 0}))["growth"] == pytest.approx(REF["no_o2"]["growth"], abs=1e-6)
    assert not eng.steady(P(media={"glc__D": 0}))["viable"]


def test_all_single_kos_match_cobra(eng):
    sk = eng.single_knockouts()
    for g in eng.genes:
        if g["fba_growth_ratio"] is not None:
            assert sk[g["mm"]] == pytest.approx(g["fba_growth_ratio"], abs=2e-3)


def test_pfba(eng):
    r = eng.pfba()
    assert r["totalFlux"] == pytest.approx(REF["wt"]["pfba_total"], abs=1e-2)


def test_kinetics_matches_ts(eng):
    sim = WholeCellSim(eng)
    s = sim.run(130, 1)[-1]
    assert s["muRatio"] == pytest.approx(1.0, abs=0.01)
    assert s["generation"] == 1
    sim2 = WholeCellSim(eng)
    sim2.set_perturbation(P(media={"glc__D": 0}))
    assert sim2.run(600, 5)[-1]["phase"] == "lysed"


def _glc_pathway(eng):
    return next(p["id"] for p in eng.pathways if "glucose" in p["name"].lower())


def test_throttle_that_starves_is_lethal_in_steady_and_dynamic(eng):
    p = P(stimulate={_glc_pathway(eng): 0.5})
    st = eng.steady(p)
    assert not st["viable"] and st["stimulationScale"] == 1
    sim = WholeCellSim(eng)
    sim.set_perturbation(p)
    assert sim.run(3, 1)[-1]["mu"] < 1e-6


def test_forced_upregulation_backs_off(eng):
    pw = _glc_pathway(eng)
    st = eng.steady(P(stimulate={pw: 2}))
    assert st["status"] == "optimal" and st["stimulationScale"] < 0.1
    more = eng.steady(P(media={"glc__D": 20}, stimulate={pw: 1.5}))
    assert more["status"] == "optimal" and more["stimulationScale"] > 0.5


def test_unknown_gene_rejected_before_store(eng):
    sim = WholeCellSim(eng)
    with pytest.raises(ValueError):
        sim.set_perturbation(P(knockouts=["nope"]))
    assert sim.perturbation["knockouts"] == []


def test_baseline_dynamic_fluxes_are_canonical(eng):
    sim = WholeCellSim(eng)
    sim.step(1)
    fl = sim.fluxes()
    d = max(abs(fl.get(r["id"], 0.0) - eng.ref_v[j]) for j, r in enumerate(eng.rx))
    assert d < 1e-6


def test_volume_bounded_over_many_generations(eng):
    sim = WholeCellSim(eng)
    vmax = max(s["volume"] for s in sim.run(60 * 24 * 3, 2))
    assert sim.state["generation"] > 30 and vmax < 2.05
