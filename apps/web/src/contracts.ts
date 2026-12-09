import type { ComponentType } from "react";

export type Mode = "lab" | "docking" | "os" | "undocking";
export type Theme = "obsidian" | "clinical";
export type ZoomLevel = "macro" | "meso" | "micro";

export interface Selection {
  kind: "gene" | "pathway" | "metabolite" | "reaction";
  /** gene: MMSYN1_ id; pathway: pathway id; reaction: iMB155 reaction id; metabolite: iMB155 met id */
  id: string;
}

export interface SlicerState {
  enabled: boolean;
  /** plane offset along its normal, in cell radii (-1..1) */
  offset: number;
  axis: "x" | "y" | "z";
}

/** Panels are registered in src/os/panels/index.ts and docked by the OS shell. */
export interface PanelDef {
  id: string;
  title: string;
  dock: "left" | "right" | "bottom";
  defaultOpen: boolean;
  component: ComponentType;
}
