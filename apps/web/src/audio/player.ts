import { BarPlan, NoteEv, buildPass, renderBar } from "./score";
import { VoiceOut, makeNoise, playPiano, playViolin } from "./voices";

/** dotted quarter = 54 -> one eighth lasts 0.37 s, a 12/8 bar ~4.4 s before rubato */
const EIGHTH = 60 / 54 / 3;

interface Queued {
  time: number;
  end: number;
  rel: number;
  ev: NoteEv;
}

type Ctx = BaseAudioContext;

/** convolution hall: noise burst with exponential decay, darker as it dies away, a few early reflections */
function makeHall(ctx: Ctx, seconds = 3.8, rt60 = 3.1): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.floor(seconds * sr);
  const buf = ctx.createBuffer(2, n, sr);
  let seed = 987654321;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
  const pre = Math.floor(0.021 * sr);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let y = 0;
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / sr;
      const env = Math.exp((-6.9078 * t) / rt60);
      const k = 0.045 + 0.55 * Math.exp(-t * 1.6); // one-pole low-pass that closes with time
      y += k * (rand() - y);
      d[i] = y * env * (t < 0.03 ? t / 0.03 : 1);
    }
    for (let e = 0; e < 9; e++) {
      const at = pre + Math.floor((0.008 + Math.abs(rand()) * 0.075) * sr);
      d[at] += rand() * 0.5 * Math.exp(-e * 0.18);
    }
  }
  return buf;
}

/**
 * Owns the audio graph and the score cursor. Works with any BaseAudioContext, so the same code is used live
 * (AudioContext) and for offline analysis (OfflineAudioContext).
 */
export class Player {
  readonly out: AudioNode;
  private busSum: GainNode;
  private focusLp: BiquadFilterNode;
  private focusGain: GainNode;
  private muteGain: GainNode;
  private voices: VoiceOut;
  private queue: Queued[] = [];
  private pass = 0;
  private plans: BarPlan[];
  private barIdx = 0;
  private barCount = 0;
  private genEnd = 0;
  private lastVioEnd = -1;
  private lastVioPitch = 0;
  private only?: "piano" | "violin";

  constructor(
    readonly ctx: Ctx,
    opts: { muted?: boolean; focus?: boolean; startPass?: number; only?: "piano" | "violin" } = {},
  ) {
    const c = ctx;
    this.pass = opts.startPass ?? 0;
    this.only = opts.only;
    this.plans = buildPass(this.pass);

    this.busSum = c.createGain();
    this.focusLp = c.createBiquadFilter();
    this.focusLp.type = "lowpass";
    this.focusLp.Q.value = 0.5;
    this.focusLp.frequency.value = opts.focus ? 900 : 20000;
    this.focusGain = c.createGain();
    this.focusGain.gain.value = opts.focus ? 0.7 : 1;
    this.muteGain = c.createGain();
    this.muteGain.gain.value = opts.muted ? 0 : 1;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.knee.value = 20;
    comp.ratio.value = 2.5;
    comp.attack.value = 0.02;
    comp.release.value = 0.35;
    const makeup = c.createGain();
    makeup.gain.value = 0.55;
    this.busSum.connect(this.focusLp);
    this.focusLp.connect(this.focusGain);
    this.focusGain.connect(this.muteGain);
    this.muteGain.connect(comp);
    comp.connect(makeup);
    this.out = makeup;

    // --- hall reverb
    const conv = c.createConvolver();
    conv.buffer = makeHall(c);
    const wet = c.createGain();
    wet.gain.value = 0.85;
    const revHp = c.createBiquadFilter();
    revHp.type = "highpass";
    revHp.frequency.value = 220;
    revHp.connect(conv);
    conv.connect(wet);
    wet.connect(this.busSum);

    // --- piano bus (hammer noise joins it)
    const pianoIn = c.createGain();
    const pianoHp = c.createBiquadFilter();
    pianoHp.type = "highpass";
    pianoHp.frequency.value = 38;
    const pianoBody = c.createBiquadFilter();
    pianoBody.type = "peaking";
    pianoBody.frequency.value = 2900;
    pianoBody.gain.value = -2;
    pianoBody.Q.value = 0.8;
    const pianoOut = c.createGain();
    pianoOut.gain.value = 0.9;
    const pianoSend = c.createGain();
    pianoSend.gain.value = 0.34;
    pianoIn.connect(pianoHp);
    pianoHp.connect(pianoBody);
    pianoBody.connect(pianoOut);
    pianoOut.connect(this.busSum);
    pianoOut.connect(pianoSend);
    pianoSend.connect(revHp);
    const hammer = c.createBiquadFilter();
    hammer.type = "bandpass";
    hammer.frequency.value = 1700;
    hammer.Q.value = 0.55;
    hammer.connect(pianoIn);

    // --- violin bus: body resonances
    const vIn = c.createGain();
    let node: AudioNode = vIn;
    const chain = (type: BiquadFilterType, f: number, q: number, gain = 0) => {
      const b = c.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      b.gain.value = gain;
      node.connect(b);
      node = b;
    };
    chain("highpass", 170, 0.6);
    chain("peaking", 290, 1.6, 3);
    chain("peaking", 530, 2.0, 3.5);
    chain("peaking", 1150, 2.2, 2.5);
    chain("peaking", 2500, 1.1, 5);
    chain("lowpass", 7000, 0.6);
    const vOut = c.createGain();
    vOut.gain.value = 1.25;
    node.connect(vOut);
    const vSend = c.createGain();
    vSend.gain.value = 0.42;
    vOut.connect(this.busSum);
    vOut.connect(vSend);
    vSend.connect(revHp);

    this.voices = { piano: pianoIn, hammer, violin: vIn, noise: makeNoise(c, 1) };
  }

