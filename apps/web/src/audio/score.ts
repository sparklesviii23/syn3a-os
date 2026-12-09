import { Chord, LhStyle, bassOf, chordAround, lhFigure, midi, rng, scaleStep } from "./theory";

/**
 * An original nocturne in the idiom of Chopin's Op. 9 No. 2 (E-flat major, 12/8, broken-chord left hand over a
 * singing right-hand line). The melodies below are written for this project; they only borrow the style.
 * Durations are in eighth notes, a bar is 12 eighths.
 */

export type Inst = "piano" | "violin";

export interface NoteEv {
  /** onset in eighths from the bar start */
  t: number;
  /** duration in eighths */
  d: number;
  m: number;
  /** 0..1 */
  v: number;
  inst: Inst;
  grace?: boolean;
  /** melodic voice (vibrato / singing treatment) */
  mel?: boolean;
  /** eighths from the bar start at which the sustain pedal lifts (piano only) */
  pedal?: number;
}

export type MelInst = "piano" | "violin" | "both" | "none";
export type Fill = "none" | "answer" | "arp" | "runs";

export interface BarPlan {
  tag: string;
  bar: number;
  chords: [Chord, Chord];
  /** first chord of the following bar (used for pedal spans) */
  next: Chord;
  mel: string | null;
  melInst: MelInst;
  lh: LhStyle;
  fill: Fill;
  /** ornament probability */
  orn: number;
  /** base dynamic 0..1 */
  dyn: number;
  /** bar length multiplier (ritardando, fermata) */
  stretch: number;
  /** piano doubles the melody an octave lower, softly */
  doubleLow?: boolean;
  /** extra deep bass at the start of the bar */
  deepBass?: boolean;
}

interface Phrase {
  tag: string;
  chords: [Chord, Chord][];
  mel: (string | null)[];
}

/* ------------------------------------------------------------------ material */
const A: Phrase = {
  tag: "A",
  chords: [
    ["Eb", "Eb"],
    ["Bb", "Bb7"],
    ["Eb", "Ab"],
    ["Bb7", "Bb7"],
    ["Cm", "Cm"],
    ["Ab", "Fm7"],
    ["Bb7", "Bb7"],
    ["Eb", "Eb"],
  ],
  mel: [
    "Bb4/6 G5/3 F5/1 Eb5/2",
    "D5/3 F5/3 Ab5/6",
    "G5/4 Bb5/2 C6/3 Ab5/3",
    "F5/4 G5/1 F5/1 D5/6",
    "Eb5/3 G5/3 C6/6",
    "Eb6/3 C6/3 Ab5/3 F5/3",
    "F5/3 D5/3 Ab5/6",
    "G5/6 Eb5/3 Bb4/3",
  ],
};

const B: Phrase = {
  tag: "B",
  chords: [
    ["Cm", "Cm"],
    ["Fm", "Bb7"],
    ["Eb", "Ab"],
    ["Fm7", "Bb7"],
    ["Gm", "Gm"],
    ["Cm", "Ab"],
    ["Fm", "Bb7"],
    ["Bb7", "Bb7"],
  ],
  mel: [
    "G5/6 Eb6/3 D6/1 C6/2",
    "Ab5/3 C6/3 D6/3 F6/3",
    "G6/4 F6/1 Eb6/1 C6/3 Eb6/3",
    "Eb6/3 C6/3 Bb5/3 Ab5/3",
    "G5/3 Bb5/3 D6/6",
    "Eb6/6 C6/3 Ab5/3",
    "Ab5/3 C6/3 F6/3 D6/3",
    "D6/4 C6/1 Bb5/1 F5/6",
  ],
};

const BRIDGE: Phrase = {
  tag: "C",
  chords: [
    ["Ab", "Ab"],
    ["Fm7", "Fm7"],
    ["Bb7", "Bb7"],
    ["Bb7", "Bb7"],
  ],
  mel: ["C6/12", "Ab5/6 C6/6", "D6/6 F6/6", "D6/12"],
};

