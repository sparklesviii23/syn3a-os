import { mtof } from "./theory";

/**
 * Synthesised instruments (Web Audio nodes only, no samples).
 *  - piano : two slightly detuned band-limited oscillators (struck-string spectrum, hammer position notch), a
 *            low-pass whose cutoff decays with the note (bright attack, mellow tail), exponential decay per
 *            register, soft hammer noise, damper-pedal release.
 *  - violin: detuned band-limited sawtooth pair, bow attack with a small pitch scoop, a vibrato LFO that blooms
 *            after the onset, bow-noise burst. Body resonances live on the shared bus (see Player).
 */

type Ctx = BaseAudioContext;

const waveCache = new WeakMap<Ctx, Map<string, PeriodicWave>>();
function wave(ctx: Ctx, key: string, make: () => Float32Array): PeriodicWave {
  let m = waveCache.get(ctx);
  if (!m) waveCache.set(ctx, (m = new Map()));
  let w = m.get(key);
  if (!w) {
    const imag = make();
    w = ctx.createPeriodicWave(new Float32Array(imag.length), imag);
    m.set(key, w);
  }
  return w;
}

/** struck string: 1/k^p roll-off with the hammer-strike notch near the 1/8 point */
function pianoWave(ctx: Ctx, nh: number) {
  return wave(ctx, `p${nh}`, () => {
    const a = new Float32Array(nh + 1);
    for (let k = 1; k <= nh; k++) {
      const strike = 0.35 + 0.65 * Math.abs(Math.sin((Math.PI * k) / 8));
      a[k] = (strike / Math.pow(k, 1.05)) * (k === 2 ? 1.25 : 1);
    }
    return a;
  });
}

function sawWave(ctx: Ctx, nh: number) {
  return wave(ctx, `s${nh}`, () => {
    const a = new Float32Array(nh + 1);
    for (let k = 1; k <= nh; k++) a[k] = 1 / Math.pow(k, 0.92);
    return a;
  });
}

export function makeNoise(ctx: Ctx, seconds = 1): AudioBuffer {
  const b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = b.getChannelData(0);
  let s = 12345;
  for (let i = 0; i < d.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    d[i] = (s / 2147483648 - 1) * 0.9;
  }
  return b;
}

export interface VoiceOut {
  piano: AudioNode;
  hammer: AudioNode;
  violin: AudioNode;
  noise: AudioBuffer;
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const rnd = (a = 1) => (Math.random() * 2 - 1) * a;

function cleanup(src: AudioScheduledSourceNode, nodes: AudioNode[]) {
  src.onended = () => {
    for (const n of nodes) {
      try {
        n.disconnect();
      } catch {
        /* already gone */
      }
    }
  };
}

/** `t` onset, `end` natural note end, `rel` time the damper falls (>= end) - all absolute context seconds */
export function playPiano(ctx: Ctx, out: VoiceOut, t: number, m: number, vel: number, end: number, rel: number, singing = false) {
  const f = mtof(m);
  const reg = clamp((m - 36) / 60, 0, 1);
  const nh = Math.max(4, Math.min(22, Math.floor(7500 / f)));
  const w = pianoWave(ctx, nh);
  const tau = (3.6 - 2.5 * reg) * (singing ? 1.2 : 1) * (1.08 - 0.25 * vel);
  const peak = 0.055 + 0.42 * Math.pow(vel, 1.35);

  const o1 = ctx.createOscillator();
  const o2 = ctx.createOscillator();
  o1.setPeriodicWave(w);
  o2.setPeriodicWave(w);
  o1.frequency.value = f;
  o2.frequency.value = f;
  o1.detune.value = -1.6 + rnd(0.7);
  o2.detune.value = 1.6 + rnd(0.7);
  const mix = ctx.createGain();
  mix.gain.value = 0.5;
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.Q.value = 0.55;
  const c0 = Math.min(15000, f * (4 + 15 * vel) + 600);
  const c1 = Math.max(f * 2.4, 500 + 600 * reg);
  lp.frequency.setValueAtTime(c0, t);
  lp.frequency.setTargetAtTime(c1, t + 0.004, 0.55 + 0.5 * (1 - reg));
  const g = ctx.createGain();
  const att = 0.004;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + att);
  g.gain.setTargetAtTime(0, t + att, tau);
  const stopAt = Math.max(rel, end);
  const vRel = peak * Math.exp(-(stopAt - t - att) / tau);
  g.gain.setValueAtTime(vRel, stopAt);
  g.gain.setTargetAtTime(0, stopAt, 0.13);
  o1.connect(mix);
  o2.connect(mix);
  mix.connect(lp);
  lp.connect(g);
  g.connect(out.piano);
  o1.start(t);
  o2.start(t);
  const killAt = Math.min(stopAt + 1.1, t + att + tau * 9);
  o1.stop(killAt);
  o2.stop(killAt);
  cleanup(o1, [o1, o2, mix, lp, g]);

