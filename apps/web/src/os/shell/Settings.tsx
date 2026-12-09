import { useEffect, useRef, useState, type ReactNode } from "react";
import { useStore } from "../../store";
import { Icon } from "./icons";
import { useShell } from "./shellStore";
import { Chip, useFocusTrap } from "./ui";

const DEFAULT_URL = "http://127.0.0.1:8787";

type Mode = "browser" | "remote";
type Probe = { state: "idle" } | { state: "busy" } | { state: "ok"; note: string } | { state: "fail"; note: string };

function Cap({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <li className="os-cap" data-on={on || undefined}>
      <Icon name={on ? "check" : "close"} size={12} />
      <span>{children}</span>
    </li>
  );
}

function read(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export default function Settings() {
  const setOpen = useShell((s) => s.setSettingsOpen);
  const info = useStore((s) => s.info);
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref);

  const configured = read("syn3a.station");
  const queryOverride = new URLSearchParams(location.search).get("station");
  const [mode, setMode] = useState<Mode>(configured || queryOverride ? "remote" : "browser");
  const [url, setUrl] = useState(configured || queryOverride || DEFAULT_URL);
  const [key, setKey] = useState(read("syn3a.apikey"));
  const [showKey, setShowKey] = useState(false);
  const [probe, setProbe] = useState<Probe>({ state: "idle" });
  const [err, setErr] = useState<string | null>(null);

  const running = info?.kind;
  const fellBack = !!configured && running === "browser";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [setOpen]);

  const normalised = () => {
    const raw = url.trim();
    if (!raw) throw new Error("Enter the station URL");
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`);
    return u.origin + u.pathname.replace(/\/+$/, "");
  };

  const test = async () => {
    setErr(null);
    let base: string;
    try {
      base = normalised();
    } catch (e) {
      setProbe({ state: "fail", note: (e as Error).message.includes("URL") ? "Not a valid URL" : (e as Error).message });
      return;
    }
    setProbe({ state: "busy" });
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 4000);
    try {
      // no-cors: succeeds (opaque) when something answers, rejects on connection failure. The real handshake happens on reload.
      await fetch(base + "/", { mode: "no-cors", signal: ctl.signal, cache: "no-store" });
      setProbe({ state: "ok", note: "A server answered at this address. The full handshake runs after reload." });
    } catch {
      setProbe({ state: "fail", note: "No response. Is the station running (uv run syn3a serve)? The app falls back to the browser engine if it cannot connect." });
    } finally {
      clearTimeout(timer);
    }
  };

  const apply = () => {
    setErr(null);
    try {
      if (mode === "remote") {
        localStorage.setItem("syn3a.station", normalised());
        if (key.trim()) localStorage.setItem("syn3a.apikey", key.trim());
        else localStorage.removeItem("syn3a.apikey");
      } else {
        localStorage.removeItem("syn3a.station");
        localStorage.removeItem("syn3a.apikey");
      }
      // a ?station= query parameter would override the stored choice
      const u = new URL(location.href);
      u.searchParams.delete("station");
      location.replace(u.toString());
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const caps = info?.capabilities;

  return (
    <div className="os-modal" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div ref={ref} className="os-card os-settings" role="dialog" aria-modal="true" aria-label="Settings">
        <header className="os-card-head os-card-head-static">
          <span className="os-card-title">Compute mode</span>
          <span className="os-grow" />
          <button type="button" className="os-iconbtn" onClick={() => setOpen(false)} aria-label="Close settings">
            <Icon name="close" size={13} />
          </button>
        </header>

        <div className="os-set-body">
          <p className="os-set-lead">
            Running now:{" "}
            <Chip tone={running === "remote" ? "ok" : "info"}>{running === "remote" ? "LOCAL STATION" : running === "browser" ? "BROWSER ENGINE" : "connecting"}</Chip>
            {caps && (
              <span className="os-dim">
                {" "}· MCS {caps.mcs ? "on" : "off"} · Lean {caps.lean ? "on" : "off"} · agents {caps.agents ? "on" : "off"}
              </span>
            )}
          </p>
          {fellBack && (
            <p className="os-warn-box" role="status">
              <Icon name="alert" size={14} /> A station is configured ({configured}) but it was unreachable at startup, so the browser engine took over.
            </p>
          )}
          {queryOverride && (
            <p className="os-dim os-small">The address bar has a <code className="os-mono">?station=</code> parameter; applying will remove it.</p>
          )}

          <div className="os-radios" role="radiogroup" aria-label="Compute mode">
            <button type="button" role="radio" aria-checked={mode === "browser"} className="os-radio" data-on={mode === "browser" || undefined} onClick={() => setMode("browser")}>
              <span className="os-radio-title">Browser engine <em>public web</em></span>
              <ul className="os-caps">
                <Cap on>iMB155 FBA / pFBA / FVA (HiGHS WASM, Web Worker)</Cap>
                <Cap on>Coupled kinetic + expression simulation</Cap>
                <Cap on>Experiments, forking and comparison</Cap>
                <Cap on={false}>Exact minimal cut sets (2 to 4 genes)</Cap>
                <Cap on={false}>Lean 4 certificates</Cap>
                <Cap on={false}>Agent endpoint (MCP). Nothing external can call a page.</Cap>
              </ul>
              <span className="os-dim os-small">Zero setup. The simulation runs entirely in this tab.</span>
            </button>

            <button type="button" role="radio" aria-checked={mode === "remote"} className="os-radio" data-on={mode === "remote" || undefined} onClick={() => setMode("remote")}>
              <span className="os-radio-title">Local research station <em>FastAPI · COBRApy</em></span>
              <ul className="os-caps">
                <Cap on>Everything in browser mode, solved with COBRApy and SciPy</Cap>
                <Cap on>Exact minimal cut sets (2 to 4 genes)</Cap>
                <Cap on>Lean 4 proof certificates</Cap>
                <Cap on>MCP server + REST/WebSocket for AI agents; live telemetry here</Cap>
              </ul>
              <span className="os-dim os-small">Requires <code className="os-mono">uv run syn3a serve</code> on your machine.</span>
            </button>
          </div>

          {mode === "remote" && (
            <div className="os-fields">
              <label className="os-field">
                <span className="os-label">Station URL</span>
                <div className="os-field-row">
                  <input className="os-input os-mono" value={url} onChange={(e) => { setUrl(e.target.value); setProbe({ state: "idle" }); }} placeholder={DEFAULT_URL} spellCheck={false} autoComplete="off" />
                  <button type="button" className="os-btn" onClick={() => void test()} disabled={probe.state === "busy"}>
                    {probe.state === "busy" ? "Testing…" : "Test"}
                  </button>
                </div>
              </label>
              <label className="os-field">
                <span className="os-label">API key <span className="os-dim">(optional)</span></span>
                <div className="os-field-row">
                  <input
                    className="os-input os-mono"
                    type={showKey ? "text" : "password"}
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    placeholder="leave empty if the station has no key"
                    spellCheck={false}
                    autoComplete="off"
                  />
                  <button type="button" className="os-btn" onClick={() => setShowKey((v) => !v)} aria-pressed={showKey}>
                    {showKey ? "Hide" : "Show"}
                  </button>
                </div>
              </label>
              {probe.state !== "idle" && probe.state !== "busy" && (
                <div className={probe.state === "ok" ? "os-probe os-ok" : "os-probe os-err"} role="status">
                  {probe.note}
                </div>
              )}
              <p className="os-dim os-small">
                Stored in this browser&apos;s localStorage (<code className="os-mono">syn3a.station</code>, <code className="os-mono">syn3a.apikey</code>) in plain text. Use a key meant for local use only.
              </p>
            </div>
          )}
          {err && <div className="os-err os-mono">{err}</div>}
        </div>

        <footer className="os-set-foot">
          <span className="os-dim os-small">Applying reloads the page; simulation state and experiments in this tab are lost.</span>
          <span className="os-grow" />
          <button type="button" className="os-btn" onClick={() => setOpen(false)}>
            Cancel
          </button>
          <button type="button" className="os-btn os-btn-primary" onClick={apply}>
            Apply and reload
          </button>
        </footer>
      </div>
    </div>
  );
}