const CODA: Phrase = {
  tag: "Z",
  chords: [
    ["Ab", "Ab"],
    ["Bb7", "Bb7"],
    ["Eb", "Eb"],
    ["Eb", "Eb"],
  ],
  mel: ["Eb6/6 C6/3 Ab5/3", "D6/3 C6/3 Bb5/3 Ab5/3", "G5/6 Eb5/3 Bb4/3", "Eb5/12"],
};

const INTRO: [Chord, Chord][] = [
  ["Eb", "Eb"],
  ["Eb", "Bb7"],
];

/* ------------------------------------------------------------------ form */
interface SectionSpec {
  phrase: Phrase;
  mel: MelInst;
  lh: LhStyle;
  fill: Fill;
  orn: number;
  dyn: number;
  double?: boolean;
  ritard?: number;
}

/** A pass through the piece; successive passes re-orchestrate and re-ornament so the music never loops audibly. */
function formFor(pass: number): SectionSpec[] {
  const v = pass % 3;
  if (v === 0)
    return [
      { phrase: A, mel: "piano", lh: "classic", fill: "none", orn: 0.0, dyn: 0.5 },
      { phrase: A, mel: "violin", lh: "classic", fill: "answer", orn: 0.15, dyn: 0.62 },
      { phrase: B, mel: "violin", lh: "wave", fill: "arp", orn: 0.25, dyn: 0.78 },
      { phrase: A, mel: "both", lh: "classic", fill: "none", orn: 0.55, dyn: 0.7, double: true },
      { phrase: BRIDGE, mel: "violin", lh: "wave", fill: "runs", orn: 0, dyn: 0.7, ritard: 1.0 },
      { phrase: A, mel: "both", lh: "sparse", fill: "none", orn: 0.2, dyn: 0.5, ritard: 0.8 },
      { phrase: CODA, mel: "violin", lh: "sparse", fill: "none", orn: 0.1, dyn: 0.44, ritard: 1.0 },
    ];
  if (v === 1)
    return [
      { phrase: A, mel: "violin", lh: "classic", fill: "none", orn: 0.05, dyn: 0.55 },
      { phrase: A, mel: "piano", lh: "classic", fill: "answer", orn: 0.5, dyn: 0.6 },
      { phrase: B, mel: "both", lh: "wave", fill: "arp", orn: 0.2, dyn: 0.78, double: true },
      { phrase: A, mel: "violin", lh: "wave", fill: "answer", orn: 0.4, dyn: 0.68 },
      { phrase: BRIDGE, mel: "violin", lh: "wave", fill: "runs", orn: 0, dyn: 0.66, ritard: 1.0 },
      { phrase: A, mel: "piano", lh: "sparse", fill: "none", orn: 0.1, dyn: 0.46, ritard: 0.8 },
      { phrase: CODA, mel: "both", lh: "sparse", fill: "none", orn: 0.1, dyn: 0.42, ritard: 1.0 },
    ];
  return [
    { phrase: A, mel: "piano", lh: "wave", fill: "none", orn: 0.2, dyn: 0.5 },
    { phrase: A, mel: "both", lh: "classic", fill: "answer", orn: 0.3, dyn: 0.6 },
    { phrase: B, mel: "violin", lh: "wave", fill: "arp", orn: 0.4, dyn: 0.8 },
    { phrase: BRIDGE, mel: "violin", lh: "wave", fill: "runs", orn: 0, dyn: 0.7, ritard: 1.0 },
    { phrase: A, mel: "violin", lh: "classic", fill: "none", orn: 0.3, dyn: 0.56, ritard: 0.8 },
    { phrase: CODA, mel: "violin", lh: "sparse", fill: "none", orn: 0.15, dyn: 0.42, ritard: 1.0 },
  ];
}

