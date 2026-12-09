import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import "../../styles/panels.css";

export type Tone = "cyan" | "amber" | "emerald" | "danger" | "dim";

/* ------------------------------------------------------------------ formatting */

export function fx(n: number | null | undefined, d = 2): string {
  return n === null || n === undefined || !Number.isFinite(n) ? "--" : n.toFixed(d);
}

/** compact numeric formatting that keeps a stable width for live values */
export function fnum(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "--";
  const a = Math.abs(n);
  if (a === 0) return "0";
  if (a >= 1000) return Math.round(n).toLocaleString("en-US");
  if (a >= 100) return n.toFixed(0);
  if (a >= 10) return n.toFixed(1);
  if (a >= 0.01) return n.toFixed(2);
  return n.toExponential(1);
}

export function fpct(n: number | null | undefined, d = 0): string {
  return n === null || n === undefined || !Number.isFinite(n) ? "--" : `${(n * 100).toFixed(d)}%`;
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

/* ------------------------------------------------------------------ icons */

const ic = { width: 12, height: 12, viewBox: "0 0 12 12", fill: "none", stroke: "currentColor", strokeWidth: 1.4, "aria-hidden": true } as const;
export const IconX = () => (
  <svg {...ic}><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" /></svg>
);
export const IconBack = () => (
  <svg {...ic}><path d="M7.5 2.5L3.5 6l4 3.5M3.5 6H10" /></svg>
);
export const IconChevron = () => (
  <svg {...ic} className="pn-chev"><path d="M4 2.5L7.5 6 4 9.5" /></svg>
);
export const IconCopy = () => (
  <svg {...ic}><rect x="3.5" y="3.5" width="6" height="6.5" rx="0.5" /><path d="M2 8V2.5a.5.5 0 0 1 .5-.5H7" /></svg>
);
export const IconSearch = () => (
  <svg {...ic} className="pn-search-ic"><circle cx="5" cy="5" r="3" /><path d="M7.3 7.3L10 10" /></svg>
);
export const IconDownload = () => (
  <svg {...ic}><path d="M6 1.5v6M3.5 5.5L6 8l2.5-2.5M2 10h8" /></svg>
);
export const IconReset = () => (
  <svg {...ic}><path d="M2.5 6a3.5 3.5 0 1 0 1.2-2.6M2.5 1.8V4h2.2" /></svg>
);

/* ------------------------------------------------------------------ hooks */

/** Trailing-edge debounce. A pending call is flushed (not dropped) on unmount. */
export function useDebouncedCallback<A extends unknown[]>(fn: (...a: A) => void, ms: number): (...a: A) => void {
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<A | null>(null);
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
        if (pending.current) fnRef.current(...pending.current);
      }
    },
    [],
  );
  return useCallback(
    (...a: A) => {
      pending.current = a;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        const p = pending.current;
        pending.current = null;
        if (p) fnRef.current(...p);
      }, ms);
    },
    [ms],
  );
}

/**
 * Optimistic draft for a control that commits through the (slow) engine.
 * Shows the draft while the user edits and until the commit resolves, then falls back to the store value.
 */
export function useDraft<T>(
  stored: T,
  commit: (v: T) => Promise<unknown> | void,
  ms = 150,
): { value: T; set: (v: T) => void; editing: boolean } {
  const [draft, setDraft] = useState<{ v: T } | null>(null);
  const latest = useRef<{ v: T } | null>(null);
  const run = useDebouncedCallback(async (box: { v: T }) => {
    try {
      await commit(box.v);
    } finally {
      if (latest.current === box) {
        latest.current = null;
        setDraft(null);
      }
    }
  }, ms);
  const set = useCallback(
    (v: T) => {
      const box = { v };
      latest.current = box;
      setDraft(box);
      run(box);
    },
    [run],
  );
  return { value: draft ? draft.v : stored, set, editing: draft !== null };
}

/** Poll an async function at ~`ms`, restarting immediately when `deps` change. Stale results are dropped. */
export function usePoll<T>(fn: () => Promise<T>, deps: readonly unknown[], ms = 1000, resetKey: unknown = null): { data: T | null; error: string | null } {
  const [res, setRes] = useState<{ data: T | null; error: string | null; key: unknown }>({ data: null, error: null, key: resetKey });
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const data = await fn();
        if (alive) setRes({ data, error: null, key: resetKey });
      } catch (e) {
        if (alive) setRes((r) => ({ data: r.key === resetKey ? r.data : null, error: (e as Error).message, key: resetKey }));
      } finally {
        if (alive) timer = setTimeout(tick, document.hidden ? ms * 3 : ms);
      }
    };
    void tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  // data of a previous resetKey (another gene/pathway) is never shown
  return res.key === resetKey ? { data: res.data, error: res.error } : { data: null, error: null };
}

/** Serialize async work so read-modify-write store actions cannot interleave. */
let chain: Promise<unknown> = Promise.resolve();
export function serial(fn: () => Promise<unknown>, onError?: (msg: string | null) => void): Promise<void> {
  const next = chain.then(async () => {
    try {
      await fn();
      onError?.(null);
    } catch (e) {
      console.error("[panels]", e);
      onError?.((e as Error).message);
    }
  });
  chain = next;
  return next;
}

