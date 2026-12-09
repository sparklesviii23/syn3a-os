import type { MediaRecord, PathwayRecord } from "@syn3a/engine";
import type { ZoomLevel } from "../../contracts";
import { useStore } from "../../store";
import { geneIndex, geneKind, scoreFields, type GeneEntry, type SearchField } from "./genes";
import type { Tone } from "./format";
import type { IconName } from "./icons";
import { getPanels } from "./registry";
import { useShell } from "./shellStore";

export interface CmdChip {
  text: string;
  tone: Tone;
  title?: string;
}

export interface CmdArg {
  label: string;
  unit?: string;
  placeholder: string;
  initial: string;
  help?: string;
  parse(raw: string): { value: number | string } | { error: string };
}

export interface Cmd {
  id: string;
  title: string;
  /** emphasised part of the title (gene / pathway / compound name) */
  strong?: string;
  sub?: string;
  group: string;
  glyph: IconName;
  chips?: CmdChip[];
  keys: string;
  arg?: CmdArg;
  run(arg?: number | string): Promise<string | void> | string | void;
}

export interface Results {
  groups: { title: string; items: Cmd[] }[];
  note?: string;
}

const S = () => useStore.getState();

function ready() {
  const s = S();
  if (!s.backend || !s.state) throw new Error("Engine is still starting");
  return s;
}

function steadyLine(): string {
  const st = S().state?.steady;
  if (!st) return "";
  const r = st.growthRatio;
  const pct = (r * 100).toFixed(r < 0.1 ? 1 : 0);
  const blocked = st.blockedModules.length ? ` · blocked ${st.blockedModules.join(", ")}` : "";
  return ` · steady μ ${pct}% of WT${st.viable ? "" : " (non-viable)"}${blocked}`;
}

const pert = () => S().state?.perturbation;
const isKO = (e: GeneEntry) => (pert()?.knockouts ?? []).some((k) => k === e.rec.mm || k === e.rec.locus || k.toLowerCase() === e.label.toLowerCase());

// ---------------------------------------------------------------- entity commands

function geneChips(e: GeneEntry, ko: boolean): CmdChip[] {
  const k = geneKind(e);
  const chips: CmdChip[] = [];
  if (ko) chips.push({ text: "knocked out", tone: "bad" });
  chips.push({ text: e.rec.category || "uncategorised", tone: "mute" }, { text: k.text, tone: k.tone, title: k.detail });
  return chips;
}

const geneSub = (e: GeneEntry) => `${e.rec.locus} · ${e.rec.mm}${e.rec.product ? " · " + e.rec.product : ""}`;

function koCmd(e: GeneEntry): Cmd {
  const ko = isKO(e);
  return {
    id: `ko:${e.rec.mm}`,
    title: "Knock out",
    strong: e.label,
    sub: geneSub(e),
    group: "Genes",
    glyph: "close",
    chips: geneChips(e, ko),
    keys: "knock out knockout ko delete disable",
    async run() {
      const s = ready();
      if (isKO(e)) return `${e.label} is already knocked out`;
      await s.knockout([e.rec.mm], true);
      return `Knocked out ${e.label}${steadyLine()}`;
    },
  };
}

function restoreCmd(e: GeneEntry): Cmd {
  return {
    id: `restore:${e.rec.mm}`,
    title: "Restore",
    strong: e.label,
    sub: geneSub(e),
    group: "Genes",
    glyph: "reset",
    chips: geneChips(e, isKO(e)),
    keys: "restore rescue undo knock in",
    async run() {
      await ready().knockout([e.rec.mm], false);
      return `Restored ${e.label}${steadyLine()}`;
    },
  };
}

function selectGeneCmd(e: GeneEntry): Cmd {
  return {
    id: `selg:${e.rec.mm}`,
    title: "Select gene",
    strong: e.label,
    sub: geneSub(e),
    group: "Genes",
    glyph: "dna",
    chips: geneChips(e, isKO(e)),
    keys: "select gene inspect go to",
    run() {
      S().select({ kind: "gene", id: e.rec.mm });
      return `Selected ${e.label} (${e.rec.locus})`;
    },
  };
}