/** Bar plans for one pass. Pass 0 starts with the two-bar introduction, later passes with one. */
export function buildPass(pass: number): BarPlan[] {
  const plans: BarPlan[] = [];
  const intro = pass === 0 ? INTRO : [INTRO[1]];
  intro.forEach((c, i) =>
    plans.push({ tag: "I", bar: i, chords: c, next: "Eb", mel: null, melInst: "none", lh: "sparse", fill: "none", orn: 0, dyn: 0.4, stretch: 1.02 + (i === intro.length - 1 ? 0.05 : 0) }),
  );
  for (const sec of formFor(pass)) {
    const n = sec.phrase.chords.length;
    for (let i = 0; i < n; i++) {
      const last = i === n - 1;
      const half = i === 3 && n === 8;
      let stretch = half ? 1.06 : 1;
      if (last) stretch = sec.phrase.tag === "Z" ? 2.3 : sec.phrase.tag === "C" ? 1.42 : 1.13;
      else if (sec.phrase.tag === "Z" && i === 2) stretch = 1.12;
      if (sec.ritard && last) stretch *= sec.ritard;
      plans.push({
        tag: sec.phrase.tag,
        bar: i,
        chords: sec.phrase.chords[i],
        next: i + 1 < n ? sec.phrase.chords[i + 1][0] : "Eb",
        mel: sec.phrase.mel[i],
        melInst: sec.mel,
        lh: sec.lh,
        fill: sec.fill,
        orn: sec.orn,
        dyn: sec.dyn * (sec.phrase.tag === "B" ? 0.9 + 0.2 * (i / n) : 1),
        stretch,
        doubleLow: sec.double,
        deepBass: i === 0 || (sec.phrase.tag === "Z" && last),
      });
    }
  }
  return plans;
}

/* ---------------------------------------------------------------- rendering */
interface Tok {
  t: number;
  d: number;
  m: number;
}

function parseMel(s: string): Tok[] {
  const out: Tok[] = [];
  let t = 0;
  for (const tok of s.trim().split(/\s+/)) {
    const [name, dur] = tok.split("/");
    const d = parseFloat(dur);
    if (name !== "r") out.push({ t, d, m: midi(name) });
    t += d;
  }
  return out;
}

function sameHarm(a: Chord, b: Chord) {
  return bassOf(a) === bassOf(b);
}

/** eighths (from bar start) at which the pedal lifts for a note sounding at `t` */
function pedalEnd(p: BarPlan, t: number): number {
  const segs: [number, Chord][] = [
    [0, p.chords[0]],
    [6, p.chords[1]],
    [12, p.next],
  ];
  let k = t < 6 ? 0 : t < 12 ? 1 : 2;
  const cur = segs[k][1];
  while (k + 1 < segs.length && sameHarm(cur, segs[k + 1][1])) k++;
  return k + 1 < segs.length ? segs[k + 1][0] : 16;
}

/** add grace notes / turns / trills to the long notes of a melody (diatonic, E-flat major) */
function ornament(toks: Tok[], p: number, rnd: () => number): { t: number; d: number; m: number; grace?: boolean; v?: number }[] {
  const out: { t: number; d: number; m: number; grace?: boolean; v?: number }[] = [];
  for (const k of toks) {
    if (k.d >= 3 && rnd() < p) {
      const kind = rnd();
      if (k.d >= 6 && kind < 0.45) {
        // turn on the tail of a long note
        const up = scaleStep(k.m, 1), dn = scaleStep(k.m, -1);
        const tail = 1.5;
        out.push({ t: k.t, d: k.d - tail, m: k.m });
        const q = tail / 4;
        out.push({ t: k.t + k.d - tail, d: q, m: up, v: 0.8 });
        out.push({ t: k.t + k.d - tail + q, d: q, m: k.m, v: 0.8 });
        out.push({ t: k.t + k.d - tail + 2 * q, d: q, m: dn, v: 0.78 });
        out.push({ t: k.t + k.d - tail + 3 * q, d: q, m: k.m, v: 0.82 });
        continue;
      }
      if (k.d >= 9 && kind < 0.8) {
        // slow trill at the end
        const up = scaleStep(k.m, 1);
        out.push({ t: k.t, d: k.d - 2, m: k.m });
        for (let i = 0; i < 6; i++) out.push({ t: k.t + k.d - 2 + i * (2 / 6), d: 2 / 6, m: i % 2 ? k.m : up, v: 0.7 });
        continue;
      }
      // appoggiatura from above
      out.push({ t: k.t - 0.28, d: 0.28, m: scaleStep(k.m, 1), grace: true, v: 0.7 });
    }
    out.push(k);
  }
  return out;
}

