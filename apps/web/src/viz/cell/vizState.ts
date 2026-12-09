import type { Theme } from "../../contracts";
import type { World } from "./population";

export interface SelSets {
  genes: Set<number>;
  structural: boolean;
  reactions: Set<string>;
  metabolites: Set<string>;
  pathways: Set<string>;
}
export const emptySets = (): SelSets => ({ genes: new Set(), structural: false, reactions: new Set(), metabolites: new Set(), pathways: new Set() });

/** frame-level shared visual state (mutated by <Driver/>, read by other components inside useFrame) */
export const V = {
  world: null as World | null,
  theme: "obsidian" as Theme,
  /** smoothed world radius of the cell (units; 10 = 200 nm) */
  R: 10,
  pinch: 0,
  wobble: 0,
  shrink: 0,
  motion: 1,
  /** seconds since lysis started (-1 = intact) */
  lysisT: -1,
  meso: 0,
  focus: 0,
  camDist: 34,
  camRatio: 3.4,
  sel: emptySets(),
  probe: emptySets(),
  probeActive: false,
  hasSelection: false,
  selKind: null as string | null,
  fracV: 1,
  fracRib: 1,
  fracMem: 1,
  energy: 1,
  lipid: 1,
  integrity: 1,
  muRatio: 1,
  phase: "growing" as string,
  knocked: new Set<number>(),
  sliceSign: 1,
  /** per-reaction wild-type flux baseline captured while the perturbation is empty */
  wtFlux: new Map<string, number>(),
  /** hover / probe screen targets are managed by components */
  clock: 0,
};

/** hover target published by the picker, consumed by the HUD tooltip */
export interface Hover { gene: number; x: number; y: number; kind: string; label?: string; sub?: string }
export const hoverBus = {
  value: null as Hover | null,
  listeners: new Set<() => void>(),
  set(h: Hover | null) {
    const a = this.value;
    if (a === h || (a && h && a.gene === h.gene && a.label === h.label && Math.abs(a.x - h.x) < 2 && Math.abs(a.y - h.y) < 2)) return;
    this.value = h;
    for (const l of this.listeners) l();
  },
};

/** imperative camera hooks registered by <CameraRig/> for the HUD */
export const camApi = {
  flyTo: null as null | ((z: "macro" | "meso" | "micro") => void),
};
