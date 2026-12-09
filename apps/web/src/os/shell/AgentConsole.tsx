import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentEvent } from "../../backend";
import type { Data } from "../../data";
import { useStore } from "../../store";
import { clock, truncate, type Tone } from "./format";
import { resolveGene } from "./genes";
import { Icon } from "./icons";
import { toast, useShell } from "./shellStore";
import { Chip, Segmented } from "./ui";

const DEFAULT_MCP = "http://127.0.0.1:8787/mcp";
const STATION_CMD = "uv run syn3a serve";

function toolTone(tool: string): Tone {
  if (/^(perturb|stimulate|set_)/.test(tool)) return "warn";
  if (/^(inspect|get_|list_)/.test(tool)) return "info";
  if (/^(fork|compare|checkout)/.test(tool)) return "ok";
  if (/^(find|prove|run_)/.test(tool)) return "agent";
  return "mute";
}

function copy(text: string, what: string) {
  navigator.clipboard?.writeText(text).then(
    () => toast(`Copied ${what}`, "ok", 1800),
    () => toast("Clipboard unavailable. Select the text and copy it manually.", "warn"),
  );
}

function stationMcpUrl(): string {
  try {
    const u = new URLSearchParams(location.search).get("station") ?? localStorage.getItem("syn3a.station");
    if (u) return u.replace(/\/+$/, "") + "/mcp";
  } catch {
    /* ignore */
  }
  return DEFAULT_MCP;
}

// ---------------------------------------------------------------- tags