export function renderBar(p: BarPlan, pass: number, barNo: number): NoteEv[] {
  const rnd = rng(pass * 7919 + barNo * 104729 + 17);
  const ev: NoteEv[] = [];
  const dyn = p.dyn;

  // --- left hand: the broken-chord arpeggio (always piano)
  if (p.lh !== "none") {
    for (let h = 0; h < 2; h++) {
      const fig = lhFigure(p.chords[h], p.lh);
      fig.forEach((m, i) => {
        if (m === null) return;
        const t = h * 6 + i + (rnd() - 0.5) * 0.04;
        const bass = i === 0;
        const sparse = p.lh === "sparse";
        ev.push({
          t,
          d: sparse ? 2 : 1,
          m,
          v: (bass ? 0.34 : 0.21 + 0.05 * rnd()) * (0.7 + 0.6 * dyn),
          inst: "piano",
          pedal: pedalEnd(p, h * 6),
        });
      });
    }
    if (p.deepBass) ev.push({ t: 0, d: 4, m: bassOf(p.chords[0]) - 12, v: 0.2 * (0.7 + 0.6 * dyn), inst: "piano", pedal: pedalEnd(p, 0) });
  }

  // --- melody
  if (p.mel && p.melInst !== "none") {
    const toks = ornament(parseMel(p.mel), p.orn, rnd);
    for (const k of toks) {
      const hi = Math.min(1, Math.max(0, (k.m - 62) / 24));
      const accent = (k.v ?? 1) * (k.d >= 6 ? 1.08 : 1);
      const base = dyn * (0.74 + 0.34 * hi) * accent;
      const grace = !!k.grace;
      const mkP = (m: number, v: number, mel = true): NoteEv => ({
        t: Math.max(0, k.t),
        d: k.d,
        m,
        v,
        inst: "piano",
        grace,
        mel,
        pedal: pedalEnd(p, Math.max(0, k.t)),
      });
      if (p.melInst === "violin" || p.melInst === "both") {
        ev.push({ t: Math.max(0, k.t), d: k.d, m: k.m, v: base * (p.melInst === "both" ? 0.88 : 1), inst: "violin", grace, mel: true });
      }
      if (p.melInst === "piano" || p.melInst === "both") {
        ev.push(mkP(k.m, base * (p.melInst === "both" ? 0.8 : 1.0)));
      }
      if (p.doubleLow && !grace && k.d >= 2) ev.push(mkP(k.m - 12, base * 0.42, false));
    }
  }

  // --- right-hand fills
  const mid = 66;
  if (p.fill === "answer") {
    for (const t of [3, 9]) {
      const c = p.chords[t < 6 ? 0 : 1];
      const notes = chordAround(c, mid - 2, 3);
      notes.slice(0, 2).forEach((m, i) =>
        ev.push({ t: t + i * 0.12, d: 2.6, m, v: 0.15 * (0.7 + 0.6 * dyn), inst: "piano", pedal: pedalEnd(p, t) }),
      );
    }
  } else if (p.fill === "arp") {
    const half = p.tag === "B" ? 1 : 0;
    for (let h = half; h < 2; h++) {
      const c = p.chords[h];
      const tones = chordAround(c, 62, 5);
      const order = [0, 1, 2, 3, 2, 1];
      for (let i = 0; i < 6; i++)
        ev.push({ t: h * 6 + i + 0.5 * 0, d: 1.5, m: tones[order[i] % tones.length], v: (0.13 + 0.03 * (i % 3 === 0 ? 1 : 0)) * (0.7 + 0.6 * dyn), inst: "piano", pedal: pedalEnd(p, h * 6) });
    }
  } else if (p.fill === "runs") {
    const last = p.bar === 3;
    for (let h = 0; h < 2; h++) {
      if (last && h === 1) continue;
      const c = p.chords[h];
      const tones = chordAround(c, 58, 8);
      const n = last ? 9 : 7;
      for (let i = 0; i < n; i++) {
        const idx = Math.min(tones.length - 1, i);
        ev.push({
          t: h * 6 + 0.5 + i * 0.42,
          d: 1.2,
          m: tones[idx] + (i === n - 1 ? 0 : 0),
          v: (0.14 + 0.012 * i) * (0.7 + 0.6 * dyn),
          inst: "piano",
          pedal: pedalEnd(p, h * 6),
        });
      }
    }
  }
  return ev;
}
