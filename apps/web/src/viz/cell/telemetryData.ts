export interface RingSpec { key: string; k: number; col: [number, number, number]; colClin: [number, number, number]; span: number; segs?: number }
export const RINGS: RingSpec[] = [
  { key: "atp", k: 1.14, col: [1.0, 0.71, 0.28], colClin: [0.78, 0.47, 0.04], span: 0.74 },
  { key: "mu", k: 1.23, col: [0.24, 1.0, 0.69], colClin: [0.04, 0.62, 0.42], span: 0.74 },
  { key: "mem", k: 1.32, col: [0.22, 0.88, 1.0], colClin: [0.04, 0.56, 0.72], span: 0.74 },
  { key: "div", k: 1.41, col: [0.7, 0.55, 1.0], colClin: [0.45, 0.3, 0.8], span: 0.74 },
  { key: "phase", k: 1.51, col: [0.82, 0.93, 1.0], colClin: [0.3, 0.4, 0.5], span: 1, segs: 6 },
];
export const PHASES = ["growing", "dividing", "stressed", "arrested", "starving", "lysed"];
export const OUTER = 1.58;

/** screen-space layout handle for the DOM labels (written every frame from inside the canvas) */
export const hud = {
  cx: 0, cy: 0, rpx: 100, w: 1, h: 1, alpha: 1,
  listeners: new Set<() => void>(),
};


/** ring radii are laid out against this cell radius so the layout stays stable while the cell grows */
export const ringBase = (R: number) => Math.max(R, 11.2);
