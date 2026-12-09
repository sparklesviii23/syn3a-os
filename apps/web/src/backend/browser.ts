import type { Backend, BackendEvent, BackendInfo } from "./types";
import { NeedsLocalError } from "./types";

/** Backend running the TS engine inside a Web Worker (HiGHS WASM). */
export class BrowserBackend implements Backend {
  readonly kind = "browser" as const;
  private w: Worker;
  private pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>();
  private seq = 1;
  private subs = new Set<(e: BackendEvent) => void>();

  constructor() {
    this.w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.w.onmessage = (ev) => {
      const { id, result, error } = ev.data;
      const p = this.pending.get(id);
      if (!p) return;
      this.pending.delete(id);
      error ? p.rej(new Error(error)) : p.res(result);
    };
  }

  private call<T>(method: string, ...args: unknown[]): Promise<T> {
    return new Promise((res, rej) => {
      const id = this.seq++;
      this.pending.set(id, { res, rej });
      this.w.postMessage({ id, method, args });
    });
  }

  init() {
    return this.call<BackendInfo>("init", import.meta.env.BASE_URL.replace(/\/$/, ""));
  }
  getState = () => this.call<any>("getState");
  setPerturbation = (p: any) => this.call<any>("setPerturbation", p);
  run = (m: number, dt?: number) => this.call<any>("run", m, dt);
  reset = () => this.call<any>("reset");
  getLevels = () => this.call<any>("getLevels");
  fork = (l: string) => this.call<any>("fork", l);
  checkout = (id: string) => this.call<any>("checkout", id);
  listExperiments = () => this.call<any>("listExperiments");
  compare = (a: string, b: string) => this.call<any>("compare", a, b);
  inspectGene = (id: string) => this.call<any>("inspectGene", id);
  inspectPathway = (id: string) => this.call<any>("inspectPathway", id);
  pfba = (p: any) => this.call<any>("pfba", p);
  fva = (p: any, f?: number, r?: string[]) => this.call<any>("fva", p, f, r);
  findMinimalCutSets(): Promise<never> {
    return Promise.reject(new NeedsLocalError("Minimal cut set search"));
  }
  proveMcsLean(): Promise<never> {
    return Promise.reject(new NeedsLocalError("Lean 4 verification"));
  }
  subscribe(cb: (e: BackendEvent) => void) {
    this.subs.add(cb);
    return () => this.subs.delete(cb);
  }
}
