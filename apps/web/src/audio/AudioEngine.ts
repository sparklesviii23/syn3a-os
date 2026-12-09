import { useStore } from "../store";
import { Player } from "./player";

/**
 * Procedural violin + piano nocturne (Web Audio only; no samples, no network).
 *
 * - Nothing is created before `start()` (call it from a user gesture; the lab does on the first pointerdown).
 * - Follows `store.audioMuted` (smooth ramp) and the console focus state (mode docking/os with dock > 0.5):
 *   low-pass 20 kHz -> ~900 Hz over ~2 s and a slightly lower level.
 * - Scheduling is done a few seconds ahead from a timer; after ~8 s of mute the timer stops and the context is
 *   suspended (nothing is generated, nothing leaks), and it resumes seamlessly on unmute.
 * - Never throws: if the AudioContext is unavailable or blocked, every call is a no-op.
 */

const GENERATE_AHEAD = 8; // seconds of score events kept queued
const REALIZE_AHEAD = 3; // seconds of audio nodes created in advance
const SLEEP_AFTER_MUTE_MS = 8000;

class Engine {
  private ctx: AudioContext | null = null;
  private player: Player | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private muted = false;
  private focus = false;
  private mutedAt = 0;
  private sleeping = false;
  private starting: Promise<void> | null = null;
  private unlock: (() => void) | null = null;

  constructor() {
    try {
      this.muted = useStore.getState().audioMuted;
      this.focus = Engine.focusOf(useStore.getState());
      if (this.muted) this.mutedAt = performance.now();
    } catch {
      /* store not ready: defaults */
    }
  }

  static focusOf(s: { mode: string; dock: number }): boolean {
    if (s.mode === "os") return true;
    return (s.mode === "docking" || s.mode === "undocking") && s.dock > 0.5;
  }

  /** Create the context and start the piece. Safe to call repeatedly. */
  start(): Promise<void> {
    if (this.starting) {
      this.nudge();
      return this.starting;
    }
    this.starting = (async () => {
      try {
        const AC: typeof AudioContext | undefined =
          window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AC) return;
        const ctx = new AC({ latencyHint: "playback" });
        const player = new Player(ctx, { muted: this.muted, focus: this.focus });
        player.out.connect(ctx.destination);
        player.begin(ctx.currentTime + 0.7);
        this.ctx = ctx;
        this.player = player;
        this.installUnlock(ctx);
        await ctx.resume().catch(() => undefined);
        this.pump();
        this.timer = setInterval(this.pump, 250);
      } catch (e) {
        console.warn("[audio] unavailable:", e);
        this.ctx = null;
        this.player = null;
      }
    })();
    return this.starting;
  }

  /** autoplay policies: keep trying on every gesture until the context actually runs */
  private installUnlock(ctx: AudioContext) {
    if (ctx.state === "running") return;
    const events = ["pointerdown", "keydown", "touchend", "click"] as const;
    const off = () => {
      for (const e of events) window.removeEventListener(e, fn, true);
      this.unlock = null;
    };
    const fn = () => {
      if (this.sleeping) return;
      void ctx.resume().then(() => {
        if (ctx.state === "running") off();
      }, () => undefined);
    };
    for (const e of events) window.addEventListener(e, fn, true);
    this.unlock = off;
    ctx.addEventListener("statechange", () => {
      if (ctx.state === "running") off();
    });
  }

  private nudge() {
    if (this.ctx && this.ctx.state === "suspended" && !this.sleeping) void this.ctx.resume().catch(() => undefined);
  }

  private pump = () => {
    const ctx = this.ctx;
    const player = this.player;
    if (!ctx || !player || ctx.state === "closed") return;
    try {
      const now = ctx.currentTime;
      player.generate(now + GENERATE_AHEAD);
      player.realize(now + REALIZE_AHEAD, now);
      if (this.muted && this.mutedAt && performance.now() - this.mutedAt > SLEEP_AFTER_MUTE_MS) this.sleep();
    } catch (e) {
      console.warn("[audio] scheduler error:", e);
    }
  };

  private sleep() {
    if (this.sleeping || !this.ctx) return;
    this.sleeping = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    void this.ctx.suspend().catch(() => undefined);
  }

  private wake() {
    if (!this.sleeping || !this.ctx) return;
    this.sleeping = false;
    void this.ctx.resume().catch(() => undefined);
    if (!this.timer) this.timer = setInterval(this.pump, 250);
    this.pump();
  }

  setMuted(m: boolean) {
    if (m === this.muted) return;
    this.muted = m;
    this.mutedAt = m ? performance.now() : 0;
    try {
      this.player?.setMuted(m);
      if (!m) {
        this.wake();
        this.nudge();
      }
    } catch (e) {
      console.warn("[audio] mute:", e);
    }
  }

  /** true = calm console focus (low-passed, a little quieter) */
  setFocus(f: boolean) {
    if (f === this.focus) return;
    this.focus = f;
    try {
      this.player?.setFocus(f);
    } catch (e) {
      console.warn("[audio] focus:", e);
    }
  }

  dispose() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.unlock?.();
    this.player?.dispose();
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.player = null;
  }
}

const engine = new Engine();

export const audio = {
  start: () => engine.start(),
  setMuted: (b: boolean) => engine.setMuted(b),
  /** true = console focus state (low-passed, quieter) */
  setFocus: (f: boolean) => engine.setFocus(f),
};

// follow the store: mute button / OS control and the dock transition
const unsubscribe = useStore.subscribe((s, p) => {
  if (s.audioMuted !== p.audioMuted) engine.setMuted(s.audioMuted);
  if (s.mode !== p.mode || s.dock !== p.dock) engine.setFocus(Engine.focusOf(s));
});

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    unsubscribe();
    engine.dispose();
  });
}
