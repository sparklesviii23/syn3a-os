import type { Phase } from "@syn3a/engine";

/** Semantic colour tone; resolved to a CSS variable by `[data-tone]` in os.css. */
export type Tone = "ok" | "info" | "warn" | "hot" | "mute" | "bad" | "agent";

export const DASH = "—";

export const fmt = (n: number | null | undefined, d = 2): string =>
  n == null || !Number.isFinite(n) ? DASH : n.toFixed(d);

export const fmtPct = (ratio: number | null | undefined, d = 0): string =>
  ratio == null || !Number.isFinite(ratio) ? DASH : `${(ratio * 100).toFixed(d)}%`;

/** sim minutes -> "12.3 h" or "45.0 min" */
export function fmtDur(min: number | null | undefined): string {
  if (min == null || !Number.isFinite(min)) return DASH;
  return Math.abs(min) >= 120 ? `${(min / 60).toFixed(1)} h` : `${min.toFixed(1)} min`;
}

/** doubling time (hours) -> "2.03 h" | "47 min" | em dash */
export function fmtDoubling(h: number | null | undefined): string {
  if (h == null || !Number.isFinite(h) || h <= 0) return DASH;
  return h >= 1 ? `${h.toFixed(2)} h` : `${(h * 60).toFixed(0)} min`;
}

/** doubling time in hours from a growth rate (1/h); null when the cell is not growing */
export function doublingFromMu(mu: number): number | null {
  return mu > 1e-3 ? Math.LN2 / mu : null;
}

export function clock(ts: number): string {
  const ms = ts < 1e11 ? ts * 1000 : ts;
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export const PHASE_META: Record<Phase, { label: string; tone: Tone; note: string }> = {
  growing: { label: "Growing", tone: "ok", note: "Balanced growth" },
  dividing: { label: "Dividing", tone: "info", note: "Septation in progress" },
  stressed: { label: "Stressed", tone: "warn", note: "Reduced energy or capacity" },
  starving: { label: "Starving", tone: "hot", note: "ATP supply collapsing" },
  arrested: { label: "Arrested", tone: "mute", note: "Growth arrested" },
  lysed: { label: "Lysed", tone: "bad", note: "Membrane failure" },
};

export function phaseMeta(phase: string | undefined) {
  return (phase && PHASE_META[phase as Phase]) || { label: phase ?? DASH, tone: "mute" as Tone, note: "" };
}

export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function plural(n: number, one: string, many = one + "s") {
  return `${n} ${n === 1 ? one : many}`;
}

export function truncate(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
