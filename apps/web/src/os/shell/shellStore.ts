import { create } from "zustand";
import type { Tone } from "./format";

export type DockSide = "left" | "right" | "bottom";

export interface PanelPref {
  /** expanded (true) or collapsed to its title bar (false); undefined = PanelDef.defaultOpen */
  open?: boolean;
  hidden?: boolean;
  detached?: boolean;
  x?: number;
  y?: number;
}

export interface Toast {
  id: number;
  msg: string;
  tone: Tone;
}

const LAYOUT_KEY = "syn3a.os.layout.v1";
const RECENT_KEY = "syn3a.os.recent.v1";

interface Persisted {
  /** undefined = responsive default (open on wide screens, rail-only on narrow ones) */
  docks: Partial<Record<DockSide, boolean>>;
  panels: Record<string, PanelPref>;
  hud: boolean;
}

function loadLayout(): Persisted {
  try {
    const raw = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "null");
    if (raw && typeof raw === "object") {
      return { docks: raw.docks ?? {}, panels: raw.panels ?? {}, hud: raw.hud !== false };
    }
  } catch {
    /* ignore corrupt layout */
  }
  return { docks: {}, panels: {}, hud: true };
}

function loadRecents(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x) => typeof x === "string").slice(0, 8) : [];
  } catch {
    return [];
  }
}

interface ShellStore extends Persisted {
  recents: string[];
  toasts: Toast[];
  settingsOpen: boolean;
  helpOpen: boolean;
  /** timeline compare mode (pick two experiments) */
  compareMode: boolean;
  /** number of agent events already seen by the console (drives the rail badge) */
  agentSeen: number;
  setDock(side: DockSide, open: boolean): void;
  setPanel(id: string, patch: Partial<PanelPref>): void;
  setHud(on: boolean): void;
  pushRecent(id: string): void;
  setSettingsOpen(b: boolean): void;
  setHelpOpen(b: boolean): void;
  setCompareMode(b: boolean): void;
  setAgentSeen(n: number): void;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function persist(s: ShellStore) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const p: Persisted = { docks: s.docks, panels: s.panels, hud: s.hud };
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(p));
    } catch {
      /* storage may be unavailable */
    }
  }, 150);
}

export const useShell = create<ShellStore>((set, get) => ({
  ...loadLayout(),
  recents: loadRecents(),
  toasts: [],
  settingsOpen: false,
  helpOpen: false,
  compareMode: false,
  agentSeen: 0,
  setDock(side, open) {
    set({ docks: { ...get().docks, [side]: open } });
    persist(get());
  },
  setPanel(id, patch) {
    const cur = get().panels[id] ?? {};
    set({ panels: { ...get().panels, [id]: { ...cur, ...patch } } });
    persist(get());
  },
  setHud(hud) {
    set({ hud });
    persist(get());
  },
  pushRecent(id) {
    const recents = [id, ...get().recents.filter((r) => r !== id)].slice(0, 8);
    set({ recents });
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recents));
    } catch {
      /* ignore */
    }
  },
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setHelpOpen: (helpOpen) => set({ helpOpen }),
  setCompareMode: (compareMode) => set({ compareMode }),
  setAgentSeen: (agentSeen) => set({ agentSeen }),
}));

let toastSeq = 1;
export function toast(msg: string, tone: Tone = "info", ms = 4200) {
  const id = toastSeq++;
  const list = useShell.getState().toasts.concat({ id, msg, tone }).slice(-4);
  useShell.setState({ toasts: list });
  setTimeout(() => {
    useShell.setState({ toasts: useShell.getState().toasts.filter((t) => t.id !== id) });
  }, ms);
}
