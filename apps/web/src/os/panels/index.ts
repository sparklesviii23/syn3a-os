import type { PanelDef } from "../../contracts";
import PerturbPanel from "./PerturbPanel";
import GenePanel from "./GenePanel";
import PathwayPanel from "./PathwayPanel";
import McsPanel from "./McsPanel";

/** Panel registry, in display order. The OS shell renders these in collapsible docks. */
export const PANELS: PanelDef[] = [
  { id: "perturb", title: "Perturbation workbench", dock: "left", defaultOpen: true, component: PerturbPanel },
  { id: "genes", title: "Genes", dock: "right", defaultOpen: true, component: GenePanel },
  { id: "pathways", title: "Pathways", dock: "right", defaultOpen: false, component: PathwayPanel },
  { id: "mcs", title: "Synthetic lethality", dock: "bottom", defaultOpen: false, component: McsPanel },
];