/* ------------------------------------------------------------------ small components */

export function SearchBox({
  value,
  onChange,
  placeholder,
  label,
  onKeyDown,
  inputRef,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  label: string;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  return (
    <div className="pn-search" role="search">
      <IconSearch />
      <input
        ref={inputRef}
        type="text"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && value) {
            e.stopPropagation();
            onChange("");
          }
          onKeyDown?.(e);
        }}
      />
      {value && (
        <button type="button" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => onChange("")}>
          <IconX />
        </button>
      )}
    </div>
  );
}

/** Horizontal meter. `value` and `refValue` are in the same units as `max`. */
export function Bar({
  value,
  max = 1,
  refValue,
  tone = "cyan",
  label,
  large,
  ghost,
}: {
  value: number;
  max?: number;
  refValue?: number | null;
  tone?: Tone;
  label?: string;
  large?: boolean;
  ghost?: boolean;
}) {
  const w = max > 0 && Number.isFinite(value) ? clamp(value / max, 0, 1) * 100 : 0;
  const r = refValue !== null && refValue !== undefined && max > 0 ? clamp(refValue / max, 0, 1) * 100 : null;
  return (
    <div
      className={`pn-bar${large ? " lg" : ""}${ghost ? " ref" : ""}`}
      role={label ? "meter" : undefined}
      aria-label={label}
      aria-valuemin={label ? 0 : undefined}
      aria-valuemax={label ? max : undefined}
      aria-valuenow={label ? Number(value.toFixed(4)) : undefined}
      aria-hidden={label ? undefined : true}
    >
      <i className={`t-${tone}`} style={{ width: `${w}%` }} />
      {r !== null && <b style={{ left: `${r}%` }} />}
    </div>
  );
}

export function Tag({ tone = "dim", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className={`pn-tag t-${tone}`} title={title}>
      {children}
    </span>
  );
}

export function Chip({
  children,
  active,
  tone,
  title,
  onClick,
  onRemove,
  removeLabel,
  pressed,
}: {
  children: ReactNode;
  active?: boolean;
  tone?: Tone;
  title?: string;
  onClick?: () => void;
  onRemove?: () => void;
  removeLabel?: string;
  /** toggle semantics for filter chips */
  pressed?: boolean;
}) {
  return (
    <span className={`pn-chip${active ? " on" : ""}${tone ? ` t-${tone}` : ""}`}>
      <button type="button" title={title} onClick={onClick} aria-pressed={pressed} disabled={!onClick}>
        {children}
      </button>
      {onRemove && (
        <button type="button" className="pn-chip-x" aria-label={removeLabel ?? "Remove"} title={removeLabel ?? "Remove"} onClick={onRemove}>
          <IconX />
        </button>
      )}
    </span>
  );
}

export function Dot({ tone }: { tone: Tone }) {
  return <span className={`pn-dot t-${tone}`} aria-hidden />;
}

export function InfoButton({ open, onClick, label = "Explain" }: { open: boolean; onClick: () => void; label?: string }) {
  return (
    <button type="button" className="pn-info" aria-expanded={open} aria-label={label} title={label} onClick={onClick}>
      i
    </button>
  );
}

/** Collapsible section; children are unmounted while closed unless `keepMounted`. */
export function Section({
  title,
  defaultOpen = true,
  right,
  children,
  keepMounted,
  onToggle,
}: {
  title: string;
  defaultOpen?: boolean;
  right?: ReactNode;
  children: ReactNode;
  keepMounted?: boolean;
  onToggle?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section className="pn-sec">
      <div className="pn-sec-hd">
        <button
          type="button"
          className="pn-sec-h"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => {
            setOpen(!open);
            onToggle?.(!open);
          }}
        >
          <IconChevron />
          <span>{title}</span>
        </button>
        {right && <span className="pn-sec-r">{right}</span>}
      </div>
      {(open || keepMounted) && (
        <div id={id} className="pn-sec-b" hidden={!open}>
          {children}
        </div>
      )}
    </section>
  );
}

export function CopyButton({ text, label, children }: { text: string | (() => string); label: string; children?: ReactNode }) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const onClick = async () => {
    const s = typeof text === "function" ? text() : text;
    try {
      await navigator.clipboard.writeText(s);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = s;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } catch {
        /* clipboard unavailable */
      }
      ta.remove();
    }
    setDone(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setDone(false), 1200);
  };
  if (children) {
    return (
      <button type="button" className="pn-btn sm" onClick={onClick} aria-label={label} title={label}>
        <IconCopy />
        {done ? "copied" : children}
      </button>
    );
  }
  return (
    <button type="button" className="pn-ibtn" onClick={onClick} aria-label={label} title={done ? "copied" : label}>
      <IconCopy />
    </button>
  );
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string; title?: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="pn-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={o.value === value} title={o.title} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Loading({ what = "model data" }: { what?: string }) {
  return (
    <div className="pn">
      <div className="pn-empty">
        <span className="pn-spin" /> loading {what}
      </div>
    </div>
  );
}

export function downloadText(filename: string, text: string, mime = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
