import pytest

from syn3a.certificate import lean_available, make_certificate, prove_mcs_lean
from syn3a.data import Bundle
from syn3a.engine import Engine
from syn3a.mcs import find_minimal_cut_sets


@pytest.fixture(scope="module")
def eng():
    return Engine(Bundle.load())


def test_single_essential_certificate(eng):
    ess = next(g for g in eng.model["genes"] if eng.steady({"knockouts": [g], "media": {}, "stimulate": {}})["growthRatio"] == 0)
    c = make_certificate(eng, [ess])
    assert c.lethal and c.kind in ("farkas-dual", "infeasible-farkas"), c.message


def test_non_lethal_has_no_certificate(eng):
    c = make_certificate(eng, ["MMSYN1_0133"])
    assert not c.lethal and c.kind == "none"


def test_mcs_lean_roundtrip(eng):
    res = find_minimal_cut_sets(eng, 3)
    sets = [s for s in res["sets"] if s["size"] >= 2][:6] + [s for s in res["sets"] if s["size"] == 3][:2]
    out = []
    for s in sets:
        r = prove_mcs_lean(eng, s["genes"])
        out.append((s["genes"], r["certificate"], r["verified"], r["message"][:90]))
        assert r["certificate"] != "none", r["message"]
        if lean_available():
            assert r["verified"] is True, r.get("leanLog")
    print()
    for o in out:
        print(o)


def test_rejects_wrong_claim(eng):
    r = prove_mcs_lean(eng, ["MMSYN1_0133"])
    assert r["certificate"] == "none"
