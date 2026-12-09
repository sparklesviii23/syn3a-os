/** GLSL for the lab: liquid, glass, caustics, bubbles, cells. Kept in one place so the scene files stay readable. */

export const NOISE = /* glsl */ `
float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i), b = hash21(i + vec2(1.0, 0.0)), c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; }
  return s;
}
`;

const WORLD_VERT = /* glsl */ `
varying vec3 vW;
varying vec3 vN;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/* ------------------------------------------------------------------ liquid */
export const liquidVert = WORLD_VERT;
export const liquidFrag = /* glsl */ `
uniform float uTime;
uniform float uBack;
uniform float uY0;
uniform float uY1;
uniform float uR;
uniform float uGlow;
varying vec3 vW;
varying vec3 vN;
${NOISE}
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float rim = pow(1.0 - ndv, 2.6);
  float h = clamp((vW.y - uY0) / (uY1 - uY0), 0.0, 1.0);

  // chord length of the view ray through the column -> Beer-Lambert style density
  vec3 ro = cameraPosition;
  vec3 rd = normalize(vW - ro);
  float a = max(dot(rd.xz, rd.xz), 1e-4);
  float b = dot(ro.xz, rd.xz);
  float c = dot(ro.xz, ro.xz) - uR * uR;
  float L = 2.0 * sqrt(max(b * b - a * c, 0.0)) / a;
  float dens = 1.0 - exp(-L * 0.62);

  vec3 deep  = vec3(0.020, 0.34, 0.40);
  vec3 mid   = vec3(0.10, 0.70, 0.74);
  vec3 light = vec3(0.50, 0.96, 0.95);
  vec3 col = mix(light, mid, smoothstep(0.0, 0.55, h));
  col = mix(col, deep, smoothstep(0.45, 1.0, h) * 0.75);

  // light from the base ring: bright low in the column
  float baseGlow = exp(-(vW.y - uY0) * 0.85);
  col += baseGlow * vec3(0.30, 0.55, 0.55) * uGlow;

  // slow vertical light shafts (patterns only depend on x/z so they read as columns of light)
  vec2 sp = vW.xz * 1.7;
  float n1 = fbm(sp + vec2(uTime * 0.030, -uTime * 0.018));
  float n2 = fbm(sp * 1.9 + vec2(-uTime * 0.022, uTime * 0.026) + 7.3);
  float shafts = smoothstep(0.42, 0.88, n1 * 0.65 + n2 * 0.5);
  shafts *= 0.30 + 0.70 * exp(-h * 1.3);
  col += shafts * vec3(0.55, 1.0, 0.98) * 0.55;

  float alpha;
  if (uBack > 0.5) {
    alpha = 0.16 + 0.26 * dens + shafts * 0.12;
    col *= 0.95;
  } else {
    alpha = 0.075 + 0.22 * dens + rim * 0.42;
    col = mix(col, vec3(0.85, 1.0, 1.0), rim * 0.55);
  }
  // soft vignette at the very top / bottom so the column fades into the caps
  alpha *= smoothstep(0.0, 0.02, h) * (1.0 - smoothstep(0.975, 1.0, h)) * 0.2 + 0.8;

  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/* ------------------------------------------------------------------- glass */
