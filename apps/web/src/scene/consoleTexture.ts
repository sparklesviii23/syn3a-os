import type { Sample } from "@syn3a/engine";

export const SCREEN_PX = { w: 1700, h: 1000 };

export interface ConsoleData {
  sample: Sample | null;
  history: Sample[];
  t: number;
  hover: number; // 0..1 eased
  time: number; // seconds, for pulses
}

const MONO = '"JetBrains Mono", "SF Mono", ui-monospace, Menlo, Consolas, monospace';
const SANS = '"Inter", "SF Pro Text", system-ui, -apple-system, "Segoe UI", sans-serif';

const PHASE_COLOR: Record<string, string> = {
  growing: "#3dffb0",
  dividing: "#38e1ff",
  stressed: "#ffb547",
  arrested: "#ffb547",
  starving: "#ff9447",
  lysed: "#ff5d73",
};

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function spaced(g: CanvasRenderingContext2D, s: string, x: number, y: number, sp: number, align: "left" | "right" = "left") {
  g.textAlign = "left";
  let w = 0;
  for (const ch of s) w += g.measureText(ch).width + sp;
  let cx = align === "right" ? x - w + sp : x;
  for (const ch of s) {
    g.fillText(ch, cx, y);
    cx += g.measureText(ch).width + sp;
  }
}

