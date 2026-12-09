import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useStore } from "../../store";
import { search, type Cmd } from "./commands";
import type { Tone } from "./format";
import { Icon } from "./icons";
import { toast, useShell } from "./shellStore";
import { Chip, Kbd, useFocusTrap } from "./ui";

interface Step {
  cmd: Cmd;
  value: string;
  error: string | null;
}

function resultTone(msg: string): Tone {
  if (/non-viable|failed|error/i.test(msg)) return "warn";
  if (/already|first|still/i.test(msg)) return "info";
  return "ok";
}

export default function CommandPalette() {
  const setPalette = useStore((s) => s.setPalette);
  const data = useStore((s) => s.data);
  const recents = useShell((s) => s.recents);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [step, setStep] = useState<Step | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef);

  const results = useMemo(() => search(query, recents), [query, recents, data]);
  const flat = useMemo(() => results.groups.flatMap((g) => g.items), [results]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    inputRef.current?.focus();
  }, [step]);
  useEffect(() => {
    listRef.current?.querySelector("[data-active=true]")?.scrollIntoView({ block: "nearest" });
  }, [active, results]);

  const close = () => setPalette(false);

  const exec = async (cmd: Cmd, arg?: number | string) => {
    if (cmd.arg && arg === undefined) {
      setStep({ cmd, value: cmd.arg.initial, error: null });
      return;
    }
    setBusy(true);
    try {
      const msg = await cmd.run(arg);
      useShell.getState().pushRecent(cmd.id);
      close();
      if (msg) toast(msg, resultTone(msg));
    } catch (e) {
      setBusy(false);
      toast(`${cmd.title}${cmd.strong ? " " + cmd.strong : ""}: ${(e as Error).message}`, "bad");
    }
  };

  const submitStep = () => {
    if (!step?.cmd.arg) return;
    const r = step.cmd.arg.parse(step.value);
    if ("error" in r) {
      setStep({ ...step, error: r.error });
      return;
    }
    void exec(step.cmd, r.value);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Tab") {
      e.preventDefault();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (step) setStep(null);
      else close();
      return;
    }
    if (busy) return;
    if (step) {
      if (e.key === "Enter") {
        e.preventDefault();
        submitStep();
      } else if (e.key === "Backspace" && step.value === "") {
        setStep(null);
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (flat.length ? (a + 1) % flat.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (flat.length ? (a - 1 + flat.length) % flat.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const c = flat[active];
      if (c) void exec(c);
    }
  };

  let idx = -1;
  return (
    <div className="os-modal" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={dialogRef} className="os-card os-pal" role="dialog" aria-modal="true" aria-label="Command palette" onKeyDown={onKey}>
        <div className="os-pal-input">
          <Icon name="search" size={16} />
          {step ? (
            <>
              <span className="os-pal-step">
                <Chip tone="info">{step.cmd.title}{step.cmd.strong ? ` · ${step.cmd.strong}` : ""}</Chip>
              </span>
              <label className="os-pal-arglabel" htmlFor="os-pal-arg">{step.cmd.arg!.label}</label>
              <input
                id="os-pal-arg"
                ref={inputRef}
                className="os-pal-field os-mono"
                value={step.value}
                placeholder={step.cmd.arg!.placeholder}
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setStep({ ...step, value: e.target.value, error: null })}
              />
              {step.cmd.arg!.unit && <span className="os-unit">{step.cmd.arg!.unit}</span>}
            </>
          ) : (
            <input
              ref={inputRef}
              className="os-pal-field"
              value={query}
              placeholder="Search genes, pathways, media, commands…  try “ko pgi”, “media glucose”, “theme”"
              role="combobox"
              aria-expanded="true"
              aria-controls="os-pal-list"
              aria-activedescendant={flat[active] ? `os-pal-opt-${active}` : undefined}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          <Kbd>esc</Kbd>
        </div>

        {step ? (
          <div className="os-pal-hint">
            {step.error ? <span className="os-err">{step.error}</span> : <span>{step.cmd.arg!.help ?? step.cmd.sub ?? ""}</span>}
            <button type="button" className="os-btn os-btn-primary" onClick={submitStep} disabled={busy}>
              Apply
            </button>
          </div>
        ) : (
          <ul id="os-pal-list" ref={listRef} className="os-pal-list" role="listbox" aria-label="Results">
            {results.note && <li className="os-pal-note os-dim">{results.note}</li>}
            {results.groups.map((g) => (
              <li key={g.title} role="presentation" className="os-pal-group">
                <div className="os-pal-gtitle os-label">{g.title}</div>
                <ul role="presentation">
                  {g.items.map((c) => {
                    idx++;
                    const i = idx;
                    return (
                      <li
                        key={c.id}
                        id={`os-pal-opt-${i}`}
                        role="option"
                        aria-selected={i === active}
                        data-active={i === active}
                        className="os-pal-item"
                        onMouseMove={() => i !== active && setActive(i)}
                        onClick={() => void exec(c)}
                      >
                        <span className="os-pal-glyph">
                          <Icon name={c.glyph} size={15} />
                        </span>
                        <span className="os-pal-main">
                          <span className="os-pal-title">
                            {c.title}
                            {c.strong && <> <b>{c.strong}</b></>}
                            {c.arg && <span className="os-pal-ellipsis">…</span>}
                          </span>
                          {c.sub && <span className="os-pal-sub">{c.sub}</span>}
                        </span>
                        <span className="os-pal-chips">
                          {c.chips?.map((ch) => (
                            <Chip key={ch.text} tone={ch.tone} title={ch.title}>
                              {ch.text}
                            </Chip>
                          ))}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        )}

        <footer className="os-pal-foot">
          {step ? (
            <>
              <span><Kbd>↵</Kbd> apply</span>
              <span><Kbd>esc</Kbd> back</span>
            </>
          ) : (
            <>
              <span><Kbd>↑</Kbd><Kbd>↓</Kbd> navigate</span>
              <span><Kbd>↵</Kbd> run</span>
              <span><Kbd>esc</Kbd> close</span>
              <span className="os-grow" />
              <span className="os-dim">iMB155 = real FBA phenotype · module = modelling assumption</span>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