export const glassVert = WORLD_VERT;
export const glassFrag = /* glsl */ `
uniform float uStrength;
varying vec3 vW;
varying vec3 vN;
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fres = pow(1.0 - ndv, 3.0);
  vec3 R = reflect(-V, N);
  float az = atan(R.x, R.z);
  float el = R.y;
  float strip = 0.0;
  strip += (1.0 - smoothstep(0.0, 0.16, abs(az - 0.85))) * smoothstep(-0.15, 0.25, el);
  strip += 0.75 * (1.0 - smoothstep(0.0, 0.07, abs(az + 1.05))) * smoothstep(-0.15, 0.25, el);
  strip += 0.45 * (1.0 - smoothstep(0.0, 0.55, abs(el - 0.85)));
  strip = clamp(strip, 0.0, 1.0);
  vec3 tint = vec3(0.58, 0.78, 0.78);
  vec3 col = mix(tint, vec3(1.0), strip);
  float a = 0.012 + fres * 0.42 + strip * (0.10 + 0.5 * fres);
  gl_FragColor = vec4(col, a * uStrength);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/* ----------------------------------------------------------- floor caustics */
export const causticVert = /* glsl */ `
varying vec2 vUv;
varying vec3 vW;
void main(){
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
export const causticFrag = /* glsl */ `
uniform float uTime;
uniform float uR;
uniform float uIntensity;
varying vec2 vUv;
varying vec3 vW;
float caustic(vec2 uv, float t){
  vec2 p = mod(uv * 6.28318530718, 6.28318530718) - 250.0;
  vec2 i = p;
  float c = 1.0;
  float inten = 0.0055;
  for (int n = 0; n < 4; n++) {
    float tt = t * (1.0 - (3.5 / float(n + 1)));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten)));
  }
  c /= 4.0;
  c = 1.17 - pow(c, 1.4);
  return pow(abs(c), 7.0);
}
void main(){
  float r = length(vW.xz);
  float fall = 1.0 - smoothstep(0.35, uR, r);
    float cs = caustic(vW.xz * 0.30, uTime * 0.55 + 12.0);
  float cs2 = caustic(vW.xz * 0.47 + 3.1, uTime * 0.38 - 4.0);
  float net = clamp(cs * 0.85 + cs2 * 0.55, 0.0, 1.4);
  float halo = (1.0 - smoothstep(1.0, uR, r)) * 0.22;
    float a = (net * 0.62 + halo) * fall * uIntensity;
  vec3 col = mix(vec3(0.20, 0.80, 0.84), vec3(0.65, 1.0, 0.98), clamp(net, 0.0, 1.0));
  gl_FragColor = vec4(col, clamp(a, 0.0, 0.8));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/* -------------------------------------------------------------------- glow */
export const glowVert = causticVert;
export const glowFrag = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
uniform vec2 uScale;
varying vec2 vUv;
void main(){
  vec2 p = (vUv - 0.5) * 2.0;
  p *= uScale;
  float d = length(p);
  float a = pow(clamp(1.0 - d, 0.0, 1.0), 2.2) * uAlpha;
  gl_FragColor = vec4(uColor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/* ----------------------------------------------------------------- bubbles */
export const bubbleVert = /* glsl */ `
uniform float uTime;
uniform float uY0;
uniform float uY1;
uniform float uR;
attribute vec4 aB;
varying vec3 vN;
varying vec3 vV;
varying float vFade;
void main(){
  float cyc = fract(aB.x + uTime * aB.w);
  float y = uY0 + 0.04 + cyc * (uY1 - uY0 - 0.12);
  // plume near the axis, widening upward, with a gentle wobble
  float plume = mix(0.10, 0.80, aB.y);
  float spread = plume * (0.25 + 0.75 * smoothstep(0.0, 0.7, cyc)) * uR;
  float ang = aB.z * 6.2831853 + cyc * (2.0 + aB.y * 3.0);
  float wob = sin(cyc * 18.0 + aB.x * 40.0) * 0.012;
  vec3 c = vec3(cos(ang) * spread + wob, y, sin(ang) * spread + wob * 0.7);
  float size = (0.0065 + 0.011 * aB.z * aB.z) * (0.9 + 0.5 * cyc);
  float fade = smoothstep(0.0, 0.04, cyc) * (1.0 - smoothstep(0.94, 1.0, cyc));
  vec4 wp = vec4(c + position * size * fade, 1.0);
  vN = normalize(position);
  vV = normalize(cameraPosition - wp.xyz);
  vFade = fade;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
export const bubbleFrag = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying float vFade;
void main(){
  float ndv = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
  float rim = pow(1.0 - ndv, 1.6);
  float hl = pow(max(dot(normalize(vN), normalize(vec3(-0.4, 0.8, 0.5))), 0.0), 18.0);
  vec3 col = mix(vec3(0.75, 0.97, 0.98), vec3(1.0), rim * 0.5 + hl);
  float a = (0.10 + rim * 0.75 + hl * 0.5) * vFade;
  gl_FragColor = vec4(col, clamp(a, 0.0, 0.95));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/* ------------------------------------------------------------------- cells */
export const cellVert = /* glsl */ `
attribute vec4 aCell; // x: pinch 0..1, y: tint 0..1, z: alpha 0..1, w: seed
varying vec3 vN;
varying vec3 vV;
varying vec4 vCell;
// Unit sphere with its poles on local +-X (the division axis). Pinch t morphs the surface of revolution
// from a sphere (t = 0) into two tangent spheres of radius 0.8 centred at +-0.8 (t = 1): exact, so the
// instance swap at the end of division is seamless.
void main(){
  float t = aCell.x;
  float px = position.x;
  float a = abs(px);
  float s = px >= 0.0 ? 1.0 : -1.0;
  float Lx = mix(1.0, 1.6, t);
  float r0 = sqrt(max(1.0 - a * a, 0.0));
  float aa = clamp(a, 1e-3, 1.0 - 1e-3);
  float r1 = 1.6 * sqrt(aa * (1.0 - aa));
  float r = mix(r0, r1, t);
  float dr0 = -a / max(r0, 1e-2);
  float dr1 = 1.6 * (1.0 - 2.0 * aa) / (2.0 * sqrt(aa * (1.0 - aa)));
  float dr = mix(dr0, dr1, t);
  vec2 yz = position.yz;
  float yl = length(yz);
  vec2 dir = yl > 1e-5 ? yz / yl : vec2(0.0);
  vec3 q = vec3(s * a * Lx, r * dir.x, r * dir.y);
  vec2 n2 = normalize(vec2(-dr, Lx));
  vec3 n = vec3(s * n2.x, n2.y * dir.x, n2.y * dir.y);
  vec4 wp = modelMatrix * instanceMatrix * vec4(q, 1.0);
  vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * n);
  vV = normalize(cameraPosition - wp.xyz);
  vCell = aCell;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
export const cellFrag = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying vec4 vCell;
void main(){
  vec3 N = normalize(vN);
  vec3 V = normalize(vV);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float rim = pow(1.0 - ndv, 1.9);
  vec3 L = normalize(vec3(-0.35, 0.8, 0.5));
  float diff = 0.55 + 0.45 * dot(N, L);
  float spec = pow(max(dot(reflect(-L, N), V), 0.0), 38.0);
  vec3 warm = vec3(0.98, 0.88, 0.76);
  vec3 cool = vec3(0.78, 0.96, 0.92);
  vec3 base = mix(warm, cool, vCell.y);
  // slightly denser core (nucleoid hint) seen through the translucent membrane
  float core = smoothstep(0.35, 1.0, ndv);
  vec3 col = base * (0.95 * diff);
  col = mix(col, col * vec3(0.70, 0.82, 0.84), core * 0.55);
  col += rim * vec3(0.95, 1.0, 1.0) * 0.55 + spec * 0.45;
  float a = mix(0.50, 0.96, rim) * vCell.z;
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