function selectPathwayCmd(p: PathwayRecord): Cmd {
  return {
    id: `selp:${p.id}`,
    title: "Select pathway",
    strong: p.name,
    sub: `${p.reactions.length} reactions · ${p.genes.length} genes`,
    group: "Pathways",
    glyph: "link",
    keys: "select pathway inspect go to",
    run() {
      S().select({ kind: "pathway", id: p.id });
      return `Selected pathway ${p.name}`;
    },
  };
}

const parseMultiplier: CmdArg["parse"] = (raw) => {
  const n = Number(raw.trim().replace(/^[x×*]/i, "").replace(/[x×]$/i, ""));
  if (!Number.isFinite(n)) return { error: "Enter a number, e.g. 2 or 0.5" };
  if (n < 0 || n > 10) return { error: "Multiplier must be between 0 and 10" };
  return { value: n };
};

function stimCmd(p: PathwayRecord): Cmd {
  const cur = pert()?.stimulate[p.id] ?? pert()?.stimulate[p.name];
  return {
    id: `stim:${p.id}`,
    title: "Stimulate pathway",
    strong: p.name,
    sub: cur != null ? `currently ×${cur}` : `${p.reactions.length} reactions · scales flux through the pathway`,
    group: "Pathways",
    glyph: "bolt",
    chips: cur != null ? [{ text: `×${cur}`, tone: "agent" }] : undefined,
    keys: "stimulate pathway boost upregulate multiply flux",
    arg: { label: "Multiplier", unit: "×", placeholder: "2", initial: String(cur ?? 2), help: "Flux multiplier (0 blocks, 1 = unchanged, up to 10). Infeasible requests are backed off by the solver.", parse: parseMultiplier },
    async run(arg) {
      await ready().stimulate(p.id, Number(arg));
      return `Stimulated ${p.name} ×${arg}${steadyLine()}`;
    },
  };
}

function clearStimCmd(key: string): Cmd {
  return {
    id: `clrstim:${key}`,
    title: "Clear stimulation",
    strong: key,
    group: "Pathways",
    glyph: "reset",
    keys: "clear stimulation reset pathway",
    async run() {
      await ready().stimulate(key, null);
      return `Cleared stimulation of ${key}${steadyLine()}`;
    },
  };
}

function wtBound(m: MediaRecord): number | null {
  return m.lb < 0 && m.lb > -999 ? -m.lb : null;
}

function mediaCmd(m: MediaRecord): Cmd {
  const cur = pert()?.media[m.compound];
  const wt = wtBound(m);
  const wtText = m.lb >= 0 ? "not taken up in WT medium" : wt == null ? "unbounded uptake in WT medium" : `WT uptake limit ${wt.toFixed(2)} mmol/gDW/h`;
  return {
    id: `media:${m.compound}`,
    title: "Set media uptake",
    strong: m.name,
    sub: `${m.compound} · ${wtText}${cur != null ? ` · now ${cur}` : ""}`,
    group: "Media",
    glyph: "flask",
    chips: cur != null ? [{ text: `≤ ${cur}`, tone: "warn" }] : undefined,
    keys: "media uptake compound feed add nutrient set",
    arg: {
      label: "Max uptake",
      unit: "mmol/gDW/h",
      placeholder: "e.g. 3",
      initial: String(cur ?? wt ?? 10),
      help: `${wtText}. 0 removes the compound.`,
      parse(raw) {
        const n = Number(raw.trim());
        if (!Number.isFinite(n)) return { error: "Enter a number, e.g. 3.5" };
        if (n < 0 || n > 1000) return { error: "Uptake must be between 0 and 1000" };
        return { value: n };
      },
    },
    async run(arg) {
      await ready().setMedia(m.compound, Number(arg));
      return `Media: ${m.name} uptake ≤ ${arg} mmol/gDW/h${steadyLine()}`;
    },
  };
}

function resetMediaCmd(compound: string, name: string): Cmd {
  return {
    id: `clrmedia:${compound}`,
    title: "Reset media",
    strong: name,
    group: "Media",
    glyph: "reset",
    keys: "reset media default restore uptake",
    async run() {
      await ready().setMedia(compound, null);
      return `Media: ${name} back to default${steadyLine()}`;
    },
  };
}

