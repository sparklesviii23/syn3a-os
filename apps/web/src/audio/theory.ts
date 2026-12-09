/** Small music-theory helpers for the procedural nocturne (E-flat major, 12/8). */

const LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "Bb4" -> 70, "C6" -> 84, "F#3" -> 54 (C4 = 60) */
export function midi(name: string): number {
  const m = /^([A-G])([b#]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`bad note ${name}`);
  return 12 * (parseInt(m[3], 10) + 1) + LETTER[m[1]] + (m[2] === "b" ? -1 : m[2] === "#" ? 1 : 0);
}

export const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** E-flat major pitch classes */
const SCALE_PCS = [0, 2, 3, 5, 7, 8, 10]; // C D Eb F G Ab Bb
export const inScale = (m: number) => SCALE_PCS.includes(((m % 12) + 12) % 12);

/** diatonic neighbour: step = +1 (upper) / -1 (lower) in scale degrees */
export function scaleStep(m: number, step: 1 | -1): number {
  let n = m + step;
  while (!inScale(n)) n += step;
  return n;
}

export type Chord = "Eb" | "Bb" | "Bb7" | "Ab" | "Cm" | "Fm" | "Fm7" | "Gm";

const CHORDS: Record<Chord, { root: number; q: "M" | "m" | "7" | "m7" }> = {
  Eb: { root: 3, q: "M" },
  Bb: { root: 10, q: "M" },
  Bb7: { root: 10, q: "7" },
  Ab: { root: 8, q: "M" },
  Cm: { root: 0, q: "m" },
  Fm: { root: 5, q: "m" },
  Fm7: { root: 5, q: "m7" },
  Gm: { root: 7, q: "m" },
};

export function chordPcs(c: Chord): number[] {
  const { root, q } = CHORDS[c];
  const third = q === "m" || q === "m7" ? 3 : 4;
  const pcs = [root, (root + third) % 12, (root + 7) % 12];
  if (q === "7") pcs.push((root + 10) % 12);
  if (q === "m7") pcs.push((root + 10) % 12);
  return pcs;
}

/** bass root in C2..B2 */
export function bassOf(c: Chord): number {
  return 36 + ((CHORDS[c].root + 12) % 12);
}

export type LhStyle = "classic" | "wave" | "sparse" | "none";

/** six eighth-note slots for one half bar (null = rest); the broken-chord figure of the left hand */
export function lhFigure(c: Chord, style: LhStyle): (number | null)[] {
  const { q } = CHORDS[c];
  const r = bassOf(c);
  const third = q === "m" || q === "m7" ? 15 : 16;
  const has7 = q === "7" || q === "m7";
  if (style === "none") return [null, null, null, null, null, null];
  if (style === "sparse") return [r, null, r + 7, null, r + third, null];
  if (style === "wave") return [r, r + 7, r + third, r + 19, r + third, r + 7];
  return has7 ? [r, r + 7, r + third, r + 10, r + third, r + 7] : [r, r + 7, r + third, r + 7, r + third, r + 7];
}

/** inner-voice chord tones in the octave around C5 for right-hand fills (sorted ascending) */
export function chordAround(c: Chord, centre: number, count = 3): number[] {
  const pcs = chordPcs(c);
  const out: number[] = [];
  for (let m = centre - 7; out.length < count && m < centre + 24; m++) if (pcs.includes(((m % 12) + 12) % 12)) out.push(m);
  return out;
}

/** mulberry32 */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
