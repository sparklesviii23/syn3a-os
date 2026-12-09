import { create } from "zustand";
import { emptyPerturbation, type Perturbation, type Sample } from "@syn3a/engine";
import { createBackend, type AgentEvent, type Backend, type BackendInfo, type CellState, type ExperimentNode, type GeneLevels } from "./backend";
import type { Mode, Selection, SlicerState, Theme, ZoomLevel } from "./contracts";
import { loadData, type Data } from "./data";

export interface Store {
  // ---- UI (owned by whoever renders it; plain setters)
  mode: Mode;
  /** 0 = standing in the lab, 1 = docked in the OS. LabScene writes this during the camera transition. */
  dock: number;
  theme: Theme;
  audioMuted: boolean;
  selection: Selection | null;
  zoom: ZoomLevel;
  slicer: SlicerState;
  paletteOpen: boolean;
  setMode(m: Mode): void;
  setDock(d: number): void;
  setTheme(t: Theme): void;
  toggleTheme(): void;
  setAudioMuted(b: boolean): void;
  select(s: Selection | null): void;
  setZoom(z: ZoomLevel): void;
  setSlicer(s: Partial<SlicerState>): void;
  setPalette(b: boolean): void;

  // ---- data + backend
  data: Data | null;
  backend: Backend | null;
  info: BackendInfo | null;
  ready: boolean;
  error: string | null;
  boot(): Promise<void>;

  // ---- simulation
  state: CellState | null;
  levels: GeneLevels | null;
  history: Sample[];
  running: boolean;
  /** simulated minutes per real second */
  speed: number;
  experiments: ExperimentNode[];
  setRunning(b: boolean): void;
  setSpeed(s: number): void;
  advance(minutes: number): Promise<void>;
  resetSim(): Promise<void>;
  /** replace the perturbation (absolute) */
  setPerturbation(p: Perturbation): Promise<void>;
  knockout(geneIds: string[], on?: boolean): Promise<void>;
  setMedia(compound: string, uptake: number | null): Promise<void>;
  stimulate(key: string, multiplier: number | null): Promise<void>;
  clearPerturbation(): Promise<void>;
  fork(label: string): Promise<void>;
  checkout(id: string): Promise<void>;
  refreshExperiments(): Promise<void>;

  // ---- agent telemetry (remote backend)
  agentEvents: AgentEvent[];
  agentPaused: boolean;
  /** genes/reactions/pathways currently probed by an agent (viz highlights these); entries expire */
  probes: { genes: string[]; reactions: string[]; pathways: string[]; until: number };
  pushAgentEvent(e: AgentEvent): void;
  agentControl(action: "pause" | "resume" | "fork"): Promise<void>;
}

let loopTimer: ReturnType<typeof setTimeout> | null = null;

