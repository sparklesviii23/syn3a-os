import type {
  Backend,
  BackendEvent,
  BackendInfo,
  CellState,
  Comparison,
  ExperimentNode,
  GeneInspection,
  GeneLevels,
  LeanResult,
  McsResult,
  PathwayInspection,
  Perturbation,
} from "./types";

/** Backend talking to the local FastAPI research station (REST for commands, WebSocket for pushes + agent telemetry). */
export class RemoteBackend implements Backend {
  readonly kind = "remote" as const;
  private base: string;
  private subs = new Set<(e: BackendEvent) => void>();
  private ws: WebSocket | null = null;
  private closed = false;
  private retry = 0;

  constructor(url: string, private apiKey?: string) {
    this.base = url.replace(/\/$/, "");
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { "content-type": "application/json" };
    if (this.apiKey) h.authorization = `Bearer ${this.apiKey}`;
    return h;
  }

  private async req<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const r = await fetch(`${this.base}${path}`, {
      method,
      headers: this.headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!r.ok) {
      let msg = r.statusText;
      try {
        const j = await r.json();
        msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail ?? j);
      } catch {
        /* keep statusText */
      }
      throw new Error(msg);
    }
    return (await r.json()) as T;
  }

  /** used by createBackend to decide whether the station is reachable */
  async ping(): Promise<void> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 2500);
    try {
      const r = await fetch(`${this.base}/api/info`, { headers: this.headers(), signal: ctl.signal });
      if (!r.ok) throw new Error(`station answered ${r.status}`);
    } finally {
      clearTimeout(t);
    }
  }

  private connectWs() {
    if (this.closed || this.ws) return;
    const u = new URL(this.base);
    const proto = u.protocol === "https:" ? "wss:" : "ws:";
    const key = this.apiKey ? `?key=${encodeURIComponent(this.apiKey)}` : "";
    const ws = new WebSocket(`${proto}//${u.host}/ws${key}`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.emit({ type: "connection", connected: true });
    };
    ws.onmessage = (m) => {
      try {
        this.emit(JSON.parse(m.data) as BackendEvent);
      } catch {
        /* ignore malformed */
      }
    };
    ws.onclose = () => {
      this.ws = null;
      this.emit({ type: "connection", connected: false });
      if (!this.closed) setTimeout(() => this.connectWs(), Math.min(10000, 500 * 2 ** this.retry++));
    };
    ws.onerror = () => ws.close();
  }

  private emit(e: BackendEvent) {
    this.subs.forEach((cb) => cb(e));
  }

  async init(): Promise<BackendInfo> {
    const info = await this.req<BackendInfo>("GET", "/api/info");
    this.connectWs();
    return info;
  }
  getState = () => this.req<CellState>("GET", "/api/state");
  setPerturbation = (p: Perturbation) => this.req<CellState>("POST", "/api/perturbation", p);
  run = (minutes: number, dtMin = 1) => this.req<CellState>("POST", "/api/run", { minutes, dt: dtMin });
  reset = () => this.req<CellState>("POST", "/api/reset");
  getLevels = () => this.req<GeneLevels>("GET", "/api/levels");
  fork = (label: string) => this.req<ExperimentNode>("POST", "/api/fork", { label });
  checkout = (id: string) => this.req<CellState>("POST", "/api/checkout", { id });
  listExperiments = () => this.req<ExperimentNode[]>("GET", "/api/experiments");
  compare = (a: string, b: string) =>
    this.req<Comparison>("GET", `/api/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`);
  inspectGene = (id: string) => this.req<GeneInspection>("GET", `/api/gene/${encodeURIComponent(id)}`);
  inspectPathway = (id: string) => this.req<PathwayInspection>("GET", `/api/pathway/${encodeURIComponent(id)}`);
  pfba = (p: Perturbation) => this.req<{ growth: number; fluxes: Record<string, number> }>("POST", "/api/pfba", p);
  fva = (p: Perturbation, frac = 0.9, rxns?: string[]) =>
    this.req<Record<string, [number, number]>>("POST", "/api/fva", { perturbation: p, frac, rxns });
  findMinimalCutSets = (maxCardinality: number, targetPathway?: string) =>
    this.req<McsResult>("POST", "/api/mcs", { maxCardinality, targetPathway });
  proveMcsLean = (genes: string[]) => this.req<LeanResult>("POST", "/api/prove", { genes });
  async agentControl(action: "pause" | "resume" | "fork") {
    await this.req("POST", `/api/agent/${action}`);
  }

  subscribe(cb: (e: BackendEvent) => void) {
    this.subs.add(cb);
    return () => this.subs.delete(cb);
  }

  dispose() {
    this.closed = true;
    this.ws?.close();
  }
}
