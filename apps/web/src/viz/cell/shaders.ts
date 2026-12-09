import * as THREE from "three";
import { GENE_TEX_W } from "./common";

/** sRGB hex -> raw 0..1 vec3 (shaders write display values directly, no colour-space conversion) */
export function hex3(hex: string): THREE.Vector3 {
  const n = parseInt(hex.replace("#", ""), 16);
  return new THREE.Vector3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** gene state texture: row 0 (v .25): R selected-related, G probed, B knocked-out, A protein rel/2 ; row 1 (v .75): R mRNA ratio/2 */
export const geneTexData = new Uint8Array(GENE_TEX_W * 2 * 4);
export const geneTex = new THREE.DataTexture(geneTexData, GENE_TEX_W, 2, THREE.RGBAFormat, THREE.UnsignedByteType);
geneTex.minFilter = THREE.NearestFilter;
geneTex.magFilter = THREE.NearestFilter;
geneTex.generateMipmaps = false;
geneTex.needsUpdate = true;
for (let i = 0; i < GENE_TEX_W; i++) {
  geneTexData[i * 4 + 3] = 128;
  geneTexData[(GENE_TEX_W + i) * 4] = 128;
}

/** shared uniforms: every material references these objects, updated once per frame by the driver */
export const U = {
  uTime: { value: 0 },
  uClock: { value: 0 },
  uR: { value: 10 },
  uPinch: { value: 0 },
  uWobble: { value: 0 },
  uShrink: { value: 0 },
  uBurst: { value: 0 },
  uPlane: { value: new THREE.Vector4(1, 0, 0, 0) },
  uSliceOn: { value: 0 },
  uGeneTex: { value: geneTex },
  uFocus: { value: 0 },
  uMeso: { value: 0 },
  uTheme: { value: 0 },
  uDesat: { value: 0 },
  uFogColor: { value: new THREE.Vector3(0.02, 0.03, 0.045) },
  uFogNear: { value: 20 },
  uFogFar: { value: 70 },
  uIntegrity: { value: 1 },
  uLipid: { value: 1 },
  uEnergy: { value: 1 },
  uRepl: { value: 0 },
};
export type SharedUniforms = typeof U;

export const COMMON_GLSL = /* glsl */ `
uniform float uTime;
uniform float uClock;
uniform float uR;
uniform float uPinch;
uniform float uWobble;
uniform float uShrink;
uniform float uBurst;
uniform vec4 uPlane;
uniform float uSliceOn;
uniform sampler2D uGeneTex;
uniform float uFocus;
uniform float uMeso;
uniform float uTheme;
uniform float uDesat;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uIntegrity;
uniform float uLipid;
uniform float uEnergy;

float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
vec3 hash31(float p){
  vec3 p3 = fract(vec3(p) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}
float hash13(vec3 p3){
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash13(i), hash13(i + vec3(1,0,0)), f.x),
                 mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), f.x),
                 mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), f.x), f.y), f.z);
}
vec3 qrot(vec4 q, vec3 v){ return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec3 rodrigues(vec3 v, vec3 k, float a){
  float c = cos(a), s = sin(a);
  return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}

/** normalized cell coords (unit ball) -> world; dumbbell pinch, stress wobble, starvation shrink-wrap */
vec3 cellShape(vec3 u){
  vec3 p = u;
  float el = 1.0 + 0.5 * uPinch;
  float neck = 1.0 - 0.82 * uPinch * exp(-u.z * u.z / 0.10);
  p.xy *= neck / sqrt(el);
  p.z *= el;
  p += uWobble * 0.045 * vec3(
    sin(uTime * 2.1 + u.y * 3.3 + u.z * 1.7),
    sin(uTime * 1.7 + u.z * 3.1 + u.x * 2.1),
    sin(uTime * 2.5 + u.x * 2.9 + u.y * 1.3));
  return p * (uR * (1.0 - 0.07 * uShrink));
}
vec3 jitter(float s, float t){
  vec3 f = vec3(0.61, 0.83, 0.97) * (0.7 + 0.6 * fract(s * 13.1));
  vec3 ph = vec3(s * 37.1, s * 91.7, s * 53.3);
  return 0.6 * vec3(
    sin(t * f.x + ph.x) + 0.5 * sin(t * f.x * 2.37 + ph.y),
    sin(t * f.y + ph.y) + 0.5 * sin(t * f.y * 1.93 + ph.z),
    sin(t * f.z + ph.z) + 0.5 * sin(t * f.z * 2.71 + ph.x));
}
vec3 burstOffset(vec3 u, float seed){
  if (uBurst <= 0.0) return vec3(0.0);
  vec3 d = normalize(u + 0.0001 + hash31(seed * 13.7 + 1.3) * 1.8 - 0.9);
  float sp = 5.0 + 30.0 * hash11(seed * 91.7 + 0.5);
  float b = 1.0 - exp(-uBurst * 0.6);
  return d * sp * b;
}
float burstFade(float seed){
  if (uBurst <= 0.0) return 1.0;
  return 1.0 - 0.8 * smoothstep(5.0, 12.0, uBurst + hash11(seed * 7.3) * 3.0);
}
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

// ---------------------------------------------------------------- crowd (instanced molecules, strands, DNA)
export type CrowdKind = "enzyme" | "ribosome" | "strand" | "trna" | "transporter" | "dna";
const KIND_ID: Record<CrowdKind, number> = { enzyme: 0, ribosome: 1, strand: 2, trna: 3, transporter: 4, dna: 5 };

const CROWD_VERT = /* glsl */ `
${COMMON_GLSL}
#ifndef NO_INSTANCE_ATTRS
attribute vec3 iOff;
attribute vec4 iRot;
#endif
attribute vec3 iPos;
attribute vec4 iData;
attribute vec3 iCol;
attribute float aAO;
attribute float aTone;
uniform float uFrac;
uniform float uJit;
uniform float uTumble;
uniform vec3 uNucShift;
uniform float uNucRepl;
uniform float uNucCopy;
varying vec3 vN;
varying vec3 vVpos;
varying vec3 vW;
varying vec3 vCol;
varying vec4 vF; // ao, tone, alpha, glow
varying vec3 vX; // probe, ko, pulse
varying float vS;
void main(){
  float scale = iData.x;
  float rnd = iData.y;
  float g = iData.z;
  float seed = iData.w;
  float sel = 0.0, probe = 0.0, ko = 0.0, rel = 1.0, mr = 1.0;
  float structSel = texture2D(uGeneTex, vec2(${(511.5 / GENE_TEX_W).toFixed(6)}, 0.25)).r;
  if (g >= 0.0) {
    vec4 a = texture2D(uGeneTex, vec2((g + 0.5) / ${GENE_TEX_W}.0, 0.25));
    vec4 b = texture2D(uGeneTex, vec2((g + 0.5) / ${GENE_TEX_W}.0, 0.75));
    sel = a.r; probe = a.g; ko = a.b; rel = a.a * 2.0; mr = b.r * 2.0;
  }
  #if KIND == 1
    sel = max(sel, structSel);
  #endif
  float lvl = 1.0;
  #if KIND == 0 || KIND == 4
    lvl = rel;
  #elif KIND == 1 || KIND == 2
    lvl = g >= 0.0 ? mr : 1.0;
  #endif
  #if KIND == 5
    float sm = min(seed, 1.0 - seed) * 2.0;
    float vis = uNucCopy > 0.5 ? smoothstep(0.0, 0.03, uNucRepl - sm) : 1.0;
    float bseed = floor(seed * 70.0) / 70.0;
    vec3 iPosS = iPos + uNucShift;
  #else
    float vis = smoothstep(0.0, 0.05, uFrac * clamp(lvl, 0.0, 1.0) - rnd);
    float bseed = seed;
  #endif
  float related = max(sel, probe);
  float dim = max(uFocus, uMeso) * 0.85 * (1.0 - related);
  float fade = burstFade(bseed);
  float a_ = (1.0 - dim) * fade;

  #if KIND == 5
    vec3 anchor = cellShape(iPosS);
    anchor += 0.17 * vec3(
      sin(uTime * 0.35 + iPos.y * 6.0 + iPos.z * 3.0),
      sin(uTime * 0.31 + iPos.z * 6.0 + iPos.x * 3.0),
      sin(uTime * 0.40 + iPos.x * 6.0 + iPos.y * 3.0));
  #else
    vec3 anchor = cellShape(iPos);
    anchor += jitter(seed, uTime) * uJit;
  #endif
  anchor += burstOffset(iPos, bseed);

  #if KIND == 5
    vec3 lp = position * scale * vis * (1.0 + 0.3 * sel);
  #else
    vec3 lp = position * scale * vis * (1.0 + 0.18 * sel);
  #endif
  vec3 nn = normal;
  #ifndef NO_INSTANCE_ATTRS
    lp = qrot(iRot, lp);
    nn = qrot(iRot, nn);
    lp += iOff;
  #endif
  if (uTumble > 0.0) {
    vec3 ax = normalize(hash31(seed * 5.31 + 0.7) - 0.5 + 0.0001);
    float ang = uTumble * sin(uTime * 0.55 + seed * 40.0);
    lp = rodrigues(lp, ax, ang);
    nn = rodrigues(nn, ax, ang);
  }
  vec3 w = anchor + lp;
  vec4 mv = viewMatrix * vec4(w, 1.0);
  gl_Position = projectionMatrix * mv;
  vVpos = mv.xyz;
  vW = w;
  vN = normalize(mat3(viewMatrix) * nn);
  vec3 col = iCol * mix(0.82, 1.14, aTone);
  float l = dot(col, vec3(0.33));
  col = mix(col, vec3(l * 0.45), ko * 0.85);
  vCol = col;
  float pulse = 0.65 + 0.35 * sin(uClock * 3.2 + seed * 30.0);
  vF = vec4(aAO, aTone, a_, sel * pulse);
  vX = vec3(probe, ko, pulse);
  vS = seed;
}
`;

const CROWD_FRAG = /* glsl */ `
${COMMON_GLSL}
uniform vec3 uGlowCol;
uniform vec3 uGlassTint;
varying vec3 vN;
varying vec3 vVpos;
varying vec3 vW;
varying vec3 vCol;
varying vec4 vF;
varying vec3 vX;
varying float vS;
void main(){
  if (uSliceOn > 0.5 && dot(vW, uPlane.xyz) > uPlane.w) discard;
  #if KIND == 5
    if (vX.y > 0.5 && fract(vS * 1430.0) > 0.45) discard;
  #endif
  float a = vF.z;
  float keep = clamp((a - 0.15) / 0.85, 0.0, 1.0);
  #ifdef PASS_OPAQUE
    if (ign(gl_FragCoord.xy) >= keep) discard;
  #else
    float glassA = (1.0 - keep) * min(a, 0.15);
    #if KIND == 5
      glassA *= 0.22;
    #endif
    if (glassA < 0.002) discard;
  #endif
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  vec3 v = normalize(-vVpos);
  float ndv = clamp(dot(n, v), 0.0, 1.0);
  vec3 key = normalize(vec3(-0.45, 0.62, 0.65));
  vec3 fill = normalize(vec3(0.75, -0.3, 0.3));
  float dk = pow(dot(n, key) * 0.5 + 0.5, 1.7);
  float df = dot(n, fill) * 0.5 + 0.5;
  float ao = pow(vF.x, 1.25);
  float lit = (0.2 + 0.68 * dk + 0.14 * df) * ao;
  vec3 base = vCol;
  base = mix(vec3(dot(base, vec3(0.3, 0.59, 0.11))), base, 0.86);
  vec3 col = base * lit;
  float rim = pow(1.0 - ndv, 3.0);
  vec3 obs = col + vec3(0.30, 0.72, 0.92) * rim * 0.20 * ao;
  vec3 cli = col * (1.15 + 0.1 * dk) * (1.0 - 0.5 * rim) + vec3(0.07, 0.08, 0.10) * (1.0 - ao);
  col = mix(obs, cli, uTheme);
  float spec = pow(max(dot(reflect(-key, n), v), 0.0), 22.0) * 0.07;
  col += spec;
  #if KIND == 5
    col += base * (0.32 + 0.25 * rim) * (1.0 - 0.7 * uTheme);
  #endif
  float glow = vF.w * (1.0 - 0.45 * vX.y);
  vec3 gcol = mix(uGlowCol, uGlowCol * 0.6, uTheme);
  gcol = mix(gcol, mix(vec3(1.0, 0.22, 0.3), vec3(0.8, 0.1, 0.2), uTheme), vX.y * 0.85);
  #if KIND == 5
    col = mix(col, gcol * (0.55 + 0.6 * ndv) + col * 0.25, clamp(glow * 0.85, 0.0, 0.9));
  #else
    col = mix(col, col * 0.3 + gcol * (0.35 + 0.85 * lit), clamp(glow * 0.7, 0.0, 0.75));
  #endif
  col += gcol * glow * (0.12 + 0.55 * rim) * (1.0 - 0.5 * uTheme);
  float pr = vX.x * (0.45 + 0.55 * sin(uClock * 9.0));
  col = mix(col, vec3(1.0, 0.25, 0.78), clamp(pr, 0.0, 1.0));
  float l = dot(col, vec3(0.3, 0.59, 0.11));
  col = mix(col, vec3(l * 0.78), uDesat);
  col *= 1.0 - 0.28 * uDesat;
  float depth = -vVpos.z;
  float fog = smoothstep(uFogNear, uFogFar, depth) * 0.92;
  col = mix(col, uFogColor, fog);
  #ifdef PASS_OPAQUE
    gl_FragColor = vec4(col, 1.0);
  #else
    vec3 gc = mix(uGlassTint * (0.35 + 0.45 * dk), uGlassTint * 1.15, rim);
    gc = mix(gc, col, 0.18);
    float ga = glassA * (0.08 + 2.2 * rim + 0.25 * (1.0 - ndv)) * (1.0 - fog * 0.7);
    gl_FragColor = vec4(gc, min(ga, 0.3));
  #endif
}
`;

export interface Glow { obsidian: THREE.Vector3; clinical: THREE.Vector3 }
export const GLOW: Record<CrowdKind, Glow> = {
  enzyme: { obsidian: hex3("#3dffb0"), clinical: hex3("#0b9e6a") },
  ribosome: { obsidian: hex3("#ff7be0"), clinical: hex3("#b02a90") },
  strand: { obsidian: hex3("#38e1ff"), clinical: hex3("#0a8fb8") },
  trna: { obsidian: hex3("#ffd37a"), clinical: hex3("#c7770a") },
  transporter: { obsidian: hex3("#ffb547"), clinical: hex3("#c7770a") },
  dna: { obsidian: hex3("#ffb547"), clinical: hex3("#c7770a") },
};

export const crowdMats: THREE.ShaderMaterial[] = [];

export interface PopUniforms {
  uFrac: { value: number };
  uJit: { value: number };
  uTumble: { value: number };
  uGlowCol: { value: THREE.Vector3 };
  uGlassTint: { value: THREE.Vector3 };
}

export function makeCrowdMaterial(kind: CrowdKind, pass: "opaque" | "glass", own?: Partial<{ jit: number; tumble: number }>): THREE.ShaderMaterial {
  const defines: Record<string, string | number> = { KIND: KIND_ID[kind] };
  if (pass === "opaque") defines.PASS_OPAQUE = 1;
  if (kind === "strand" || kind === "dna") defines.NO_INSTANCE_ATTRS = 1;
  const m = new THREE.ShaderMaterial({
    defines,
    uniforms: {
      ...U,
      uFrac: { value: 1 },
      uJit: { value: own?.jit ?? 0.16 },
      uTumble: { value: own?.tumble ?? 0.3 },
      uGlowCol: { value: GLOW[kind].obsidian.clone() },
      uGlassTint: { value: new THREE.Vector3(0.5, 0.75, 0.9) },
      uNucShift: { value: new THREE.Vector3() },
      uNucRepl: { value: 0 },
      uNucCopy: { value: 0 },
    },
    vertexShader: CROWD_VERT,
    fragmentShader: CROWD_FRAG,
    transparent: pass === "glass",
    depthWrite: pass === "opaque",
    side: pass === "glass" ? THREE.FrontSide : THREE.DoubleSide,
  });
  m.userData.kind = kind;
  m.userData.pass = pass;
  crowdMats.push(m);
  return m;
}

// ---------------------------------------------------------------- membrane
const MEM_VERT = /* glsl */ `
${COMMON_GLSL}
uniform float uShellOff;
varying vec3 vN;
varying vec3 vVpos;
varying vec3 vW;
varying vec3 vU;
void main(){
  vec3 u = normalize(position);
  vec3 t1 = normalize(cross(u, abs(u.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 t2 = cross(u, t1);
  const float e = 0.02;
  vec3 p0 = cellShape(u);
  vec3 p1 = cellShape(normalize(u + t1 * e));
  vec3 p2 = cellShape(normalize(u + t2 * e));
  vec3 n = normalize(cross(p1 - p0, p2 - p0));
  float und = 0.07 * sin(dot(u, vec3(9.0, 7.0, 11.0)) + uTime * 0.9) * sin(dot(u, vec3(5.0, 12.0, 3.0)) - uTime * 0.7);
  float b = clamp(uBurst * 0.28, 0.0, 1.0);
  float pn = vnoise(u * 2.6 + 3.1);
  float disp = b * b * (3.0 + 26.0 * pn);
  vec3 w = p0 + n * (uShellOff + und + disp);
  vec4 mv = viewMatrix * vec4(w, 1.0);
  gl_Position = projectionMatrix * mv;
  vVpos = mv.xyz;
  vW = w;
  vU = u;
  vN = normalize(mat3(viewMatrix) * n);
}
`;
const MEM_FRAG = /* glsl */ `
${COMMON_GLSL}
uniform float uShellSeed;
uniform float uDots;
varying vec3 vN;
varying vec3 vVpos;
varying vec3 vW;
varying vec3 vU;
void main(){
  if (uSliceOn > 0.5 && dot(vW, uPlane.xyz) > uPlane.w) discard;
  float b = clamp(uBurst * 0.28, 0.0, 1.0);
  float n6 = vnoise(vU * 5.0 + 1.7) * 0.7 + vnoise(vU * 13.0 + 4.1) * 0.3;
  float thr = (1.0 - uIntegrity) * 0.95 + (1.0 - uLipid) * 0.30 + b * 1.15;
  if (n6 < thr) discard;
  float crack = 1.0 - smoothstep(thr, thr + 0.05, n6);
  float fadeB = 1.0 - 0.85 * smoothstep(5.0, 12.0, uBurst);
  vec3 n = normalize(vN);
  vec3 v = normalize(-vVpos);
  float ndv = abs(dot(n, v));
  float fr = pow(1.0 - ndv, 2.4);
  vec3 q = vU * uDots + uShellSeed;
  vec3 id = floor(q);
  vec3 f = fract(q) - 0.5;
  vec3 jt = (hash31(dot(id, vec3(1.0, 57.0, 113.0))) - 0.5) * 0.45;
  float d = length(f - jt);
  float fw = max(fwidth(q.x), max(fwidth(q.y), fwidth(q.z)));
  float heads = smoothstep(0.34, 0.14, d) * (1.0 - smoothstep(0.25, 0.7, fw));
  vec3 obsBase = vec3(0.26, 0.58, 0.76);
  vec3 obsHead = vec3(0.55, 0.9, 1.0);
  vec3 cliBase = vec3(0.50, 0.62, 0.74);
  vec3 cliHead = vec3(0.16, 0.30, 0.44);
  vec3 base = mix(obsBase, cliBase, uTheme);
  vec3 head = mix(obsHead, cliHead, uTheme);
  vec3 col = mix(base, head, heads * 0.85);
  col += mix(vec3(0.15, 0.4, 0.5), vec3(-0.12), uTheme) * fr;
  float lipidThin = mix(1.0, 0.45, 1.0 - uLipid);
  float alpha = (0.035 + 0.46 * fr + 0.20 * heads * (0.45 + 0.55 * fr)) * lipidThin;
  alpha *= 1.0 - 0.82 * max(uFocus, uMeso);
  // stressed / damaged membrane tints toward warning amber, cracks glow
  float dmg = clamp((1.0 - uIntegrity) * 1.6 + (1.0 - uLipid) * 0.7, 0.0, 1.0);
  col = mix(col, mix(vec3(1.0, 0.55, 0.2), vec3(0.8, 0.35, 0.05), uTheme), dmg * 0.6);
  vec3 crackCol = mix(vec3(1.0, 0.7, 0.3), vec3(0.85, 0.35, 0.05), uTheme);
  col = mix(col, crackCol, crack * 0.9);
  alpha = mix(alpha, 0.9, crack * (b > 0.0 || uIntegrity < 0.99 ? 1.0 : 0.0));
  float l = dot(col, vec3(0.3, 0.59, 0.11));
  col = mix(col, vec3(l), uDesat * 0.7);
  alpha *= (1.0 - 0.4 * uDesat) * fadeB;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`;

export function makeMembraneMaterial(shell: 0 | 1, side: THREE.Side): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...U,
      uShellOff: { value: shell === 0 ? 0.13 : -0.13 },
      uShellSeed: { value: shell === 0 ? 0.0 : 0.5 },
      uDots: { value: shell === 0 ? 34 : 37 },
    },
    vertexShader: MEM_VERT,
    fragmentShader: MEM_FRAG,
    transparent: true,
    depthWrite: false,
    side,
  });
}