export const useStore = create<Store>((set, get) => ({
  mode: "lab",
  dock: 0,
  theme: (localStorage.getItem("syn3a.theme") as Theme) || "obsidian",
  audioMuted: localStorage.getItem("syn3a.muted") === "1",
  selection: null,
  zoom: "macro",
  slicer: { enabled: false, offset: 0, axis: "x" },
  paletteOpen: false,
  setMode: (mode) => set({ mode }),
  setDock: (dock) => set({ dock }),
  setTheme: (theme) => {
    localStorage.setItem("syn3a.theme", theme);
    set({ theme });
  },
  toggleTheme: () => get().setTheme(get().theme === "obsidian" ? "clinical" : "obsidian"),
  setAudioMuted: (audioMuted) => {
    localStorage.setItem("syn3a.muted", audioMuted ? "1" : "0");
    set({ audioMuted });
  },
  select: (selection) => set({ selection }),
  setZoom: (zoom) => set({ zoom }),
  setSlicer: (s) => set({ slicer: { ...get().slicer, ...s } }),
  setPalette: (paletteOpen) => set({ paletteOpen }),

  data: null,
  backend: null,
  info: null,
  ready: false,
  error: null,
  async boot() {
    if (get().backend) return;
    try {
      const [data, backend] = await Promise.all([loadData(), createBackend()]);
      set({ data, backend });
      const info = await backend.init();
      set({ info });
      backend.subscribe((ev) => {
        if (ev.type === "agent") get().pushAgentEvent(ev.event);
        else if (ev.type === "state") set({ state: ev.state });
        else if (ev.type === "experiments") set({ experiments: ev.nodes });
      });
      const state = await backend.getState();
      set({ state, history: [state.sample], ready: true });
      await get().refreshExperiments();
      get().setRunning(true);
    } catch (e) {
      console.error(e);
      set({ error: (e as Error).message });
    }
  },

  state: null,
  levels: null,
  history: [],
  running: false,
  speed: 20,
  experiments: [],
  setRunning(running) {
    set({ running });
    if (loopTimer) clearTimeout(loopTimer);
    loopTimer = null;
    if (!running) return;
    let tick = 0;
    const loop = async () => {
      const s = get();
      if (!s.running || !s.backend) return;
      const t0 = performance.now();
      try {
        await s.advance(Math.max(0.05, s.speed * 0.25));
        if (++tick % 2 === 0) set({ levels: await s.backend.getLevels() });
      } catch (e) {
        console.error(e);
      }
      loopTimer = setTimeout(loop, Math.max(0, 250 - (performance.now() - t0)));
    };
    loopTimer = setTimeout(loop, 0);
  },
  setSpeed: (speed) => set({ speed }),
  async advance(minutes) {
    const b = get().backend;
    if (!b) return;
    const state = await b.run(minutes, Math.min(1, minutes));
    const history = get().history.concat(state.sample);
    set({ state, history: history.length > 600 ? history.slice(-600) : history });
  },
  async resetSim() {
    const b = get().backend!;
    const state = await b.reset();
    set({ state, history: [state.sample], levels: await b.getLevels() });
  },
  async setPerturbation(p) {
    const b = get().backend!;
    const state = await b.setPerturbation(p);
    set({ state, levels: await b.getLevels() });
  },
  async knockout(ids, on = true) {
    const cur = get().state?.perturbation ?? emptyPerturbation();
    const resolve = (id: string) => get().data?.geneByLocus.get(id)?.mm ?? get().data?.geneByMM.get(id)?.mm ?? id;
    const set_ = new Set(cur.knockouts.map(resolve));
    for (const id of ids) (on ? set_.add(resolve(id)) : set_.delete(resolve(id)));
    await get().setPerturbation({ ...cur, knockouts: [...set_] });
  },
  async setMedia(compound, uptake) {
    const cur = get().state?.perturbation ?? emptyPerturbation();
    const media = { ...cur.media };
    if (uptake === null) delete media[compound];
    else media[compound] = uptake;
    await get().setPerturbation({ ...cur, media });
  },
  async stimulate(key, multiplier) {
    const cur = get().state?.perturbation ?? emptyPerturbation();
    const stimulate = { ...cur.stimulate };
    if (multiplier === null || multiplier === 1) delete stimulate[key];
    else stimulate[key] = multiplier;
    await get().setPerturbation({ ...cur, stimulate });
  },
  clearPerturbation: () => get().setPerturbation(emptyPerturbation()),
  async fork(label) {
    await get().backend!.fork(label);
    await get().refreshExperiments();
    set({ state: await get().backend!.getState() });
  },
  async checkout(id) {
    const state = await get().backend!.checkout(id);
    set({ state, history: [state.sample], levels: await get().backend!.getLevels() });
    await get().refreshExperiments();
  },
  async refreshExperiments() {
    set({ experiments: await get().backend!.listExperiments() });
  },

  agentEvents: [],
  agentPaused: false,
  probes: { genes: [], reactions: [], pathways: [], until: 0 },
  pushAgentEvent(e) {
    const events = get().agentEvents.concat(e);
    set({
      agentEvents: events.length > 500 ? events.slice(-500) : events,
      probes: {
        genes: e.genes ?? [],
        reactions: e.reactions ?? [],
        pathways: e.pathways ?? [],
        until: performance.now() + 6000,
      },
    });
  },
  async agentControl(action) {
    const b = get().backend;
    if (!b?.agentControl) return;
    await b.agentControl(action);
    if (action === "pause") set({ agentPaused: true });
    if (action === "resume") set({ agentPaused: false });
    if (action === "fork") await get().refreshExperiments();
  },
}));
