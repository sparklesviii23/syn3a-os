import pytest

from syn3a.data import Bundle
from syn3a.engine import Engine
from syn3a.mcs import McsSolver, brute_force_mcs, find_minimal_cut_sets


@pytest.fixture(scope="module")
def eng():
    return Engine(Bundle.load())


def test_mcs_matches_brute_force_up_to_3(eng):
    res = find_minimal_cut_sets(eng, 3)
    got = {frozenset(s["genes"]) for s in res["sets"]}
    s = McsSolver(eng)
    cands = set(eng.model["genes"]) - set(res["singleEssential"])
    ref = set(brute_force_mcs(eng, 3, cands))
    print(f"\nsingles={len(res['singleEssential'])} cands={len(cands)} mcs<=3: {len(got)} lp={res['lpSolves']} t={res['seconds']:.2f}s")
    assert got == ref


def test_mcs_card4_minimal_and_lethal(eng):
    res = find_minimal_cut_sets(eng, 4)
    s = McsSolver(eng)
    sizes = {}
    for c in res["sets"]:
        K = frozenset(c["genes"])
        assert s.lethal(K)
        assert all(not s.lethal(K - {g}) for g in K)
        sizes[c["size"]] = sizes.get(c["size"], 0) + 1
    print("\nsizes", sizes, "lp", res["lpSolves"], f"{res['seconds']:.1f}s")
    assert res["exact"]