  // hammer thump / felt noise
  if (vel > 0.05) {
    const n = ctx.createBufferSource();
    n.buffer = out.noise;
    const ng = ctx.createGain();
    const hp = 0.012 + 0.07 * vel * (1 - 0.5 * reg);
    ng.gain.setValueAtTime(0, t);
    ng.gain.linearRampToValueAtTime(hp, t + 0.002);
    ng.gain.setTargetAtTime(0, t + 0.002, 0.009);
    n.connect(ng);
    ng.connect(out.hammer);
    n.start(t, Math.random() * 0.5);
    n.stop(t + 0.07);
    cleanup(n, [n, ng]);
  }
}

export interface ViolinOpts {
  /** apply vibrato (long enough notes) */
  vibrato: boolean;
  /** coming from a previous note (legato): shorter scoop, softer attack */
  legato: boolean;
  grace?: boolean;
}

export function playViolin(ctx: Ctx, out: VoiceOut, t: number, m: number, vel: number, dur: number, o: ViolinOpts) {
  const f = mtof(m);
  const nh = Math.max(6, Math.min(30, Math.floor(10500 / f)));
  const w = sawWave(ctx, nh);
  const end = t + dur;
  const peak = 0.045 + 0.2 * Math.pow(vel, 1.1);

  const o1 = ctx.createOscillator();
  const o2 = ctx.createOscillator();
  o1.setPeriodicWave(w);
  o2.setPeriodicWave(w);
  o1.frequency.value = f;
  o2.frequency.value = f;
  const spread = 5 + rnd(1.5); // a faint second string-like layer: shimmer without tremolo
  o1.detune.setValueAtTime(0, t);
  o2.detune.setValueAtTime(spread, t);
  // pitch scoop into the note
  const scoop = o.grace ? 0 : o.legato ? 14 : 30;
  if (scoop) {
    o1.detune.setValueAtTime(-scoop, t);
    o2.detune.setValueAtTime(spread - scoop, t);
    o1.detune.linearRampToValueAtTime(0, t + 0.07);
    o2.detune.linearRampToValueAtTime(spread, t + 0.07);
  }

  const mix = ctx.createGain();
  mix.gain.value = 0.82;
  const mix2 = ctx.createGain();
  mix2.gain.value = 0.2;
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.Q.value = 0.5;
  const bright = 1900 + 3600 * vel + f * 1.5;
  lp.frequency.setValueAtTime(bright * 0.55, t);
  lp.frequency.linearRampToValueAtTime(bright, t + 0.12);
  lp.frequency.linearRampToValueAtTime(bright * 1.12, t + Math.max(0.2, dur * 0.6));

  const g = ctx.createGain();
  const att = Math.min(o.grace ? 0.02 : (o.legato ? 0.06 : 0.09) + 0.05 * (1 - vel), dur * 0.45);
  const swell = dur > 0.7;
  const hold = Math.max(t + att, end - 0.03);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + att);
  if (swell) g.gain.linearRampToValueAtTime(peak * 1.08, Math.min(hold, t + dur * 0.6));
  g.gain.setValueAtTime(peak * (swell ? 1.08 : 1), hold);
  g.gain.setTargetAtTime(0, hold, o.grace ? 0.025 : 0.075);

  const nodes: AudioNode[] = [o1, o2, mix, mix2, lp, g];
  o1.connect(mix);
  o2.connect(mix2);
  mix.connect(lp);
  mix2.connect(lp);
  lp.connect(g);
  g.connect(out.violin);

  // vibrato: rate ~5.4 Hz, depth blooms after the onset
  let lfo: OscillatorNode | null = null;
  if (o.vibrato && dur > 0.55) {
    lfo = ctx.createOscillator();
    lfo.frequency.value = 5.1 + Math.random() * 0.7;
    const depth = ctx.createGain();
    const d = 11 + 11 * clamp(dur / 2.2, 0, 1) + rnd(2);
    const delay = 0.2 + Math.random() * 0.15;
    depth.gain.setValueAtTime(0, t);
    depth.gain.setValueAtTime(0, t + delay);
    depth.gain.linearRampToValueAtTime(d, t + delay + 0.65);
    lfo.connect(depth);
    depth.connect(o1.detune);
    depth.connect(o2.detune);
    lfo.start(t);
    lfo.stop(end + 0.5);
    nodes.push(lfo, depth);
  }
  o1.start(t);
  o2.start(t);
  o1.stop(end + 0.6);
  o2.stop(end + 0.6);
  cleanup(o1, nodes);

  // bow noise at the attack
  if (!o.grace) {
    const n = ctx.createBufferSource();
    n.buffer = out.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 2600 + rnd(500);
    bp.Q.value = 0.9;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0, t);
    ng.gain.linearRampToValueAtTime(0.02 * (0.4 + vel), t + 0.015);
    ng.gain.setTargetAtTime(0, t + 0.015, 0.05);
    n.connect(bp);
    bp.connect(ng);
    ng.connect(out.violin);
    n.start(t, Math.random() * 0.5);
    n.stop(t + 0.4);
    cleanup(n, [n, bp, ng]);
  }
}
