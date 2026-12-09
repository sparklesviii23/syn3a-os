import { Component, useEffect, useId, useMemo, useState, useSyncExternalStore, type ErrorInfo, type ReactNode } from "react";
import type { Tone } from "./format";

/** The shell root, for portalling tooltips out of clip-path'd cards. */
export function useOsRoot(): HTMLElement | null {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setEl(document.querySelector<HTMLElement>(".os-root"));
  }, []);
  return el;
}

export function Chip({ tone = "mute", children, title, solid }: { tone?: Tone; children: ReactNode; title?: string; solid?: boolean }) {
  return (
    <span className="os-chip" data-tone={tone} data-solid={solid || undefined} title={title}>
      {children}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="os-kbd">{children}</kbd>;
}

/** Inline SVG sparkline. Fixed pixel size so nothing shifts when values change. */
export function Spark({
  values,
  w = 84,
  h = 22,
  tone = "info",
  domain,
  baseline: refLine,
}: {
  values: number[];
  w?: number;
  h?: number;
  tone?: Tone;
  domain?: [number, number];
  baseline?: number;
}) {
  const gid = useId();
  const { line, area, last } = useMemo(() => {
    const src = values.filter((v) => Number.isFinite(v));
    if (src.length < 2) return { line: "", area: "", last: null as null | [number, number] };
    const maxPts = 90;
    const stride = Math.max(1, Math.ceil(src.length / maxPts));
    const pts: number[] = [];
    for (let i = src.length - 1; i >= 0; i -= stride) pts.unshift(src[i]);
    let lo = domain ? domain[0] : Math.min(...pts);
    let hi = domain ? domain[1] : Math.max(...pts);
    if (refLine != null && !domain) {
      lo = Math.min(lo, refLine);
      hi = Math.max(hi, refLine);
    }
    if (hi - lo < 1e-9) {
      lo -= 0.5;
      hi += 0.5;
    }
    const pad = 2.5;
    const x = (i: number) => (i / (pts.length - 1)) * (w - 2) + 1;
    const y = (v: number) => h - pad - ((v - lo) / (hi - lo)) * (h - 2 * pad);
    const d = pts.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("");
    return {
      line: d,
      area: `${d}L${x(pts.length - 1).toFixed(1)} ${h}L${x(0).toFixed(1)} ${h}Z`,
      last: [x(pts.length - 1), y(pts[pts.length - 1])] as [number, number],
    };
  }, [values, w, h, domain, refLine]);

  const refY = useMemo(() => {
    if (refLine == null || !domain) return null;
    const [lo, hi] = domain;
    const pad = 2.5;
    return h - pad - ((refLine - lo) / (hi - lo || 1)) * (h - 2 * pad);
  }, [refLine, domain, h]);

  return (
    <svg className="os-spark" data-tone={tone} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--tone)" stopOpacity=".28" />
          <stop offset="1" stopColor="var(--tone)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {refY != null && <line x1="0" x2={w} y1={refY} y2={refY} className="os-spark-ref" />}
      {area && <path d={area} fill={`url(#${gid})`} />}
      {line && <path d={line} className="os-spark-line" />}
      {last && <circle cx={last[0]} cy={last[1]} r="1.8" className="os-spark-dot" />}
    </svg>
  );
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
  size,
}: {
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (v: T) => void;
  label: string;
  size?: "sm";
}) {
  return (
    <div className="os-seg" role="radiogroup" aria-label={label} data-size={size}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          title={o.title}
          className="os-seg-btn"
          data-on={o.value === value || undefined}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Keeps content mounted while it animates out. */
export function useDelayedUnmount(open: boolean, ms: number) {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const t = setTimeout(() => setMounted(false), ms);
    return () => clearTimeout(t);
  }, [open, ms]);
  return open || mounted;
}

const NARROW = "(max-width: 1179px)";
function subscribeNarrow(cb: () => void) {
  const mq = window.matchMedia(NARROW);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
export function useNarrow(): boolean {
  return useSyncExternalStore(
    subscribeNarrow,
    () => window.matchMedia(NARROW).matches,
    () => false,
  );
}

/** One broken panel must not blank the OS. */
export class PanelBoundary extends Component<{ name: string; children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) {
    return { err };
  }
  componentDidCatch(err: Error, info: ErrorInfo) {
    console.error(`[os] panel "${this.props.name}" crashed`, err, info.componentStack);
  }
  render() {
    if (this.state.err) {
      return (
        <div className="os-pad os-err" role="alert">
          <div className="os-label">Panel failed</div>
          <div className="os-mono os-dim">{this.state.err.message}</div>
          <button type="button" className="os-btn" onClick={() => this.setState({ err: null })}>
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Trap Tab inside a dialog and restore focus on close. */
export function useFocusTrap(ref: React.RefObject<HTMLElement | null>, active = true) {
  useEffect(() => {
    if (!active) return;
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !el) return;
      const f = [...el.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [href], select, textarea, [tabindex]:not([tabindex="-1"])')];
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [ref, active]);
}
