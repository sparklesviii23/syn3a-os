"""syn3a command line: `syn3a serve` (REST+WS+MCP-HTTP), `syn3a mcp` (stdio MCP), `syn3a build-data`."""
from __future__ import annotations

import argparse
import asyncio
import os
import sys


def _stdio(station_url: str | None, api_key: str | None):
    from .mcp_server import build_mcp

    if station_url:
        import httpx

        async def call(actor: str, name: str, args: dict):
            async with httpx.AsyncClient(timeout=600) as c:
                h = {"X-Agent": actor}
                if api_key:
                    h["Authorization"] = f"Bearer {api_key}"
                r = await c.post(f"{station_url.rstrip('/')}/api/tools/{name}", json=args, headers=h)
                if r.status_code >= 400:
                    raise RuntimeError(r.json().get("detail", r.text))
                return r.json()
    else:
        from concurrent.futures import ThreadPoolExecutor

        from .station import Station

        st = Station()
        pool = ThreadPoolExecutor(max_workers=1)

        async def call(actor: str, name: str, args: dict):
            return await asyncio.get_running_loop().run_in_executor(pool, lambda: st.tool(actor, name, args))

    build_mcp(call).run("stdio")


def main(argv: list[str] | None = None):
    p = argparse.ArgumentParser(prog="syn3a")
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("serve", help="run the local research station")
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--port", type=int, default=8787)
    s.add_argument("--api-key", default=os.environ.get("SYN3A_API_KEY"))
    m = sub.add_parser("mcp", help="stdio MCP server (proxies to a running station with --station, else standalone)")
    m.add_argument("--station", default=None, help="e.g. http://127.0.0.1:8787")
    m.add_argument("--api-key", default=os.environ.get("SYN3A_API_KEY"))
    sub.add_parser("build-data", help="rebuild data/processed from data/raw")
    a = p.parse_args(argv)
    if a.cmd == "serve":
        import uvicorn

        from .api import create_app

        if a.host not in ("127.0.0.1", "localhost", "::1") and not a.api_key:
            sys.exit("refusing to listen on a non-loopback address without --api-key")
        print(f"SYN3A-OS station on http://{a.host}:{a.port}  (REST /api, WebSocket /ws, MCP /mcp)", file=sys.stderr)
        uvicorn.run(create_app(api_key=a.api_key), host=a.host, port=a.port, log_level="warning")
    elif a.cmd == "mcp":
        _stdio(a.station, a.api_key)
    elif a.cmd == "build-data":
        import runpy
        from pathlib import Path

        runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts" / "build_data.py"), run_name="__main__")


if __name__ == "__main__":
    main()