function Tags({ e, data }: { e: AgentEvent; data: Data | null }) {
  const select = useStore((s) => s.select);
  const checkout = useStore((s) => s.checkout);
  const genes = e.genes ?? [];
  const pathways = e.pathways ?? [];
  const reactions = e.reactions ?? [];
  if (!genes.length && !pathways.length && !reactions.length && !e.experimentId) return null;
  const maxG = 8;
  return (
    <div className="os-tags">
      {genes.slice(0, maxG).map((g) => {
        const r = resolveGene(data, g);
        return (
          <button
            key={g}
            type="button"
            className="os-tag"
            data-kind="gene"
            onClick={() => select({ kind: "gene", id: r?.rec.mm ?? g })}
            title={r ? `${r.rec.locus} · ${r.rec.product}` : `Select gene ${g}`}
          >
            {r?.label ?? g}
          </button>
        );
      })}
      {genes.length > maxG && <span className="os-dim os-small">+{genes.length - maxG}</span>}
      {pathways.map((p) => {
        const pw = data?.pathways.find((x) => x.id === p || x.name.toLowerCase() === p.toLowerCase());
        return (
          <button key={p} type="button" className="os-tag" data-kind="path" onClick={() => select({ kind: "pathway", id: pw?.id ?? p })} title={`Select pathway ${pw?.name ?? p}`}>
            {pw?.name ?? p}
          </button>
        );
      })}
      {reactions.slice(0, 6).map((r) => (
        <button key={r} type="button" className="os-tag" data-kind="rxn" onClick={() => select({ kind: "reaction", id: r })} title={`Select reaction ${r}`}>
          {r}
        </button>
      ))}
      {e.experimentId && (
        <button type="button" className="os-tag" data-kind="exp" onClick={() => void checkout(e.experimentId!).catch((err) => toast(`Checkout failed: ${(err as Error).message}`, "bad"))} title="Check out this experiment">
          {truncate(e.experimentId, 14)}
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- log

function LogRow({ e, data, open, onToggle }: { e: AgentEvent; data: Data | null; open: boolean; onToggle: () => void }) {
  const args = useMemo(() => {
    if (!open) return "";
    try {
      return JSON.stringify(e.args, null, 1);
    } catch {
      return String(e.args);
    }
  }, [open, e.args]);
  return (
    <li className="os-log-row" data-paused={e.paused || undefined}>
      <button type="button" className="os-log-main" onClick={onToggle} aria-expanded={open} title="Show call arguments">
        <span className="os-log-ts os-mono">{clock(e.ts)}</span>
        <span className="os-log-who">
          <Chip tone="agent">{truncate(e.agent || "agent", 14)}</Chip>
          <Chip tone={toolTone(e.tool)}>{e.tool}</Chip>
          {e.paused && <Chip tone="warn">paused</Chip>}
        </span>
        <span className="os-log-sum">{e.summary}</span>
      </button>
      <Tags e={e} data={data} />
      {e.hypothesis && (
        <div className="os-log-hyp">
          <Chip tone={e.hypothesis.status === "supported" ? "ok" : e.hypothesis.status === "refuted" ? "bad" : "warn"}>{e.hypothesis.status ?? "open"}</Chip>
          <span>{e.hypothesis.text}</span>
        </div>
      )}
      {open && <pre className="os-log-args os-mono">{args.length > 900 ? args.slice(0, 900) + "\n…" : args}</pre>}
    </li>
  );
}

function Log({ events, data }: { events: AgentEvent[]; data: Data | null }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [stick, setStick] = useState(true);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return events;
    return events.filter((e) => `${e.agent} ${e.tool} ${e.summary} ${(e.genes ?? []).join(" ")} ${(e.pathways ?? []).join(" ")}`.toLowerCase().includes(q));
  }, [events, filter]);

  useEffect(() => {
    const el = scroller.current;
    if (el && stick) el.scrollTop = el.scrollHeight;
  }, [shown.length, stick]);

  return (
    <div className="os-log">
      <div className="os-log-tools">
        <input className="os-input os-input-sm" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by tool, agent, gene…" aria-label="Filter agent log" />
        <span className="os-dim os-mono os-small">{shown.length}/{events.length}</span>
      </div>
      <div
        className="os-log-scroll"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          setStick(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
        }}
      >
        <ul className="os-log-list" aria-live="off" aria-label="Agent events">
          {shown.map((e) => (
            <LogRow
              key={e.id}
              e={e}
              data={data}
              open={open.has(e.id)}
              onToggle={() =>
                setOpen((prev) => {
                  const n = new Set(prev);
                  if (!n.delete(e.id)) n.add(e.id);
                  return n;
                })
              }
            />
          ))}
        </ul>
      </div>
      {!stick && (
        <button type="button" className="os-btn os-btn-xs os-jump" onClick={() => setStick(true)}>
          Jump to latest
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- hypothesis tree

interface HNode {
  id: string;
  parent: string | null;
  text: string;
  status: "open" | "supported" | "refuted";
  evidence: AgentEvent[];
  children: HNode[];
}

function buildHypotheses(events: AgentEvent[]): HNode[] {
  const map = new Map<string, HNode>();
  for (const e of events) {
    const h = e.hypothesis;
    if (!h) continue;
    let n = map.get(h.id);
    if (!n) {
      n = { id: h.id, parent: null, text: "", status: "open", evidence: [], children: [] };
      map.set(h.id, n);
    }
    if (h.text) n.text = h.text;
    if (h.status) n.status = h.status;
    if (h.parent !== undefined) n.parent = h.parent;
    n.evidence.push(e);
  }
  const roots: HNode[] = [];
  for (const n of map.values()) {
    const p = n.parent && n.parent !== n.id ? map.get(n.parent) : undefined;
    if (p) p.children.push(n);
    else roots.push(n);
  }
  return roots;
}

const STATUS_TONE: Record<HNode["status"], Tone> = { open: "warn", supported: "ok", refuted: "bad" };

function HNodeView({ n, depth, data, seen }: { n: HNode; depth: number; data: Data | null; seen: Set<string> }) {
  const [open, setOpen] = useState(false);
  if (seen.has(n.id) || depth > 12) return null; // guard against cyclic parent links
  const next = new Set(seen).add(n.id);
  return (
    <li className="os-h-node" data-status={n.status}>
      <button type="button" className="os-h-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Chip tone={STATUS_TONE[n.status]}>{n.status}</Chip>
        <span className="os-h-text">{n.text || n.id}</span>
        <span className="os-dim os-mono os-small">{n.evidence.length} ev</span>
      </button>
      {open && (
        <ul className="os-h-ev">
          {n.evidence.map((e) => (
            <li key={e.id}>
              <span className="os-mono os-dim">{clock(e.ts)}</span> <Chip tone={toolTone(e.tool)}>{e.tool}</Chip> <span>{e.summary}</span>
              <Tags e={e} data={data} />
            </li>
          ))}
        </ul>
      )}
      {n.children.length > 0 && (
        <ul className="os-h-kids">
          {n.children.map((c) => (
            <HNodeView key={c.id} n={c} depth={depth + 1} data={data} seen={next} />
          ))}
        </ul>
      )}
    </li>
  );
}

function Hypotheses({ events, data }: { events: AgentEvent[]; data: Data | null }) {
  const roots = useMemo(() => buildHypotheses(events), [events]);
  if (!roots.length) {
    return (
      <div className="os-pad os-dim os-small">
        No hypotheses yet. When an agent attaches a <code className="os-mono">hypothesis</code> (id, optional parent, text, status) to a tool call, the tree builds here.
      </div>
    );
  }
  return (
    <ul className="os-h-tree" aria-label="Hypothesis tree">
      {roots.map((r) => (
        <HNodeView key={r.id} n={r} depth={0} data={data} seen={new Set()} />
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- empty state

function CodeLine({ text, what }: { text: string; what: string }) {
  return (
    <div className="os-codeline">
      <code className="os-mono">{text}</code>
      <button type="button" className="os-iconbtn" onClick={() => copy(text, what)} aria-label={`Copy ${what}`} title="Copy">
        <Icon name="copy" size={13} />
      </button>
    </div>
  );
}

function EmptyState() {
  const kind = useStore((s) => s.info?.kind);
  const setSettings = useShell((s) => s.setSettingsOpen);
  const mcp = stationMcpUrl();
  return (
    <div className="os-empty">
      <div className="os-label">No agent activity</div>
      {kind === "remote" ? (
        <>
          <p>Local station connected. No agent has called a tool yet. Point an MCP client at the station endpoint; every call, hypothesis and experiment appears here live.</p>
          <CodeLine text={mcp} what="MCP URL" />
        </>
      ) : (
        <>
          <p>
            Browser mode has no agent endpoint: the engine runs inside this page, so nothing external can call it. To let an AI agent run experiments, start the local research station and switch to it.
          </p>
          <ol className="os-steps">
            <li>
              Start the station
              <CodeLine text={STATION_CMD} what="station command" />
            </li>
            <li>
              Point an MCP client (Streamable HTTP) at
              <CodeLine text={DEFAULT_MCP} what="MCP URL" />
              <span className="os-dim os-small">Placeholder address; use your station URL and API key if you set one.</span>
            </li>
            <li>
              Switch compute mode
              <button type="button" className="os-btn os-btn-xs" onClick={() => setSettings(true)}>
                Open settings
              </button>
            </li>
          </ol>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- console

export default function AgentConsole() {
  const events = useStore((s) => s.agentEvents);
  const paused = useStore((s) => s.agentPaused);
  const canAgents = useStore((s) => s.info?.capabilities.agents ?? false);
  const data = useStore((s) => s.data);
  const agentControl = useStore((s) => s.agentControl);
  const refresh = useStore((s) => s.refreshExperiments);
  const setSeen = useShell((s) => s.setAgentSeen);
  const [tab, setTab] = useState<"log" | "tree">("log");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSeen(events.length);
  }, [events.length, setSeen]);

  const hypCount = useMemo(() => new Set(events.filter((e) => e.hypothesis).map((e) => e.hypothesis!.id)).size, [events]);

  const run = async (action: "pause" | "resume" | "fork") => {
    setBusy(true);
    try {
      await agentControl(action);
      if (action === "fork") {
        await refresh();
        toast("Agent session forked. New branch added to the experiment tree.", "ok");
      } else toast(action === "pause" ? "Agent paused" : "Agent resumed", "info", 2200);
    } catch (e) {
      toast(`Agent control failed: ${(e as Error).message}`, "bad");
    } finally {
      setBusy(false);
    }
  };

  const state = !canAgents ? "offline" : paused ? "paused" : events.length ? "live" : "idle";
  const stateTone: Tone = state === "live" ? "ok" : state === "paused" ? "warn" : "mute";

  return (
    <div className="os-agent">
      <div className="os-agent-bar">
        <span className="os-state" data-tone={stateTone}>
          <span className="os-phase-dot" />
          {state}
        </span>
        <span className="os-grow" />
        <button
          type="button"
          className="os-btn os-btn-xs"
          disabled={!canAgents || busy}
          onClick={() => void run(paused ? "resume" : "pause")}
          title={canAgents ? (paused ? "Let the agent continue" : "Hold the agent before its next tool call") : "Needs the local station"}
        >
          <Icon name={paused ? "play" : "pause"} size={11} />
          {paused ? "Resume" : "Pause"}
        </button>
        <button
          type="button"
          className="os-btn os-btn-xs"
          disabled={!canAgents || busy}
          onClick={() => void run("fork")}
          aria-label="Fork agent session"
          title={canAgents ? "Fork agent session: branch it so you can explore a different path" : "Needs the local station"}
        >
          <Icon name="fork" size={11} />
          Fork session
        </button>
      </div>
      <div className="os-agent-tabs">
        <Segmented
          label="Agent console view"
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: "log", label: `Log ${events.length}` },
            { value: "tree", label: `Hypotheses ${hypCount}` },
          ]}
        />
      </div>
      <div className="os-agent-body">
        {events.length === 0 ? <EmptyState /> : tab === "log" ? <Log events={events} data={data} /> : <Hypotheses events={events} data={data} />}
      </div>
    </div>
  );
}