  /** timeline origin (context seconds) for the first bar */
  begin(at: number) {
    this.genEnd = at;
  }

  /** generate score events (no nodes yet) so that the queue covers context time `until` */
  generate(until: number) {
    let guard = 0;
    while (this.genEnd < until && guard++ < 64) this.genBar();
  }

  private genBar() {
    const p = this.plans[this.barIdx];
    const barNo = this.barCount++;
    const tf = 1 + 0.028 * Math.sin(barNo * 0.31 + this.pass * 1.7);
    const barDur = 12 * EIGHTH * p.stretch * tf;
    const a = 0.16 * Math.sin(barNo * 0.83 + this.pass * 2.1); // rubato shape inside the bar
    const f = (e: number) => {
      const u = e / 12;
      return u <= 0 || u >= 1 ? u : u + (a / (2 * Math.PI)) * Math.sin(2 * Math.PI * u);
    };
    const t0 = this.genEnd;
    const evs = renderBar(p, this.pass, barNo);
    for (const ev of evs) {
      const lead = ev.mel && !ev.grace ? 0.012 : 0;
      const time = t0 + barDur * f(ev.t) + lead + (Math.random() - 0.5) * 0.008;
      const end = ev.grace ? time + 0.11 : t0 + barDur * f(ev.t + ev.d) + lead;
      const rel = ev.inst === "piano" ? Math.max(end, t0 + barDur * f(ev.pedal ?? ev.t + ev.d) + 0.03) : end;
      this.queue.push({ time, end, rel, ev });
    }
    this.queue.sort((x, y) => x.time - y.time);
    this.genEnd = t0 + barDur;
    if (++this.barIdx >= this.plans.length) {
      this.pass++;
      this.plans = buildPass(this.pass);
      this.barIdx = 0;
      this.genEnd += 1.6; // a breath between passes, the hall tail rings out
    }
  }

  /** create audio nodes for every queued event starting before `until`; events already in the past are dropped */
  realize(until: number, now: number) {
    while (this.queue.length && this.queue[0].time < until) {
      const q = this.queue.shift()!;
      if (q.time < now - 0.02) continue;
      const { ev } = q;
      if (this.only && ev.inst !== this.only) continue;
      if (ev.inst === "piano") {
        playPiano(this.ctx, this.voices, q.time, ev.m, Math.min(1, ev.v), Math.max(q.end, q.time + 0.12), q.rel, !!ev.mel);
      } else {
        const dur = Math.max(0.09, q.end - q.time);
        const legato = q.time - this.lastVioEnd < 0.14 && this.lastVioEnd > 0;
        playViolin(this.ctx, this.voices, q.time, ev.m, Math.min(1, ev.v), dur + (legato || dur > 0.5 ? 0.04 : 0), {
          vibrato: !!ev.mel && !ev.grace,
          legato,
          grace: ev.grace,
        });
        this.lastVioEnd = q.time + dur;
        this.lastVioPitch = ev.m;
      }
    }
  }

  setMuted(m: boolean) {
    const g = this.muteGain.gain;
    const now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.setTargetAtTime(m ? 0 : 1, now, 0.14);
  }

  /** calm console focus: low-pass sweeps 20 kHz -> ~900 Hz over ~2 s and the level drops a few dB */
  setFocus(on: boolean) {
    const now = this.ctx.currentTime;
    const f = this.focusLp.frequency;
    f.cancelScheduledValues(now);
    f.setValueAtTime(Math.max(20, f.value), now);
    f.exponentialRampToValueAtTime(on ? 900 : 20000, now + 2.0);
    const g = this.focusGain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.setTargetAtTime(on ? 0.7 : 1, now, 0.5);
  }

  /** nodes still scheduled (diagnostic) */
  get pending() {
    return this.queue.length;
  }
  get passNo() {
    return this.pass;
  }
  get barNo() {
    return this.barCount;
  }

  dispose() {
    try {
      this.out.disconnect();
      this.busSum.disconnect();
    } catch {
      /* ignore */
    }
    this.queue.length = 0;
  }
}