/** Paint the tank console (obsidian glass look, matches the Research OS default theme). */
export function drawConsole(g: CanvasRenderingContext2D, d: ConsoleData) {
  const W = SCREEN_PX.w;
  const H = SCREEN_PX.h;
  const hov = d.hover;
  g.save();
  g.clearRect(0, 0, W, H);

  // --- glass body
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#04090d");
  bg.addColorStop(1, "#071820");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W * 0.82, H * 0.12, 20, W * 0.82, H * 0.12, W * 0.7);
  glow.addColorStop(0, `rgba(56,225,255,${0.16 + hov * 0.1})`);
  glow.addColorStop(1, "rgba(56,225,255,0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);
  g.fillStyle = "rgba(120,220,255,0.07)";
  for (let y = 60; y < H; y += 40) for (let x = 60; x < W; x += 40) g.fillRect(x, y, 2, 2);

  // --- frame + corner brackets
  g.lineWidth = 2;
  g.strokeStyle = `rgba(120,220,255,${0.26 + hov * 0.5})`;
  if (hov > 0.02) {
    g.shadowColor = "rgba(56,225,255,0.9)";
    g.shadowBlur = 22 * hov;
  }
  rr(g, 24, 34, W - 48, H - 68, 14);
  g.stroke();
  g.shadowBlur = 0;
  g.strokeStyle = "#ffb547";
  g.lineWidth = 4;
  const L = 44;
  for (const [cx, cy, sx, sy] of [
    [24, 34, 1, 1],
    [W - 24, 34, -1, 1],
    [24, H - 34, 1, -1],
    [W - 24, H - 34, -1, -1],
  ] as const) {
    g.beginPath();
    g.moveTo(cx, cy + sy * L);
    g.lineTo(cx, cy);
    g.lineTo(cx + sx * L, cy);
    g.stroke();
  }

  // --- header
  g.fillStyle = "#38e1ff";
  g.font = `600 30px ${MONO}`;
  g.textBaseline = "alphabetic";
  spaced(g, "SYN3A·OS", 72, 104, 6);
  g.fillStyle = "#7fa6b8";
  g.font = `500 22px ${MONO}`;
  spaced(g, "BIOREACTOR 01  /  JCVI-syn3A  /  iMB155", W - 72, 102, 3, "right");
  g.strokeStyle = "rgba(120,220,255,0.22)";
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(72, 128);
  g.lineTo(W - 72, 128);
  g.stroke();
  // live dot
  const pulse = 0.55 + 0.45 * Math.sin(d.time * 3.2);
  g.fillStyle = `rgba(61,255,176,${0.45 + 0.55 * pulse})`;
  g.beginPath();
  g.arc(72 + 250, 94, 7, 0, 6.2832);
  g.fill();
  g.fillStyle = "#3dffb0";
  g.font = `600 20px ${MONO}`;
  spaced(g, "LIVE", 72 + 268, 101, 4);

  const s = d.sample;
  const mu = s?.mu ?? 0;
  const dbl = mu > 1e-3 ? Math.LN2 / mu : null;

  // --- big growth rate
  g.fillStyle = "#7fa6b8";
  g.font = `500 26px ${MONO}`;
  spaced(g, "GROWTH RATE  μ", 72, 196, 5);
  g.fillStyle = "#d8f3ff";
  g.font = `300 214px ${MONO}`;
  g.fillText(s ? mu.toFixed(3) : "-.---", 62, 394);
  const vw = g.measureText(s ? mu.toFixed(3) : "-.---").width;
  g.fillStyle = "#38e1ff";
  g.font = `400 52px ${MONO}`;
  g.fillText("h⁻¹", 62 + vw + 20, 394);
  g.fillStyle = "#7fa6b8";
  g.font = `400 26px ${MONO}`;
  g.fillText(
    `doubling ${dbl ? dbl.toFixed(2) + " h" : "—"}     μ/μ₀ ${s ? Math.round(s.muRatio * 100) : "--"}%`,
    72,
    446,
  );

  // --- right-hand cards
  const cx = W - 72 - 468;
  const card = (y: number, label: string, value: string, color: string, size = 76) => {
    g.fillStyle = "rgba(120,220,255,0.05)";
    rr(g, cx, y, 468, 150, 10);
    g.fill();
    g.strokeStyle = "rgba(120,220,255,0.18)";
    g.lineWidth = 1.5;
    rr(g, cx, y, 468, 150, 10);
    g.stroke();
    g.fillStyle = "#7fa6b8";
    g.font = `500 21px ${MONO}`;
    spaced(g, label, cx + 26, y + 40, 4);
    g.fillStyle = color;
    g.font = `400 ${size}px ${MONO}`;
    g.fillText(value, cx + 24, y + 120);
  };
  card(168, "ATP / ADP", s ? s.atpAdp.toFixed(2) : "--", "#3dffb0");
  const phase = s?.phase ?? "—";
  card(342, "PHASE", phase.toUpperCase(), PHASE_COLOR[phase] ?? "#d8f3ff", 58);
  const gen = s ? String(s.generation) : "--";
  const tm = d.t;
  const hh = Math.floor(tm / 60);
  const mm = Math.floor(tm % 60);
  card(516, "GENERATION  ·  SIM TIME", `${gen}  ·  ${hh}h${String(mm).padStart(2, "0")}`, "#d8f3ff", 52);

  // --- sparkline
  const px = 72, py = 560, pw = W - 72 * 2 - 468 - 56, ph = 214;
  g.fillStyle = "rgba(120,220,255,0.04)";
  rr(g, px - 18, py - 40, pw + 36, ph + 70, 10);
  g.fill();
  g.strokeStyle = "rgba(120,220,255,0.16)";
  g.lineWidth = 1.5;
  rr(g, px - 18, py - 40, pw + 36, ph + 70, 10);
  g.stroke();
  g.fillStyle = "#7fa6b8";
  g.font = `500 21px ${MONO}`;
  spaced(g, "μ  TRACE", px, py - 8, 4);
  const hist = d.history.slice(-140);
  if (hist.length > 1) {
    let lo = Infinity, hi = -Infinity;
    for (const h of hist) {
      lo = Math.min(lo, h.mu);
      hi = Math.max(hi, h.mu);
    }
    const pad = Math.max(0.02, (hi - lo) * 0.2);
    lo = Math.max(0, lo - pad);
    hi += pad;
    g.strokeStyle = "rgba(120,220,255,0.12)";
    g.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const y = py + 10 + ((ph - 20) * i) / 3;
      g.beginPath();
      g.moveTo(px, y);
      g.lineTo(px + pw, y);
      g.stroke();
    }
    const X = (i: number) => px + (pw * i) / (hist.length - 1);
    const Y = (v: number) => py + 10 + (ph - 20) * (1 - (v - lo) / (hi - lo || 1));
    const fillG = g.createLinearGradient(0, py, 0, py + ph);
    fillG.addColorStop(0, "rgba(56,225,255,0.30)");
    fillG.addColorStop(1, "rgba(56,225,255,0)");
    g.beginPath();
    g.moveTo(X(0), py + ph - 10);
    hist.forEach((h, i) => g.lineTo(X(i), Y(h.mu)));
    g.lineTo(X(hist.length - 1), py + ph - 10);
    g.closePath();
    g.fillStyle = fillG;
    g.fill();
    g.beginPath();
    hist.forEach((h, i) => (i ? g.lineTo(X(i), Y(h.mu)) : g.moveTo(X(i), Y(h.mu))));
    g.strokeStyle = "#38e1ff";
    g.lineWidth = 3;
    g.lineJoin = "round";
    g.stroke();
    const lx = X(hist.length - 1), ly = Y(hist[hist.length - 1].mu);
    g.fillStyle = "#d8f3ff";
    g.beginPath();
    g.arc(lx, ly, 6, 0, 6.2832);
    g.fill();
  } else {
    g.fillStyle = "#4b6b7a";
    g.font = `400 26px ${MONO}`;
    g.fillText("waiting for engine…", px, py + ph / 2);
  }

  // --- call to action
  const btnW = 640, btnH = 84, bx = (W - btnW) / 2 + 0, by = H - 168;
  const pulseB = 0.5 + 0.5 * Math.sin(d.time * 2.1);
  g.fillStyle = `rgba(56,225,255,${0.06 + hov * 0.2 + pulseB * 0.03})`;
  rr(g, bx, by, btnW, btnH, 42);
  g.fill();
  g.strokeStyle = `rgba(56,225,255,${0.45 + hov * 0.5 + pulseB * 0.1})`;
  g.lineWidth = 2.5;
  if (hov > 0.02) {
    g.shadowColor = "rgba(56,225,255,0.9)";
    g.shadowBlur = 26 * hov;
  }
  rr(g, bx, by, btnW, btnH, 42);
  g.stroke();
  g.shadowBlur = 0;
  g.fillStyle = hov > 0.5 ? "#ffffff" : "#d8f3ff";
  g.font = `600 30px ${MONO}`;
  g.textAlign = "center";
  g.fillText("ENTER  RESEARCH  CONSOLE  ▸", W / 2, by + 54);
  g.textAlign = "left";
  g.fillStyle = "#4b6b7a";
  g.font = `400 20px ${SANS}`;
  g.fillText("Cmd+K command palette · live whole-cell simulation · MCS · Lean 4", 72, H - 62);
  g.textAlign = "right";
  g.fillText("syn3a-os", W - 72, H - 62);
  g.textAlign = "left";

  // --- glassy sweep when hovered
  if (hov > 0.02) {
    const sx = ((d.time * 0.35) % 1.6 - 0.3) * W;
    const sw = g.createLinearGradient(sx - 120, 0, sx + 120, 0);
    sw.addColorStop(0, "rgba(255,255,255,0)");
    sw.addColorStop(0.5, `rgba(255,255,255,${0.07 * hov})`);
    sw.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = sw;
    g.fillRect(0, 0, W, H);
  }
  g.restore();
}
