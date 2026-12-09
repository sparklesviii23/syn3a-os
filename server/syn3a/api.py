"""FastAPI station: REST + WebSocket for the UI, Streamable-HTTP MCP at /mcp, optional static front-end."""
from __future__ import annotations

import asyncio
import contextlib
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .mcp_server import build_mcp
from .station import HUMAN, Station


class PertBody(BaseModel):
    knockouts: list[str] = []
    media: dict[str, float] = {}
    stimulate: dict[str, float] = {}


class RunBody(BaseModel):
    minutes: float = 1.0
    dt: float = 1.0


class LabelBody(BaseModel):
    label: str


class IdBody(BaseModel):
    id: str


class FvaBody(BaseModel):
    perturbation: PertBody = PertBody()
    frac: float = 0.9
    rxns: list[str] | None = None


class McsBody(BaseModel):
    maxCardinality: int = 3
    targetPathway: str | None = None


class ProveBody(BaseModel):
    genes: list[str]


def create_app(station: Station | None = None, api_key: str | None = None) -> FastAPI:
    api_key = api_key or os.environ.get("SYN3A_API_KEY") or None
    st = station or Station()
    pool = ThreadPoolExecutor(max_workers=1)  # serialises all LP work
    ws_clients: set[asyncio.Queue] = set()
    loop_holder: dict[str, asyncio.AbstractEventLoop] = {}

    async def work(fn, *a, **kw):
        loop = asyncio.get_running_loop()
        try:
            return await loop.run_in_executor(pool, lambda: fn(*a, **kw))
        except (ValueError, KeyError) as e:
            raise HTTPException(400, str(e)) from e

    async def call_tool(actor: str, name: str, args: dict) -> Any:
        loop = asyncio.get_running_loop()
        # wait out a human pause on the *default* executor so the serialising LP thread stays free
        await loop.run_in_executor(None, st.paused.wait)
        try:
            return await loop.run_in_executor(pool, lambda: st.tool(actor, name, args))
        except (ValueError, KeyError) as e:
            raise RuntimeError(str(e)) from e

    mcp = build_mcp(call_tool)
    mcp_app = mcp.streamable_http_app(streamable_http_path="/")

    @contextlib.asynccontextmanager
    async def lifespan(app: FastAPI):
        loop = asyncio.get_running_loop()
        loop_holder["loop"] = loop

        def push(msg: dict):
            for q in list(ws_clients):
                loop.call_soon_threadsafe(q.put_nowait, msg)

        st.subscribe(push)
        async with contextlib.AsyncExitStack() as stack:
            sm = getattr(mcp, "session_manager", None)
            if sm is not None:
                await stack.enter_async_context(sm.run())
            yield

    app = FastAPI(title="SYN3A-OS station", version="0.1.0", lifespan=lifespan)
    app.add_middleware(CORSMiddleware, allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?", allow_methods=["*"], allow_headers=["*"])

    async def auth(authorization: str | None = Header(None), key: str | None = Query(None)):
        if api_key and key != api_key and authorization != f"Bearer {api_key}":
            raise HTTPException(401, "missing or invalid API key")

    @app.middleware("http")
    async def mcp_auth(request, call_next):
        if api_key and request.url.path.startswith("/mcp"):
            if request.headers.get("authorization") != f"Bearer {api_key}" and request.query_params.get("key") != api_key:
                return JSONResponse({"error": "unauthorized"}, status_code=401)
        return await call_next(request)

    from fastapi import APIRouter

    router = APIRouter(prefix="/api", dependencies=[Depends(auth)])

    @router.get("/info")
    async def info():
        return await work(st.info)

    @router.get("/state")
    async def state():
        return await work(lambda: st.cell_state(st.cursor(HUMAN).id))

    @router.post("/perturbation")
    async def perturbation(p: PertBody):
        return await work(st.set_perturbation, HUMAN, p.model_dump())

    @router.post("/run")
    async def run(b: RunBody):
        return await work(st.run, HUMAN, b.minutes, b.dt)

    @router.post("/reset")
    async def reset():
        return await work(st.reset, HUMAN)

    @router.get("/levels")
    async def levels():
        return await work(lambda: st.levels(st.cursor(HUMAN).id))

    @router.post("/fork")
    async def fork(b: LabelBody):
        return await work(st.fork, HUMAN, b.label)

    @router.post("/checkout")
    async def checkout(b: IdBody):
        return await work(st.checkout, HUMAN, b.id)

    @router.get("/experiments")
    async def experiments():
        return await work(st.list_experiments)

    @router.get("/compare")
    async def compare(a: str, b: str):
        return await work(st.compare, a, b)

    @router.get("/gene/{gid}")
    async def gene(gid: str):
        return await work(st.inspect_gene, HUMAN, gid)

    @router.get("/pathway/{pid}")
    async def pathway(pid: str):
        return await work(st.inspect_pathway, HUMAN, pid)

    @router.post("/pfba")
    async def pfba(p: PertBody):
        return await work(st.pfba, p.model_dump())

    @router.post("/fva")
    async def fva(b: FvaBody):
        return await work(st.fva, b.perturbation.model_dump(), b.frac, b.rxns)

    @router.post("/mcs")
    async def mcs(b: McsBody):
        return await work(st.find_mcs, b.maxCardinality, b.targetPathway)

    @router.post("/prove")
    async def prove(b: ProveBody):
        return await work(st.prove, b.genes)

    @router.post("/agent/{action}")
    async def agent_control(action: str, agent: str | None = None):
        if action == "pause":
            st.pause_agents()
        elif action == "resume":
            st.resume_agents()
        elif action == "fork":
            return await work(st.fork_agent, agent)
        else:
            raise HTTPException(404, "unknown action")
        return {"ok": True, "paused": st.pause_flag}

    @router.get("/agent/events")
    async def agent_events():
        return st.events[-200:]

    @router.post("/tools/{name}")
    async def tool(name: str, args: dict, x_agent: str | None = Header(None)):
        try:
            return await call_tool(x_agent or "agent", name, args)
        except RuntimeError as e:
            raise HTTPException(400, str(e)) from e

    app.include_router(router)

    @app.websocket("/ws")
    async def ws(sock: WebSocket, key: str | None = Query(None)):
        if api_key and key != api_key:
            await sock.close(code=4401)
            return
        await sock.accept()
        q: asyncio.Queue = asyncio.Queue()
        ws_clients.add(q)
        await sock.send_json({"type": "connection", "connected": True})
        await sock.send_json({"type": "experiments", "nodes": await work(st.list_experiments)})
        try:
            while True:
                send = asyncio.create_task(q.get())
                recv = asyncio.create_task(sock.receive_text())
                done, pending = await asyncio.wait({send, recv}, return_when=asyncio.FIRST_COMPLETED)
                for p in pending:
                    p.cancel()
                if send in done:
                    await sock.send_json(send.result())
                if recv in done:
                    recv.result()  # keepalive pings from client
        except (WebSocketDisconnect, asyncio.CancelledError):
            pass
        finally:
            ws_clients.discard(q)

    app.mount("/mcp", mcp_app)
    app.state.station = st
    dist = Path(__file__).resolve().parents[2] / "apps" / "web" / "dist"
    if dist.exists():
        app.mount("/", StaticFiles(directory=dist, html=True), name="web")
    return app
