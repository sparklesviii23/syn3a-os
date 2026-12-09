import { useStore } from "../../store";
import { Icon, Logo } from "./icons";
import { useShell } from "./shellStore";
import { Kbd } from "./ui";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

function ComputeBadge() {
  const info = useStore((s) => s.info);
  const setSettings = useShell((s) => s.setSettingsOpen);
  const kind = info?.kind;
  const caps = info?.capabilities;
  const label = kind === "remote" ? "LOCAL STATION" : kind === "browser" ? "BROWSER ENGINE" : "CONNECTING";
  const tone = kind === "remote" ? "ok" : kind === "browser" ? "info" : "mute";
  return (
    <button
      type="button"
      className="os-compute"
      data-tone={tone}
      onClick={() => setSettings(true)}
      title="Compute mode. Click to change engine or connect a local station."
      aria-label={`Compute mode: ${label}. Open settings.`}
    >
      <span className="os-compute-dot" />
      <span className="os-compute-label">{label}</span>
      <span className="os-pills" aria-hidden="true">
        <span className="os-pill" data-on={caps?.mcs || undefined} title={caps?.mcs ? "Minimal cut sets available" : "Minimal cut sets need the local station"}>MCS</span>
        <span className="os-pill" data-on={caps?.lean || undefined} title={caps?.lean ? "Lean 4 certificates available" : "Lean 4 certificates need the local station"}>LEAN</span>
        <span className="os-pill" data-on={caps?.agents || undefined} title={caps?.agents ? "Agent (MCP) endpoint available" : "No agent endpoint in browser mode"}>AGENTS</span>
      </span>
    </button>
  );
}

export default function TopBar() {
  const theme = useStore((s) => s.theme);
  const muted = useStore((s) => s.audioMuted);
  const info = useStore((s) => s.info);
  const toggleTheme = useStore((s) => s.toggleTheme);
  const setMuted = useStore((s) => s.setAudioMuted);
  const setMode = useStore((s) => s.setMode);
  const setPalette = useStore((s) => s.setPalette);
  const setSettings = useShell((s) => s.setSettingsOpen);
  const setHelp = useShell((s) => s.setHelpOpen);
  const agentFresh = useStore((s) => s.agentEvents.length);
  const setPanel = useShell((s) => s.setPanel);
  const setDock = useShell((s) => s.setDock);

  const openAgent = () => {
    setPanel("shell.agent", { hidden: false, detached: false, open: true });
    setDock("right", true);
    requestAnimationFrame(() => document.getElementById("os-panel-shell.agent")?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  };

  return (
    <header className="os-top" role="banner">
      <div className="os-brand">
        <Logo />
        <span className="os-wordmark">SYN3A<span className="os-wordmark-dash">-</span>OS</span>
        <span className="os-brand-sub">JCVI-syn3A whole-cell station</span>
      </div>

      <ComputeBadge />
      {info && (
        <span className="os-top-meta os-mono os-dim" title="Metabolic model">
          {info.model} · {info.counts.reactions} rxn · {info.counts.imb155Genes} genes
        </span>
      )}

      <span className="os-grow" />

      <button type="button" className="os-hint-btn" onClick={() => setPalette(true)} aria-label="Open command palette" title="Command palette">
        <Icon name="search" size={14} />
        <span>Search genes &amp; commands</span>
        <span className="os-hint-keys">
          <Kbd>{isMac ? "Cmd" : "Ctrl"}</Kbd>
          <Kbd>K</Kbd>
        </span>
      </button>

      <div className="os-top-tools" role="toolbar" aria-label="Station tools">
        <button type="button" className="os-iconbtn os-iconbtn-lg" onClick={openAgent} title="Agent telemetry" aria-label="Open agent telemetry">
          <Icon name="agent" />
          {agentFresh > 0 && <span className="os-dot-live" />}
        </button>
        <button
          type="button"
          className="os-iconbtn os-iconbtn-lg"
          onClick={toggleTheme}
          title={theme === "obsidian" ? "Switch to Clinical Lab-Glass" : "Switch to Obsidian Holographic"}
          aria-label={`Theme: ${theme}. Toggle theme.`}
        >
          <Icon name="theme" />
        </button>
        <button
          type="button"
          className="os-iconbtn os-iconbtn-lg"
          onClick={() => setMuted(!muted)}
          title={muted ? "Unmute audio" : "Mute audio"}
          aria-label={muted ? "Unmute audio" : "Mute audio"}
          aria-pressed={muted}
        >
          <Icon name={muted ? "speakerOff" : "speaker"} />
        </button>
        <button type="button" className="os-iconbtn os-iconbtn-lg" onClick={() => setHelp(true)} title="Show controls" aria-label="Show controls">
          <Icon name="help" />
        </button>
        <button type="button" className="os-iconbtn os-iconbtn-lg" onClick={() => setSettings(true)} title="Settings and station connection" aria-label="Settings">
          <Icon name="gear" />
        </button>
      </div>

      <button type="button" className="os-btn os-btn-exit" onClick={() => setMode("undocking")} title="Fly the camera back to the lab">
        <Icon name="exit" size={14} />
        <span>Exit to lab</span>
      </button>
    </header>
  );
}