// ---------------------------------------------------------------- static commands

function cmd(c: Omit<Cmd, "group"> & { group?: string }): Cmd {
  return { group: "Commands", ...c };
}

export function staticCommands(): Cmd[] {
  const s = S();
  const out: Cmd[] = [];
  out.push(
    cmd({
      id: "run",
      title: s.running ? "Pause simulation" : "Run simulation",
      glyph: s.running ? "pause" : "play",
      keys: "run pause play stop resume simulation toggle",
      run() {
        S().setRunning(!S().running);
        return S().running ? "Simulation running" : "Simulation paused";
      },
    }),
    cmd({
      id: "reset",
      title: "Reset simulation",
      sub: "Back to t = 0 for the current experiment",
      glyph: "reset",
      keys: "reset restart simulation clock",
      async run() {
        await ready().resetSim();
        return "Simulation reset";
      },
    }),
    cmd({
      id: "fork",
      title: "Fork experiment",
      sub: "Branch the current state into a new experiment",
      glyph: "fork",
      keys: "fork experiment branch snapshot save",
      arg: {
        label: "Label",
        placeholder: "e.g. pgi knockout, low glucose",
        initial: `Fork ${s.experiments.length + 1}`,
        parse: (raw) => ({ value: raw.trim() || `Fork ${S().experiments.length + 1}` }),
      },
      async run(arg) {
        await ready().fork(String(arg));
        return `Forked experiment "${arg}"`;
      },
    }),
    cmd({
      id: "compare",
      title: "Compare experiments",
      sub: "Pick two nodes in the experiment tree",
      glyph: "compare",
      keys: "compare experiments diff",
      run() {
        if (S().experiments.length < 2) return "Fork an experiment first: need two to compare";
        useShell.getState().setCompareMode(true);
        return "Compare mode: pick experiment A, then B";
      },
    }),
    cmd({
      id: "clear",
      title: "Clear perturbations",
      sub: "Remove all knockouts, media changes and stimulation",
      glyph: "trash",
      keys: "clear perturbations reset wild type knockouts media",
      async run() {
        await ready().clearPerturbation();
        return `Back to wild type${steadyLine()}`;
      },
    }),
    cmd({
      id: "theme",
      title: s.theme === "obsidian" ? "Switch to Clinical Lab-Glass theme" : "Switch to Obsidian Holographic theme",
      glyph: "theme",
      keys: "theme toggle dark light obsidian clinical lab glass appearance",
      run() {
        S().toggleTheme();
        return `Theme: ${S().theme === "obsidian" ? "Obsidian Holographic" : "Clinical Lab-Glass"}`;
      },
    }),
    cmd({
      id: "slicer",
      title: s.slicer.enabled ? "Hide optical slicer" : "Show optical slicer",
      glyph: "slice",
      keys: "toggle slicer optical slice clipping plane section",
      run() {
        const on = !S().slicer.enabled;
        S().setSlicer({ enabled: on });
        return `Slicer ${on ? "on" : "off"}`;
      },
    }),
    cmd({
      id: "mute",
      title: s.audioMuted ? "Unmute audio" : "Mute audio",
      glyph: s.audioMuted ? "speaker" : "speakerOff",
      keys: "mute unmute audio sound music volume",
      run() {
        const m = !S().audioMuted;
        S().setAudioMuted(m);
        return m ? "Audio muted" : "Audio on";
      },
    }),
    cmd({
      id: "exit",
      title: "Exit to lab",
      sub: "Fly the camera back to the lab room",
      glyph: "exit",
      keys: "exit lab leave undock quit back room",
      run() {
        S().setMode("undocking");
      },
    }),
    cmd({
      id: "settings",
      title: "Settings: compute mode and station connection",
      glyph: "gear",
      keys: "settings connect station backend compute mode api key url browser local",
      run() {
        useShell.getState().setSettingsOpen(true);
      },
    }),
    cmd({
      id: "help",
      title: "Show controls",
      glyph: "help",
      keys: "help controls hint tutorial keyboard shortcuts",
      run() {
        useShell.getState().setHelpOpen(true);
      },
    }),
  );
  for (const z of ["macro", "meso", "micro"] as ZoomLevel[]) {
    out.push(
      cmd({
        id: `zoom:${z}`,
        title: `Set zoom: ${z}`,
        sub: z === "macro" ? "Whole cell" : z === "meso" ? "Metabolic circuit" : "Single gene or protein",
        glyph: "cell",
        keys: `zoom level scale ${z}`,
        run() {
          S().setZoom(z);
          return `Zoom: ${z}`;
        },
      }),
    );
  }
  for (const v of [1, 5, 20, 100, 500]) {
    out.push(
      cmd({
        id: `speed:${v}`,
        title: `Speed ${v}×`,
        sub: `${v} simulated minute${v === 1 ? "" : "s"} per second`,
        glyph: "bolt",
        keys: `speed rate faster slower ${v}`,
        run() {
          S().setSpeed(v);
          return `Speed ${v} sim-min/s`;
        },
      }),
    );
  }
  for (const side of ["left", "right", "bottom"] as const) {
    out.push(
      cmd({
        id: `dock:${side}`,
        title: `Toggle ${side} dock`,
        glyph: "dockback",
        keys: `dock panel toggle collapse expand hide show ${side}`,
        run() {
          const sh = useShell.getState();
          const cur = sh.docks[side] ?? !window.matchMedia("(max-width: 1179px)").matches;
          sh.setDock(side, !cur);
          return `${side[0].toUpperCase() + side.slice(1)} dock ${cur ? "collapsed" : "expanded"}`;
        },
      }),
    );
  }
  for (const p of getPanels()) {
    out.push(
      cmd({
        id: `panel:${p.id}`,
        title: `Show panel: ${p.title}`,
        glyph: "dockback",
        keys: `panel open show ${p.title} ${p.dock}`,
        run() {
          const sh = useShell.getState();
          sh.setPanel(p.id, { hidden: false, open: true });
          const pref = sh.panels[p.id];
          if (!pref?.detached) sh.setDock(p.dock, true);
          requestAnimationFrame(() => document.getElementById(`os-panel-${p.id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
          return `Opened ${p.title}`;
        },
      }),
    );
  }
  if (s.info?.capabilities.agents) {
    out.push(
      cmd({
        id: "agent:toggle",
        title: s.agentPaused ? "Resume agent" : "Pause agent",
        glyph: s.agentPaused ? "play" : "pause",
        keys: "agent pause resume hold continue",
        async run() {
          const paused = S().agentPaused;
          await S().agentControl(paused ? "resume" : "pause");
          return paused ? "Agent resumed" : "Agent paused";
        },
      }),
      cmd({
        id: "agent:fork",
        title: "Fork agent session",
        glyph: "fork",
        keys: "agent fork session branch",
        async run() {
          await S().agentControl("fork");
          await S().refreshExperiments();
          return "Agent session forked";
        },
      }),
    );
  }
  return out;
}

const SUGGESTED = ["run", "fork", "reset", "theme", "slicer", "compare", "settings", "exit"];

// ---------------------------------------------------------------- lookup by id (recents)

export function cmdById(id: string): Cmd | undefined {
  const data = S().data;
  const [kind, rest] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
  if (data && kind) {
    const idx = geneIndex(data);
    const gene = () => idx.byAny.get(rest.toLowerCase());
    const pw = () => data.pathways.find((p) => p.id === rest);
    const med = () => data.media.find((m) => m.compound === rest);
    switch (kind) {
      case "ko": return gene() ? koCmd(gene()!) : undefined;
      case "restore": return gene() ? restoreCmd(gene()!) : undefined;
      case "selg": return gene() ? selectGeneCmd(gene()!) : undefined;
      case "selp": return pw() ? selectPathwayCmd(pw()!) : undefined;
      case "stim": return pw() ? stimCmd(pw()!) : undefined;
      case "media": return med() ? mediaCmd(med()!) : undefined;
      case "clrstim": return clearStimCmd(rest);
      case "clrmedia": return med() ? resetMediaCmd(rest, med()!.name) : undefined;
    }
  }
  return staticCommands().find((c) => c.id === id);
}

// ---------------------------------------------------------------- search

const VERB_ALIASES: Record<string, "ko" | "restore" | "select" | "media" | "stim" | "pathway"> = {
  ko: "ko", knockout: "ko", knock: "ko", kill: "ko", delete: "ko", disable: "ko",
  restore: "restore", rescue: "restore", undo: "restore",
  select: "select", sel: "select", inspect: "select", go: "select", goto: "select",
  media: "media", uptake: "media", feed: "media", nutrient: "media",
  stimulate: "stim", stim: "stim", boost: "stim", upregulate: "stim",
  pathway: "pathway", path: "pathway",
};

const tokenize = (q: string) => q.toLowerCase().split(/[\s,]+/).filter(Boolean);

function parseQuery(q: string): { verb: (typeof VERB_ALIASES)[string] | null; rest: string[] } {
  let t = tokenize(q);
  if (t[0] === "set" && t[1] && VERB_ALIASES[t[1]] === "media") t = t.slice(1);
  const verb = t[0] ? VERB_ALIASES[t[0]] ?? null : null;
  if (!verb) return { verb: null, rest: t };
  t = t.slice(1);
  if (t[0] === "out" || t[0] === "in") t = t.slice(1);
  if (t[0] === "pathway" || t[0] === "gene" || t[0] === "media") t = t.slice(1);
  return { verb, rest: t };
}

function topGenes(tokens: string[], limit: number): GeneEntry[] {
  const data = S().data;
  if (!data) return [];
  const idx = geneIndex(data);
  if (!tokens.length) return idx.entries.filter((e) => e.rec.symbol).slice(0, limit);
  const scored: { e: GeneEntry; s: number }[] = [];
  for (const e of idx.entries) {
    const s = scoreFields(tokens, e.fields);
    if (s > 0) scored.push({ e, s });
  }
  scored.sort((a, b) => b.s - a.s || a.e.rec.start - b.e.rec.start);
  return scored.slice(0, limit).map((x) => x.e);
}

function scored<T>(items: T[], tokens: string[], fields: (x: T) => SearchField[], limit: number): { item: T; s: number }[] {
  const out: { item: T; s: number }[] = [];
  for (const item of items) {
    const s = scoreFields(tokens, fields(item));
    if (s > 0 || !tokens.length) out.push({ item, s: s || 1 });
  }
  return out.sort((a, b) => b.s - a.s).slice(0, limit);
}

const pwFields = (p: PathwayRecord): SearchField[] => [{ text: p.name.toLowerCase(), w: 1, fz: true }, { text: p.id, w: 0.9 }];
const mediaFields = (m: MediaRecord): SearchField[] => [
  { text: m.name.toLowerCase(), w: 1, fz: true },
  { text: m.compound.toLowerCase(), w: 0.95, fz: true },
  { text: m.met.toLowerCase(), w: 0.8 },
];

export function search(query: string, recents: string[]): Results {
  const q = query.trim();
  const data = S().data;
  const statics = staticCommands();

  if (!q) {
    const rec = recents.map(cmdById).filter((c): c is Cmd => !!c);
    const recIds = new Set(rec.map((c) => c.id));
    const sug = SUGGESTED.map((id) => statics.find((c) => c.id === id)).filter((c): c is Cmd => !!c && !recIds.has(c.id));
    const groups: Results["groups"] = [];
    if (rec.length) groups.push({ title: "Recent", items: rec.slice(0, 6) });
    groups.push({ title: "Suggested", items: sug });
    return { groups };
  }

  const { verb, rest } = parseQuery(q);
  const KOs = pert()?.knockouts ?? [];

  if (verb) {
    const items: Cmd[] = [];
    const groups: Results["groups"] = [];
    let note: string | undefined;
    if (verb === "ko" || verb === "select") {
      const genes = topGenes(rest, 24).map((e) => (verb === "ko" ? koCmd(e) : selectGeneCmd(e)));
      if (genes.length) groups.push({ title: "Genes", items: genes });
      if (verb === "select" && data) {
        const pws = scored(data.pathways, rest, pwFields, 5).map((x) => selectPathwayCmd(x.item));
        if (pws.length) groups.push({ title: "Pathways", items: pws });
      }
      if (!genes.length && !groups.length) note = "No matching gene";
    } else if (verb === "restore") {
      const idx = data ? geneIndex(data) : null;
      const ko = idx ? KOs.map((k) => idx.byAny.get(k.toLowerCase())).filter((e): e is GeneEntry => !!e) : [];
      const m = ko.filter((e) => !rest.length || scoreFields(rest, e.fields) > 0).map(restoreCmd);
      if (m.length) groups.push({ title: "Genes", items: m });
      else note = KOs.length ? "No knocked-out gene matches" : "No genes are knocked out";
    } else if (verb === "media" && data) {
      const m = scored(data.media, rest, mediaFields, 24).map((x) => mediaCmd(x.item));
      if (m.length) groups.push({ title: "Media", items: m });
      for (const c of Object.keys(pert()?.media ?? {})) {
        const rec = data.media.find((x) => x.compound === c);
        if (rec && (!rest.length || scoreFields(rest, mediaFields(rec)) > 0)) items.push(resetMediaCmd(c, rec.name));
      }
      if (items.length) groups.push({ title: "Reset", items });
      if (!groups.length) note = "No matching compound";
    } else if ((verb === "stim" || verb === "pathway") && data) {
      const pws = scored(data.pathways, rest, pwFields, 8).map((x) => x.item);
      const list = pws.flatMap((p) => (verb === "stim" ? [stimCmd(p)] : [selectPathwayCmd(p), stimCmd(p)]));
      if (list.length) groups.push({ title: "Pathways", items: list });
      for (const k of Object.keys(pert()?.stimulate ?? {})) {
        if (!rest.length || scoreFields(rest, [{ text: k.toLowerCase(), w: 1 }]) > 0) items.push(clearStimCmd(k));
      }
      if (items.length) groups.push({ title: "Reset", items });
      if (!groups.length) note = "No matching pathway";
    }
    return { groups, note };
  }

  // free search across everything
  const tokens = rest;
  const boost = (id: string) => {
    const i = recents.indexOf(id);
    return i < 0 ? 0 : 12 - i;
  };
  const groups: { title: string; items: Cmd[]; top: number }[] = [];

  const cmdHits = statics
    .map((c) => ({ c, s: scoreFields(tokens, [{ text: c.title.toLowerCase(), w: 1, fz: true }, { text: c.keys, w: 0.7 }, { text: (c.sub ?? "").toLowerCase(), w: 0.3 }]) }))
    .filter((x) => x.s > 0)
    .map((x) => ({ ...x, s: x.s + boost(x.c.id) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 6);
  if (cmdHits.length) groups.push({ title: "Commands", items: cmdHits.map((x) => x.c), top: cmdHits[0].s + 8 });

  if (data) {
    const idx = geneIndex(data);
    const geneHits: { e: GeneEntry; s: number }[] = [];
    for (const e of idx.entries) {
      const s = scoreFields(tokens, e.fields);
      if (s > 0) geneHits.push({ e, s });
    }
    geneHits.sort((a, b) => b.s - a.s);
    const top = geneHits.slice(0, 5);
    if (top.length) {
      const items = top.flatMap(({ e }) => [selectGeneCmd(e), isKO(e) ? restoreCmd(e) : koCmd(e)]);
      groups.push({ title: "Genes", items, top: top[0].s });
    }
    const pw = scored(data.pathways, tokens, pwFields, 3).filter((x) => x.s > 12);
    if (pw.length) groups.push({ title: "Pathways", items: pw.flatMap((x) => [selectPathwayCmd(x.item), stimCmd(x.item)]), top: pw[0].s - 4 });
    const md = scored(data.media, tokens, mediaFields, 4).filter((x) => x.s > 12);
    if (md.length) groups.push({ title: "Media", items: md.map((x) => mediaCmd(x.item)), top: md[0].s - 6 });
  }
  groups.sort((a, b) => b.top - a.top);
  return { groups: groups.map(({ title, items }) => ({ title, items })), note: groups.length ? undefined : "No matches" };
}
