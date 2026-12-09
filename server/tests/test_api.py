import asyncio
import json

import pytest
from fastapi.testclient import TestClient
from mcp import Client

from syn3a.api import create_app
from syn3a.mcp_server import build_mcp
from syn3a.station import Station


@pytest.fixture(scope="module")
def station():
    return Station()


@pytest.fixture(scope="module")
def client(station):
    with TestClient(create_app(station)) as c:
        yield c


def test_rest_roundtrip(client):
    assert client.get("/api/info").json()["capabilities"]["mcs"] is True
    st = client.post("/api/perturbation", json={"knockouts": ["MMSYN1_0165", "MMSYN1_0789"], "media": {}, "stimulate": {}}).json()
    assert st["steady"]["viable"] is False
    base = client.post("/api/perturbation", json={"knockouts": [], "media": {}, "stimulate": {}}).json()
    assert base["steady"]["viable"] is True
    run = client.post("/api/run", json={"minutes": 5, "dt": 1}).json()
    assert run["t"] > 4
    assert client.get("/api/gene/dnaA").json()["gene"]["mm"] == "MMSYN1_0001"
    assert client.get("/api/pathway/exchange").json()["name"] == "Exchange"
    assert client.get("/api/levels").json()["rel"]
    bad = client.post("/api/perturbation", json={"knockouts": ["nope"], "media": {}, "stimulate": {}})
    assert bad.status_code == 400


def test_fork_compare(client):
    n = client.post("/api/fork", json={"label": "t"}).json()
    assert n["parent"] == "exp1"
    cmp = client.get("/api/compare", params={"a": "exp1", "b": n["id"]}).json()
    assert cmp["a"] == "exp1"


def test_ws_receives_agent_events(client):
    with client.websocket_connect("/ws") as ws:
        assert ws.receive_json()["type"] == "connection"
        assert ws.receive_json()["type"] == "experiments"
        r = client.post("/api/tools/perturb_knockout", json={"gene_ids": ["MMSYN1_0451"], "minutes": 10}, headers={"X-Agent": "tester"})
        assert r.status_code == 200
        types = []
        for _ in range(8):
            m = ws.receive_json()
            types.append(m["type"])
            if m["type"] == "agent" and m["event"]["agent"] == "tester" and "growth" in m["event"]["summary"]:
                break
        assert "agent" in types


def test_pause_blocks_agent_then_resume(client, station):
    import threading, time

    client.post("/api/agent/pause")
    done = {}

    def call():
        done["r"] = client.post("/api/tools/get_cell_state", json={}, headers={"X-Agent": "waiter"})

    th = threading.Thread(target=call)
    th.start()
    time.sleep(0.5)
    assert "r" not in done  # blocked while paused
    client.post("/api/agent/resume")
    th.join(10)
    assert done["r"].status_code == 200


def test_fork_agent_session(client):
    client.post("/api/tools/perturb_media", json={"compound_id": "glc__D", "uptake_bound": 2.0, "minutes": 5}, headers={"X-Agent": "forker"})
    node = client.post("/api/agent/fork", params={"agent": "forker"}).json()
    assert node["createdBy"] == "human" and "forker" in node["label"]


def test_api_key():
    with TestClient(create_app(Station(), api_key="secret")) as c:
        assert c.get("/api/info").status_code == 401
        assert c.get("/api/info", headers={"Authorization": "Bearer secret"}).status_code == 200


def test_mcp_inprocess(station):
    async def call(actor, name, args):
        return station.tool(actor, name, args)

    async def go():
        async with Client(build_mcp(call)) as c:
            tools = {t.name for t in (await c.list_tools()).tools}
            assert {"get_cell_state", "perturb_knockout", "find_minimal_cut_sets", "prove_mcs_lean", "fork_experiment", "compare_experiments"} <= tools
            r = await c.call_tool("find_minimal_cut_sets", {"max_cardinality": 2})
            data = json.loads(r.content[0].text)
            assert len(data["sets"]) == 41 and data["exact"]
            bad = await c.call_tool("inspect_gene", {"gene_id": "zzz"})
            assert bad.is_error

    asyncio.run(go())
