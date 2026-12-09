import { useSyncExternalStore, type ComponentType } from "react";
import type { PanelDef } from "../../contracts";
import { PANELS as INITIAL } from "../panels/index";
import { useStore } from "../../store";
import AgentConsole from "./AgentConsole";

/** A registered panel plus shell-only extras (built-in panels live here, not in the panels registry). */
export interface ShellPanel extends PanelDef {
  builtin?: boolean;
  /** card grows to fill the remaining dock height */
  grow?: boolean;
  /** open state when the user has not chosen one yet */
  defaultOpenWhen?: () => boolean;
}

const BUILTIN: ShellPanel[] = [
  {
    id: "shell.agent",
    title: "Agent telemetry",
    dock: "right",
    defaultOpen: false,
    defaultOpenWhen: () => useStore.getState().info?.kind === "remote",
    component: AgentConsole as ComponentType,
    builtin: true,
    grow: true,
  },
];

let registry: PanelDef[] = INITIAL;
let version = 0;
const listeners = new Set<() => void>();

// The panels agent keeps filling PANELS; pick up new registry modules without a reload.
if (import.meta.hot) {
  import.meta.hot.accept("../panels/index", (mod) => {
    const next = (mod as unknown as { PANELS?: PanelDef[] } | undefined)?.PANELS;
    if (Array.isArray(next)) {
      registry = next;
      version++;
      listeners.forEach((l) => l());
    }
  });
}

let cachedKey = "";
let cachedList: ShellPanel[] = [];

function snapshot(): ShellPanel[] {
  const key = `${version}:${registry.length}:${registry.map((p) => p.id).join(",")}`;
  if (key !== cachedKey) {
    cachedKey = key;
    const seen = new Set<string>();
    const list: ShellPanel[] = [];
    for (const p of [...registry, ...BUILTIN]) {
      if (seen.has(p.id)) continue; // ids are unique per dock; ignore accidental duplicates
      seen.add(p.id);
      list.push(p);
    }
    cachedList = list;
  }
  return cachedList;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function usePanels(): ShellPanel[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function getPanels(): ShellPanel[] {
  return snapshot();
}
