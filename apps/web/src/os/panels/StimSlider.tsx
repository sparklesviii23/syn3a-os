import { useStore } from "../../store";
import { IconReset, serial, useDraft } from "./ui";

export const STIM_MIN = 0.1;
export const STIM_MAX = 3;
const LN_SPAN = Math.log(STIM_MAX / STIM_MIN);
/** position of 1x on the log slider, 0..1 */
export const STIM_UNITY = Math.log(1 / STIM_MIN) / LN_SPAN;

export const multToPos = (m: number) => Math.log(Math.min(STIM_MAX, Math.max(STIM_MIN, m)) / STIM_MIN) / LN_SPAN;
export function posToMult(t: number): number {
  const m = STIM_MIN * Math.exp(t * LN_SPAN);
  return Math.abs(m - 1) < 0.035 ? 1 : Math.round(m * 100) / 100;
}
export const fmtMult = (m: number) => `${m.toFixed(2)}×`;

export interface StimControl {
  id: string;
  /** multiplier shown (draft while editing/committing, else the store value) */
  value: number;
  /** stored multiplier, undefined when the pathway is not stimulated */
  stored: number | undefined;
  set: (m: number) => void;
  reset: () => void;
}

/**
 * State of one stimulation multiplier. Commits are debounced to 150 ms (each one re-solves FBA in the engine)
 * and serialized with the other panel actions.
 */
export function useStimControl(id: string, onError?: (m: string | null) => void): StimControl {
  const stored = useStore((s) => s.state?.perturbation.stimulate[id]);
  const { value, set } = useDraft<number>(stored ?? 1, (m) => serial(() => useStore.getState().stimulate(id, m === 1 ? null : m), onError), 150);
  return {
    id,
    value,
    stored,
    set,
    reset: () => set(1),
  };
}

/** Log-scale 0.1x..3x range input. Double-click returns to 1x. */
export function StimRange({ ctl, label, disabled, className = "" }: { ctl: StimControl; label: string; disabled?: boolean; className?: string }) {
  return (
    <span className={`pn-range ${className}`}>
      <input
        type="range"
        min={0}
        max={1}
        step={0.002}
        value={multToPos(ctl.value)}
        disabled={disabled}
        aria-label={`${label} stimulation multiplier`}
        aria-valuetext={fmtMult(ctl.value)}
        onChange={(e) => ctl.set(posToMult(parseFloat(e.target.value)))}
        onDoubleClick={() => ctl.set(1)}
      />
      <span className="tick" style={{ left: `calc(${STIM_UNITY * 100}% + ${(0.5 - STIM_UNITY) * 12}px)` }} aria-hidden />
    </span>
  );
}

export function StimResetButton({ ctl, label }: { ctl: StimControl; label: string }) {
  return (
    <button
      type="button"
      className="pn-ibtn"
      style={{ visibility: ctl.stored !== undefined || ctl.value !== 1 ? "visible" : "hidden" }}
      aria-label={`Reset ${label} stimulation to 1x`}
      title="Reset to 1x"
      onClick={ctl.reset}
    >
      <IconReset />
    </button>
  );
}
