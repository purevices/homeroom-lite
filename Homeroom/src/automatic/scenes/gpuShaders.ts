// The shaders behind PowerGpu.ts. Lengths are CSS px and seconds. Textures the gas moves in have y up
// (uv.y 1 at the top of the window); everything the engine hands over has y down.

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
float sq(float x) { return x * x; }
`;

/** One triangle over the whole target. */
const FULL = `${HEAD}
out vec2 uv;
void main() {
  vec2 c = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
  uv = c * .5 + .5;
  gl_Position = vec4(c, 0., 1.);
}`;

const INSTANCE = `${HEAD}
layout(location=0) in vec4 i0;
layout(location=1) in vec4 i1;
layout(location=2) in vec4 i2;
layout(location=3) in vec4 i3;
uniform vec2 uSize;
out vec2 p;
flat out vec4 f0;
flat out vec4 f1;
flat out vec4 f2;
flat out vec4 f3;
vec2 corner() { return vec2(gl_VertexID & 1, gl_VertexID >> 1); }
void put(vec2 at) {
  p = at;
  f0 = i0; f1 = i1; f2 = i2; f3 = i3;
  gl_Position = vec4(at / uSize * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
}
`;

/** A quad round the line i0.xy to i0.zw, `reach` wide each side. */
const capsule = (reach: string) => `${INSTANCE}
void main() {
  vec2 d = i0.zw - i0.xy;
  float l = length(d), r = ${reach};
  vec2 u = l > 1e-3 ? d / l : vec2(1., 0.), n = vec2(-u.y, u.x), c = corner() * 2. - 1.;
  put((i0.xy + i0.zw) * .5 + u * c.x * (l * .5 + r) + n * c.y * r);
}`;

/** A quad over the box i0 (x, y, width, height). */
const BOX = `${INSTANCE}
void main() { put(i0.xy + corner() * i0.zw); }`;

const PIECE = `${HEAD}
in vec2 p;
flat in vec4 f0;
flat in vec4 f1;
flat in vec4 f2;
flat in vec4 f3;
out vec4 o;
`;

const SCREEN = `${HEAD}
in vec2 uv;
out vec4 o;
`;

const LINE = `
float along(vec2 q, vec2 a, vec2 b, out vec2 off) {
  vec2 d = b - a;
  float h = clamp(dot(q - a, d) / max(dot(d, d), 1e-4), 0., 1.);
  off = q - a - d * h;
  return h;
}
`;

const HASH = `
float h1(vec2 p) { p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.13); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.-15.)+10.); return mix(mix(h1(i), h1(i+vec2(1,0)), f.x), mix(h1(i+vec2(0,1)), h1(i+vec2(1,1)), f.x), f.y); }
float fb(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.; a *= .5; } return s; }
`;

/** Flame light before the exposure curve: deep orange, yellow-white only where it overexposes. */
const FLAME = `
vec3 flame(float i) { return vec3(2.35, .60, .075) * i * 1.75 + vec3(1., .58, .13) * i * i * 1.15; }
`;

// ---- The gas: hot air, fuel, smoke and steam carried by one flow. ----

/** The flow moves itself on, lifts where it is hot, sinks where it is cold, and is stirred. */
const VEL = `${SCREEN}
uniform sampler2D tV, tS, tC, tN;
uniform vec2 px, uSize, wind;
uniform float dt, time;
void main() {
  vec2 v = texture(tV, uv).xy;
  v = texture(tV, uv - v * dt / uSize).xy;
  vec4 s = texture(tS, uv);
  float L = abs(texture(tC, uv - vec2(px.x, 0)).x), R = abs(texture(tC, uv + vec2(px.x, 0)).x);
  float B = abs(texture(tC, uv - vec2(0, px.y)).x), T = abs(texture(tC, uv + vec2(0, px.y)).x);
  vec2 g = vec2(T - B, L - R);
  g /= length(g) + 1e-3;
  float hot = max(s.x, 0.), cold = max(-s.x, 0.);
  v += g * texture(tC, uv).x * mix(3.5, .6, min(s.w * 2., 1.)) * dt;
  v.y += (hot * 2600. + s.w * 420. * step(cold, .01) + s.z * 60. - cold * 520.) * dt;
  v.x *= 1. - min(dt * 3.2 * smoothstep(0., .25, hot + s.w * .3), .5);
  vec2 q = uv * uSize;
  vec4 n = texture(tN, q / 420. - vec2(0, time * .55)) - .5, m = texture(tN, q / 150. - vec2(.3, time * 1.6)) - .5;
  v += (n.xy + m.zw * 1.1) * 9000. * min(hot * 1.6 + s.w * .12, 1.) * dt + wind * dt;
  v /= 1. + dt * 1.5;
  if (v.y < 0.) v.y *= 1. - min(dt * 16. * smoothstep(.01, .15, hot + s.w * .3 * step(cold, .01)), .8) * step(-500., v.y);
  vec2 e = smoothstep(vec2(0), px * 3., uv) * smoothstep(vec2(0), px * 3., 1. - uv);
  o = vec4(v * mix(1., e.x * e.y, .6), 0, 1);
}`;

/** x heat (below 0 is cold), y fuel, z smoke, w steam. Sharp sampling keeps the edges; it burns here. */
const DYE = `${SCREEN}
uniform sampler2D tV, tS, tM, tN;
uniform vec2 px, uSize;
uniform vec4 hole;
uniform float dt, time;
vec4 cr(vec2 u) {
  vec2 s = u / px - .5, f = fract(s), b = floor(s) + .5;
  vec2 w0 = f*(-.5+f*(1.-.5*f)), w1 = 1.+f*f*(-2.5+1.5*f), w2 = f*(.5+f*(2.-1.5*f)), w3 = f*f*(-.5+.5*f), w12 = w1 + w2;
  vec2 t0 = (b-1.)*px, t3 = (b+2.)*px, t12 = (b+w2/w12)*px;
  vec4 c = texture(tS, t12);
  vec4 r = texture(tS, vec2(t12.x,t0.y))*w12.x*w0.y + texture(tS, vec2(t0.x,t12.y))*w0.x*w12.y + c*w12.x*w12.y + texture(tS, vec2(t3.x,t12.y))*w3.x*w12.y + texture(tS, vec2(t12.x,t3.y))*w12.x*w3.y;
  r /= w12.x*w0.y + w0.x*w12.y + w12.x*w12.y + w3.x*w12.y + w12.x*w3.y;
  return clamp(r, vec4(-1., 0., 0., 0.), vec4(4.));
}
void main() {
  vec2 v = texture(tV, uv).xy, q = uv * uSize;
  vec4 s = cr(uv - v * dt / uSize);
  vec4 n = texture(tN, vec2(q.x/330., q.y/700.) - vec2(time*.06, time*.75)), m = texture(tN, vec2(q.x/120., q.y/300.) - vec2(time*.1, time*1.5));
  vec4 k = texture(tM, uv);
  float lick = smoothstep(.47, .66, n.x*.55 + m.y*.45);
  s.y += k.r * lick * 7.5 * dt;
  s.x += k.r * lick * 3. * dt;
  s.w += k.g * (.4 + n.y) * 2.2 * dt;
  s.z += k.b * smoothstep(.5, .7, n.z) * .5 * dt;
  float hot = max(s.x, 0.), douse = min(s.w * 3. * dt, 1.), lost = hot * douse;
  s.x -= lost; s.y *= 1. - douse; s.w += lost * .25;
  hot = max(s.x, 0.);
  float burn = min(s.y, (1.2 + s.y * 3.2) * smoothstep(.08, .3, hot) * dt);
  s.y -= burn; s.x += burn * 1.15;
  s.z += burn * .17 + min(s.y, .4) * .05 * dt;
  float T = s.x;
  s.x = T > 0. ? max(0., T - (T*2.1 + T*T*T*2.2 + .55) * dt) : min(0., T + (.05 - T * .7) * dt);
  s.y = max(0., s.y - s.y * .6 * dt);
  s.z = max(0., s.z - (s.z * .42 + .012) * dt);
  s.w = max(0., s.w - (s.w * mix(.6, 1.15, step(T, -.01)) + .02) * dt);
  float top = smoothstep(0., .03, uv.y) * smoothstep(0., .02, 1. - uv.y);
  s = min(s * top, vec4(2.2, 2.5, 3., 3.));
  if (hole.z > 0.) s *= smoothstep(hole.z * .8, hole.z * 1.5, length(q - hole.xy));
  o = s;
}`;

const CURL = `${SCREEN}
uniform sampler2D tV; uniform vec2 px;
void main() { o = vec4((texture(tV,uv+vec2(px.x,0)).y-texture(tV,uv-vec2(px.x,0)).y-texture(tV,uv+vec2(0,px.y)).x+texture(tV,uv-vec2(0,px.y)).x)*.5,0,0,1); }`;

const DIV = `${SCREEN}
uniform sampler2D tV, tS; uniform vec2 px; uniform float cell;
void main() {
  float d = (texture(tV,uv+vec2(px.x,0)).x-texture(tV,uv-vec2(px.x,0)).x+texture(tV,uv+vec2(0,px.y)).y-texture(tV,uv-vec2(0,px.y)).y)*.5;
  vec4 s = texture(tS, uv);
  d -= min(s.y, 1.) * smoothstep(.08, .3, s.x) * cell * 3.2;
  o = vec4(d, 0, 0, 1);
}`;

const JAC = `${SCREEN}
uniform sampler2D tP, tD; uniform vec2 px;
void main() { o = vec4((texture(tP,uv+vec2(px.x,0)).x+texture(tP,uv-vec2(px.x,0)).x+texture(tP,uv+vec2(0,px.y)).x+texture(tP,uv-vec2(0,px.y)).x-texture(tD,uv).x)*.25,0,0,1); }`;

/** Real air passes in front of and behind a flame, so hot gas only half obeys the flat pressure: that
 *  is what stops it rolling up like ink in water. */
const GRAD = `${SCREEN}
uniform sampler2D tP, tV, tS; uniform vec2 px;
void main() {
  vec2 v = texture(tV, uv).xy;
  vec4 s = texture(tS, uv);
  v -= .5 * mix(1., .38, smoothstep(.02, .3, abs(s.x) + s.w*.5 + s.y*.4)) * vec2(texture(tP,uv+vec2(px.x,0)).x-texture(tP,uv-vec2(px.x,0)).x, texture(tP,uv+vec2(0,px.y)).x-texture(tP,uv-vec2(0,px.y)).x);
  o = vec4(v, 0, 1);
}`;

/** Pushes the flow along a line (i0): i1 radius, hold 0..1, speed; i3 outward and round speeds. */
const PUSH = `${PIECE}${LINE}
void main() {
  vec2 d;
  along(p, f0.xy, f0.zw, d);
  float r = length(d), w = exp(-r * r / (f1.x * f1.x) * 1.3) * f1.y, in_ = min(1., r / f1.x * 2.);
  vec2 n = r > 1e-3 ? d / r : vec2(0), v = f1.zw + n * f3.x * in_ + vec2(-n.y, n.x) * f3.y * in_;
  o = vec4(v.x, -v.y, 0, clamp(w, 0., 1.));
}`;

/** Adds heat, fuel, smoke and steam (i2) along a line. */
const FEED = `${PIECE}${LINE}
uniform sampler2D tN;
uniform float time;
void main() {
  vec2 d;
  along(p, f0.xy, f0.zw, d);
  float w = exp(-dot(d, d) / (f1.x * f1.x));
  vec2 q = vec2(p.x, -p.y);
  float j = .35 + 1.3 * smoothstep(.3, .7, texture(tN, q / 61. - vec2(time * .2, time * 1.1)).z * .5 + texture(tN, q / 190.).z * .5);
  o = f2 * w * j;
}`;

/** Where the surfaces feed the gas: r flame, g steam, b smoulder. Read straight off the damage. */
const MASK = `${PIECE}
uniform sampler2D tA, tB;
uniform vec2 atlas;
void main() {
  vec2 u = (f1.xy + clamp((p - f0.xy) / 4., vec2(.5), f1.zw - .5)) / atlas;
  vec4 a = texture(tA, u), b = texture(tB, u);
  float wet = smoothstep(.02, .15, a.a + b.r);
  o = vec4(b.b * (1. - wet), wet * smoothstep(.04, .3, a.b), a.b * (1. - wet) * a.r, 1.);
}`;

const GLOW = `${SCREEN}
uniform sampler2D tS;
void main() { float T = max(texture(tS, uv).x, 0.), i = T * T * smoothstep(.15, .6, T); o = vec4(vec3(1.2, .40, .10) * i, 1); }`;

const BLUR = `${SCREEN}
uniform sampler2D tI; uniform vec2 d;
void main() { vec3 c = texture(tI,uv).rgb*.227; c += (texture(tI,uv+d*1.385).rgb+texture(tI,uv-d*1.385).rgb)*.316; c += (texture(tI,uv+d*3.23).rgb+texture(tI,uv-d*3.23).rgb)*.0703; o = vec4(c,1); }`;

/** The gas as a camera sees it: three sheets of flame over one another, lit smoke, steam. */
const GAS = `${SCREEN}${FLAME}
uniform sampler2D tS, tV, tL, tN;
uniform vec2 uSize;
uniform float time;
void main() {
  vec2 q = uv * uSize, v = texture(tV, uv).xy;
  float ph = time * 3.1, a = fract(ph), b = fract(ph + .5), w = abs(a * 2. - 1.);
  vec2 oa = .37 * vec2(floor(ph), floor(ph) * 1.7), ob = .53 * vec2(floor(ph + .5), floor(ph + .5) * 1.3) + .2;
  vec2 qa = q - v * (a - .5) * .32, qb = q - v * (b - .5) * .32, st = vec2(1., .42);
  vec4 n = mix(texture(tN, qa*st/150.+oa), texture(tN, qb*st/150.+ob), w);
  // Pushed about by the bigger noise, so the small patterns never line up and repeat.
  vec2 mess = (texture(tN, q / 610.).xy + n.zw * .5) * 1.7;
  vec4 n2 = mix(texture(tN, qa*st/46.+oa+mess), texture(tN, qb*st/46.+ob+mess), w);
  vec4 n3 = mix(texture(tN, qa*st/17.+oa+mess*2.3), texture(tN, qb*st/17.+ob+mess*2.3), w);
  float det = (n.z - .5) * .6 + (n2.w - .5) * .4, T = 0., i = 0.;
  vec4 s = vec4(0);
  for (int L = 0; L < 3; L++) {
    float l = float(L);
    vec2 wob = (n.xy-.5)*(16.+l*26.)*(L==1?-1.:1.) + (n2.zw-.5)*9. + (n3.xy-.5)*3. + vec2((l-1.)*5., -l*7.);
    vec4 z = texture(tS, uv + wob / uSize);
    if (L == 0) s = z;
    float nn = L == 0 ? n2.x : L == 1 ? n2.y : n2.z, big = L == 0 ? n.x : L == 1 ? n.y : n.w;
    float ridge = 1. - abs(nn * 2. - 1.); ridge *= ridge;
    float e = max(0., z.x - .13 - (big - .36) * .62 * (1. - smoothstep(.1, 1.5, z.x)) - (n3.z - .5) * .13);
    float body = e * e * 1.25 / (1. + e * e * .9) * step(0.02, z.x);
    i += body * (.26 + .95 * mix(nn, ridge, .45) * (.4 + 1.2 * big) + .16 * n3.w) * (L == 0 ? 1. : .62);
    T = max(T, z.x);
  }
  vec3 fire = flame(i);
  fire += vec3(.02, .05, .16) * .5 * smoothstep(.25, .9, s.y) * (1. - smoothstep(.3, .7, T)) * step(.02, T);
  vec3 B = texture(tL, uv).rgb;
  float sm = max(0., s.z * (1. + det * .9) - .015), A = 1. - exp(-sm * 1.5);
  vec3 smc = vec3(.135, .130, .126) * (.55 + .9 * n.x) + B * .95;
  float st2 = max(0., s.w * (1. + det * .8) - .03), W = 1. - exp(-st2 * .85);
  vec3 wc = vec3(.60, .64, .68) * (.65 + .5 * n.y) + B * .5;
  vec3 col = smc * A;
  float al = A;
  col = col * (1. - W) + wc * W;
  al = al * (1. - W) + W;
  col = 1. - exp(-(col * 1.1 + fire * (1. - W * .6) + B * .42));
  al = max(al, 1. - exp(-dot(fire, vec3(.12))));
  float grit = fract(sin(dot(gl_FragCoord.xy, vec2(12.9, 78.2))) * 43758.5) - .5;
  col += grit / 255. * step(.004, al + col.r);
  o = vec4(max(col, 0.), al);
}`;

/** Copies the gas to a small layer for rewinding, and plays it back inside a round brush (k). */
const COPY = `${SCREEN}
uniform sampler2D tS;
void main() { o = texture(tS, uv); }`;

const REPLAY = `${HEAD}
precision highp sampler2DArray;
in vec2 uv;
out vec4 o;
uniform sampler2DArray tH;
uniform sampler2D tS;
uniform float la, lb, f;
uniform vec4 k;
uniform vec2 uSize;
void main() {
  float near = 1. - smoothstep(k.z * .7, max(k.z, .001), length(uv * uSize - k.xy));
  o = mix(texture(tS, uv), mix(texture(tH, vec3(uv, la)), texture(tH, vec3(uv, lb)), f), near);
}`;

// ---- Surfaces. ----

const CHAR = `${HASH}
vec3 cut(float x, float seed) { float i = floor(x), best = 9., id = 0., cell = 0., cl = -9.; for (float k = -1.; k <= 2.; k++) { float p = i + k + (h1(vec2(i+k, seed)) - .5) * .72, d = x - p; if (abs(d) < best) { best = abs(d); id = i + k; } if (d >= 0. && p > cl) { cl = p; cell = i + k; } } return vec3(best, cell, id); }
vec4 blocks(vec2 p, vec2 sz, float seed, float wmax) {
  vec3 r = cut(p.x / sz.x, seed); float w1 = mix(.35, 1., h1(vec2(r.z, seed + 3.))) * wmax;
  w1 *= .45 + 1.1 * vn(vec2(p.y / 9., r.z * 3. + seed));
  vec3 q = cut(p.y / sz.y + h1(vec2(r.y, seed + 9.)) * 5., r.y * 7. + seed + 1.); float w2 = mix(.2, .8, h1(vec2(q.z, r.y + seed))) * wmax; w2 *= .4 + 1.2 * vn(vec2(p.x / 7., q.z * 5. + r.y));
  return vec4(min(r.x * sz.x - w1, q.x * sz.y - w2), 0., r.y, q.y);
}
struct M { float h, d, id; };
M charH(vec2 p) {
  M m;
  vec2 w = p + vec2(fb(p/16.)-.5, fb(p/16.+31.)-.5)*13. + vec2(vn(p/2.6)-.5, vn(p/2.6+9.)-.5)*1.5;
  vec4 a = blocks(w, vec2(17., 12.), 2., 1.9), b = blocks(w + 3., vec2(6.5, 4.6), a.z*13. + a.w*5., .55);
  float id = h1(a.zw + .5), wall = smoothstep(-1.2, 1.3, a.x), crown = 1. - exp(-max(a.x, 0.) / 4.);
  vec2 tl = vec2(h1(a.zw + 4.) - .5, h1(a.zw + 8.) - .5);
  float hh = wall * (1.2 + crown * 1.5 + id * 1.3) + dot(fract(w / 19.) - .5, tl) * 1.6 * wall;
  hh -= (1. - smoothstep(-.5, .6, b.x)) * .8 * wall * step(.35, h1(a.zw + b.zw));
  hh += (fb(p * vec2(.9, .16)) - .5) * 1.3 * wall + (vn(p * 1.1) - .5) * .35 * wall;
  m.h = hh; m.d = a.x; m.id = id;
  return m;
}
`;

/** The charcoal's shape: height, depth into the cracks, which block. On its own, so that lighting it can
 *  look at its neighbours without working them out again (that took the driver seconds to compile). */
const RELIEF = `${SCREEN}${CHAR}
uniform vec2 uSize;
void main() { M m = charH(uv * uSize); o = vec4(m.h, m.d, m.id, 1.); }`;

/** Bakes charcoal once: a bumpy surface of cracked blocks under one lamp, with its shadows.
 *  0: light, depth into the cracks, the order it burns in, where ash settles. 1: light on the ash,
 *  patches of heat, fine noise, coarse noise. */
const BAKE = `${HEAD}${HASH}
uniform sampler2D tH;
in vec2 uv;
layout(location=0) out vec4 o0;
layout(location=1) out vec4 o1;
uniform vec2 uSize;
float at(vec2 p) { return texture(tH, p / uSize).x; }
void main() {
  vec2 p = uv * uSize;
  vec3 m = texture(tH, uv).xyz;
  vec3 L = normalize(vec3(-.55, -.62, .56));
  float e = .5;
  float hx = at(p + vec2(e, 0)) - at(p - vec2(e, 0)), hy = at(p + vec2(0, e)) - at(p - vec2(0, e));
  vec3 n = normalize(vec3(-hx, -hy, 1.));
  float ao = 0.;
  for (int i = 0; i < 8; i++) { float a = float(i) * .785 + .3, r = i % 2 == 0 ? 1.6 : 4.; ao += max(0., at(p + r * vec2(cos(a), sin(a))) - m.x - .15) / (r + .6); }
  ao = exp(-ao * .42);
  float sh = 1.;
  for (int i = 1; i <= 5; i++) { float t = float(i) * 1.1; sh = min(sh, 1. - smoothstep(0., 1.1, at(p + L.xy * t) - (m.x + t * .78))); }
  float dif = max(dot(n, L), 0.), alb = mix(.009, .029, fb(p / 11. + 3.) * m.z);
  float lit = alb * (dif * 1.15 * sh + .20 * ao), ro = mix(.34, .6, vn(p / 3. + m.z * 9.));
  vec3 h = normalize(L + vec3(0, 0, 1)); float a2 = ro * ro, k = max(dot(n, h), 0.), dd = k * k * (a2 * a2 - 1.) + 1.;
  lit += a2 * a2 / (3.14 * dd * dd) * dif * .030 * sh * ao * (.15 + 1.5 * m.z * m.z);
  float ash = fb(p / 7. + 40.) + .35 * fb(p * .9) + (n.z - .8) * .25 + .46 * (h1(vec2(m.z, 3.)) - .3);
  float order = (fb(p / 22.) - .5) * 1.5 + (vn(p / 5.) - .5) * .42 + (vn(p * .8) - .5) * .14 + .5;
  o0 = vec4(sqrt(clamp(lit * 8., 0., 1.)), clamp((m.y + 2.) / 8., 0., 1.), clamp(order, 0., 1.), clamp(ash / 1.6, 0., 1.));
  o1 = vec4(clamp(dif * .8 * sh + .18 * ao, 0., 1.), fb(p / 24. + 12.), vn(p / 3.3 + 5.), fb(p / 48. + 70.));
}`;

/** Bakes a wet pane: beads of three sizes. rg the way each faces, b when it forms, a how tall. */
const BEADS = `${HEAD}${HASH}
in vec2 uv;
out vec4 o;
uniform vec2 uSize;
void main() {
  vec2 p = uv * uSize, n = vec2(0);
  float best = 0., when = 1.;
  for (int s = 0; s < 3; s++) {
    float g = s == 0 ? 19. : s == 1 ? 9. : 4.5, R = g * .36;
    vec2 c = floor(p / g);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 i = c + vec2(x, y);
      float k = h1(i + float(s) * 31.);
      if (k < .45) continue;
      vec2 at = (i + .5 + (vec2(h1(i + 3.7), h1(i + 9.1)) - .5) * .6) * g;
      float r = R * mix(.35, 1., h1(i + 17.3));
      vec2 d = (p - at) * vec2(1., mix(1., .72, h1(i + 5.5)));
      d += (vec2(vn(p / 2.5 + k * 40.), vn(p / 2.5 + 20. + k * 40.)) - .5) * r * .5;
      float q = length(d) / r, h = sqrt(max(0., 1. - q * q));
      if (h > best) { best = h; n = d / r; when = h1(i + 23.9) * (s == 0 ? .9 : .6) + (s == 0 ? .1 : .02); }
    }
  }
  o = vec4(n * .5 + .5, when, best);
}`;

const CUBIC = `
vec4 soft(sampler2D t, vec2 u, vec2 lo, vec2 hi, vec2 size) {
  u = clamp(u, lo + .5, hi - .5) - .5;
  vec2 i = floor(u), f = u - i, g = 1. - f, f2 = f * f, f3 = f2 * f;
  vec2 w0 = g * g * g / 6., w1 = (4. - 6. * f2 + 3. * f3) / 6., w3 = f3 / 6., w2 = 1. - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3, a = clamp(i - .5 + w1 / g0, lo + .5, hi - .5), b = clamp(i + 1.5 + w3 / g1, lo + .5, hi - .5);
  return (texture(t, a / size) * g0.x + texture(t, vec2(b.x, a.y) / size) * g1.x) * g0.y + (texture(t, vec2(a.x, b.y) / size) * g0.x + texture(t, b / size) * g1.x) * g1.y;
}
float rounded(vec2 p, vec2 s, float r) { vec2 q = abs(p - s * .5) - s * .5 + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
`;

/** One element's damage. i1 its cells in the atlas, i2 its place on the baked sheets, corner radius and
 *  whether it is a picture, i3 its words. */
const SURFACE = `${PIECE}${CUBIC}
uniform sampler2D tA, tB, tC, tD, tW, tI, tT, tN, tL;
uniform vec2 uSize, atlas, sheet, words;
uniform float time;
vec3 ember(float t) { return mix(mix(vec3(.12,.004,0.), vec3(.75,.06,.003), smoothstep(0.,.5,t)), vec3(1.6,.42,.045), smoothstep(.5,1.,t)); }
void main() {
  vec2 q = p - f0.xy, size = f0.zw;
  float edge = rounded(q, size, f2.z), inside = 1. - smoothstep(-.6, .4, edge);
  if (inside <= 0.) discard;
  vec2 u = f1.xy + q / 4., hi = f1.xy + f1.zw;
  vec4 a = soft(tA, u, f1.xy, hi, atlas), b = soft(tB, u, f1.xy, hi, atlas);
  vec2 at = (q + f2.xy) / sheet;
  vec4 c0 = texture(tC, at), c1 = texture(tD, at);
  vec2 word = f3.z > 0. ? texture(tT, (f3.xy + q * f3.zw) / words).rg : vec2(0);
  float n = c0.b, pic = f2.w;
  vec3 light = texture(tL, vec2(p.x, uSize.y - p.y) / uSize).rgb;
  // Burnt: an order for every pixel, so the edge is ragged at full resolution and never a soft stain.
  float c = a.r, cs = c + (n - .5) * .9 * 4. * c * (1. - c), ch = smoothstep(.34, .42, cs), gap = smoothstep(.5, .95, cs);
  float sc = a.g + (n - .5) * .7 * 4. * a.g * (1. - a.g), brown = smoothstep(.12, .85, sc) * (1. - ch);
  float d = c0.g * 8. - 2., heat = a.b;
  float lum = mix(.0075 * (.6 + .8 * c1.b), c0.r * c0.r / 8. * .86, gap);
  vec3 col = lum * vec3(1., .982, .965) + light * .035 * (.4 + c1.r) * gap;
  float grey = smoothstep(.75, 1., c) * (1. - heat * .75);
  float ash = smoothstep(0., .16, c0.a * 1.6 - 1.26 + .30 * grey) * smoothstep(-.2, 1.2, d) * gap;
  col = mix(col, vec3(.20, .192, .183) * c1.r * .8, ash * .5);
  float flick = .78 + .5 * texture(tN, p / 260. + vec2(time * .035, -time * .05)).x;
  float H = heat * smoothstep(.50, .74, c1.g + (heat - .6) * .42) * gap;
  float deep = 1. - smoothstep(-1.5, .35, d), t = clamp(H * deep * (.62 + .6 * c1.b) * flick * 1.15, 0., 1.);
  vec3 em = ember(t) * smoothstep(.05, .5, t);
  em += vec3(.55, .05, .004) * exp(-max(d, 0.) / 2.6) * H * .16 * flick;
  float front = exp(-sq((cs - .40) / .07)) * smoothstep(.25, .7, heat) * step(.02, c);
  em += ember(.55 + .4 * c1.b) * front * .55 * (.4 + c1.b);
  // Words stay: the char sits behind them, dark and cool round the letters, which turn the colour of ash.
  float zone = smoothstep(.02, .35, word.g) * ch;
  col = min(mix(col, col * .30, zone), mix(vec3(9.), vec3(.022), zone));
  em *= 1. - .93 * smoothstep(0., .3, word.g);
  col = mix(col, vec3(.60, .555, .50) * (.85 + .3 * c1.b), word.r);
  em *= 1. - word.r;
  float cover = ch * mix(.985, mix(.66, .95, smoothstep(.42, .6, c1.a + (1. - smoothstep(0., 9., -edge)) * .25)), pic);
  float ba = brown * .66 * (1. - .6 * smoothstep(.02, .35, word.g));
  vec3 tone = pow(clamp(col / (1. + max(col - .8, 0.)), 0., 1.), vec3(1. / 2.2));
  vec3 outc = tone * cover + vec3(.155, .105, .062) * (.55 + .8 * n) * ba * (1. - cover);
  float al = cover + ba * (1. - cover);
  vec3 glow = pow(em / (1. + max(em - .8, 0.)), vec3(1. / 2.2)) * ch;
  outc = outc * (1. - glow * .5) + glow;
  // Cracks from a blow or a sudden chill: they catch the light one way and go dark the other.
  vec4 ic = texture(tI, at);
  vec2 lo = vec2(-.66, -.75) / sheet;
  float kr = smoothstep(.10, .34, b.a + (n - .5) * .3);
  if (kr > .001) {
    float line = ic.g * kr, side = (texture(tI, at + lo).g - texture(tI, at - lo).g) * kr, calm = 1. - .7 * word.g;
    outc = outc * (1. - line * .55 * calm) + (vec3(.66, .71, .77) * max(side, 0.) * .85 + vec3(.55, .6, .66) * ic.b * kr * .16 + line * .10) * calm;
    al = max(al, line * .5 * calm);
  }
  // Ice: feathers of frost first, thick and nearly clear later, white where it is flawed.
  float ice = b.r, F = ic.r;
  if (ice > .004) {
    float cov = smoothstep(0., .14, ice * 1.3 - (1. - F) * .62 * (1. - ice) - n * .16);
    float clear = smoothstep(.5, .95, ice), rel = texture(tI, at + lo * 1.2).r - texture(tI, at - lo * 1.2).r;
    float cloud = smoothstep(.42, .72, c1.a) * clear;
    float body = mix(.14 + .55 * F, .17 + .34 * cloud, clear) * cov * (1. - .62 * word.g);
    vec3 icy = mix(vec3(.80, .85, .89), vec3(.60, .68, .74), clear) * (.74 + rel * 1.1 + .35 * (c1.r - .4)) + light * .5;
    float shine = pow(clamp(.5 + rel * 1.6 + (c1.b - .5) * .7, 0., 1.), 7.) * cov * (.30 + .4 * clear);
    float rim = cov * (1. - cov) * 1.5 * (.4 + F);
    outc = outc * (1. - body) + icy * body + vec3(.9, .95, 1.) * (shine * .5 + rim * .22);
    al = al * (1. - body) + body;
  }
  float sn = b.g;
  if (sn > .01) {
    float cov = smoothstep(.06, .24, sn + (n - .5) * .30 * (1. - sn)) * (1. - .86 * word.g);
    float up = soft(tB, u - vec2(.8, .9), f1.xy, hi, atlas).g - soft(tB, u + vec2(.8, .9), f1.xy, hi, atlas).g;
    vec3 white = vec3(.74, .78, .83) * (.78 - up * 1.2 + (c1.b - .5) * .22 + (n - .5) * .2) + light * .5;
    outc = mix(outc, white, cov * .95);
    al = mix(al, 1., cov * .95);
  }
  // Water: a dark film, beads that turn the light over (bright at their feet), a hard point of lamp.
  float w = a.a;
  if (w > .01) {
    vec4 bd = texture(tW, at);
    float on = smoothstep(bd.b - .04, bd.b + .04, w * 1.25) * smoothstep(.05, .35, bd.a);
    vec2 nn = bd.rg * 2. - 1.;
    float spec = smoothstep(.86, .98, dot(normalize(vec3(nn, .55 + bd.a)), normalize(vec3(-.42, -.52, .86)))), foot = smoothstep(.1, .95, nn.y * .8 + nn.x * .2) * (1. - bd.a * .5);
    float tall = soft(tA, u - vec2(.7, .8), f1.xy, hi, atlas).a - soft(tA, u + vec2(.7, .8), f1.xy, hi, atlas).a;
    float dark = max(smoothstep(.02, .5, w) * .20, on * .34) * (1. - .5 * word.r);
    outc = outc * (1. - dark) + vec3(.80, .86, .92) * (on * (spec * .85 + foot * .20) + smoothstep(.05, .4, -tall) * .16 * smoothstep(.1, .4, w)) + light * on * .25;
    al = al * (1. - dark) + dark;
  }
  o = vec4(outc, max(al, 0.)) * inside;
}`;

/** The light of fire and lightning falling on the window's own panels. i1.x the corner radius. */
const PANEL = `${PIECE}${CUBIC}
uniform sampler2D tL;
uniform vec2 uSize;
void main() {
  float d = rounded(p - f0.xy, f0.zw, f1.x), inside = 1. - smoothstep(-.6, .4, d);
  vec3 l = texture(tL, vec2(p.x, uSize.y - p.y) / uSize).rgb;
  vec3 c = 1. - exp(-l * (.34 + .5 * smoothstep(-1.6, -.4, d)));
  o = vec4(c * inside, 0.);
}`;

// ---- Loose matter: sparks, drops, snow, splinters. ----

/** i0 head and tail, i1 half width, kind, seed, strength, i2 colour and how white-hot its core is. */
const BIT = `${PIECE}${LINE}${HASH}
void main() {
  vec2 d;
  float h = along(p, f0.xy, f0.zw, d), r = f1.x, e = length(d) / r, k = f1.y, a = f1.w;
  if (k < .5) { // hot or bright: a core and the halo a lens gives it
    float i = (exp(-e * e * 1.4) * 1.5 + .16 * exp(-e * .9)) * mix(1., .25, h) * a * (1. - smoothstep(3.5, 5., e));
    o = vec4(1. - exp(-(f2.rgb + vec3(1., .8, .55) * exp(-e * e * 4.) * f2.a) * i), 0.);
  } else if (k < 1.5) { // water: clear in the middle, bright at the edges, one hard glint
    float s = 1. - smoothstep(.82, 1.05, e), rim = smoothstep(.35, .95, e) * s;
    float g = 1. - smoothstep(0., .42, length(d / r - vec2(-.3, -.38))), foot = smoothstep(.1, .8, d.y / r) * s;
    float tiny = 1. - smoothstep(1.2, 2.4, r);
    o = vec4(f2.rgb * (rim * mix(.34, .10, tiny) + g * .9 + foot * .25 + s * mix(.07, .30, tiny)), s * (.10 + .24 * (1. - rim))) * a * mix(1., .45, h);
  } else if (k < 2.5) { // matte: snow, dust
    o = vec4(f2.rgb, 1.) * exp(-e * e * 1.6) * a * mix(1., .55, h);
  } else if (k < 3.5) { // a splinter of ice turning over
    float t = f1.z; vec2 x = mat2(cos(t), -sin(t), sin(t), cos(t)) * (p - f0.xy) / r;
    float s = 1. - smoothstep(.8, .95, max(abs(x.x) * .62 + abs(x.y) * 1.5 + x.x * .25, -x.x * 1.1)), face = step(0., x.y + x.x * .2);
    if (f2.a > .5) {
      float edge = max(abs(x.x)*.62 + abs(x.y)*1.5 + x.x*.25, -x.x*1.1);
      float cut = abs(x.y + x.x*.2 + .07*vn(x*4.));
      float glint = pow(abs(sin(t*1.7)), 16.) * (.25 + face*.38);
      float rim = smoothstep(.69,.88,edge) + .45*(1.-smoothstep(.01,.06,cut));
      o = vec4(f2.rgb * (.09 + .08*face + .42*rim + glint), .18 + .14*rim) * s * a;
      return;
    }
    o = vec4(f2.rgb * (mix(.22, .5, face) + pow(abs(sin(t * 1.7)), 14.) * 1.2), .30) * s * a;
  } else if (k < 4.5) { // an icicle
    float wide = r * mix(1., .12, pow(h, .8)), s = 1. - smoothstep(.85, 1.1, length(d) / wide);
    float nx = (p.x - mix(f0.x, f0.z, h)) / wide, g = exp(-sq((nx + .35) / .16)), g2 = exp(-sq((nx - .6) / .2));
    o = vec4(f2.rgb * (.10 + .75 * g * (.5 + .5 * vn(vec2(h * 14., f1.z))) + .28 * g2), .26) * s * a;
  } else { // a flake of ash
    float t = f1.z; vec2 x = mat2(cos(t), -sin(t), sin(t), cos(t)) * (p - f0.xy) / r; x.y /= max(.18, abs(sin(t * 1.3)));
    float s = 1. - smoothstep(.6, .75, length(x) + (vn(x * 2.2 + f2.a * 50.) - .5) * .7);
    o = vec4(f2.rgb * (.7 + .5 * abs(sin(t * 1.3))), 1.) * s * a;
  }
}`;

// ---- Streams of water: a thickness map, then shaded as clear liquid. ----

/** i1 half width at the start and the end, strength (below 0: a plain drop), how broken up it is at the
 *  end (0..1), i2.x how fast it runs. */
const STREAM = `${PIECE}${LINE}
uniform sampler2D tN;
uniform float time;
void main() {
  if (f1.z < 0.) { vec2 d; along(p, f0.xy, f0.zw, d); float e = length(d) / f1.x; o = vec4(exp(-e * e * 2.) * -f1.z, 0, 0, 1); return; }
  vec2 u = f0.zw - f0.xy, q = p - f0.xy;
  float l = max(length(u), 1.); u /= l;
  float s = dot(q, u), x = dot(q, vec2(-u.y, u.x)), h = clamp(s / l, 0., 1.), r = mix(f1.x, f1.y, h);
  float run = s - time * f2.x, big = smoothstep(40., 120., r);
  // A wide sheet falls in ropes and gaps of every size.
  vec4 wide = texture(tN, vec2(run / 1500., x / 640.));
  x += (wide.y - .5) * 170. * big; run += (wide.z - .5) * 520. * big;
  float fat = 1. + 4. * big;
  vec4 n = texture(tN, vec2(run / 420. / fat, x / 60. / fat + .3)), m = texture(tN, vec2(run / 150. / fat, x / 22. / fat + h * .5));
  float e = abs(mix(x, dot(q, vec2(-u.y, u.x)), big) + (n.x - .5) * r * (.5 + 1.4 * h)) / r;
  float body = 1. - smoothstep(.35, 1.05, e + (m.y - .5) * .55 * (.4 + h));
  float whole = smoothstep(.30, .62, m.x * .6 + n.y * .4 + (1. - h * f1.w) * .55 - .12 + (wide.x - .5) * 1.3 * big);
  float endFade = 1. - smoothstep(mix(l - 20., l * .4, min(f1.w, 1.)), l + 6., s + (n.z - .5) * l * .5 * f1.w);
  o = vec4(body * whole * (.75 + .6 * m.z) * f1.z * step(-f1.x, s) * endFade, 0, 0, 1);
}`;

const LIQUID = `${SCREEN}
uniform sampler2D tW, tN, tL;
uniform vec2 px, uSize;
uniform float time;
void main() {
  float h = texture(tW, uv).x;
  if (h < .02) discard;
  float l = texture(tW, uv - vec2(px.x, 0)).x, r = texture(tW, uv + vec2(px.x, 0)).x, b = texture(tW, uv - vec2(0, px.y)).x, t = texture(tW, uv + vec2(0, px.y)).x;
  vec2 q = uv * uSize;
  // Bent, and two sizes that never line up, so no pattern shows on a wide sheet.
  vec2 w = q + (texture(tN, q / vec2(620., 1400.)).xy - .5) * vec2(90., 60.);
  vec4 n1 = texture(tN, w / vec2(58., 310.) + vec2(0., time * 1.5)), n2 = texture(tN, mat2(.97, .24, -.24, .97) * w / vec2(137., 520.) + vec2(.4, time * .9));
  float fine = n1.x * .55 + n2.x * .45 - .5;
  vec3 n = normalize(vec3((l - r) * 2.2 + fine * .35, (b - t) * 2.2 + fine * .35, .85));
  float cov = smoothstep(.05, .22, h), up = n.y * .5 + .5;
  float spec = pow(max(dot(n, normalize(vec3(-.42, .55, .72))), 0.), 42.), fres = .03 + .7 * pow(1. - n.z, 3.);
  float foam = (1. - smoothstep(.05, .16, h)) * .30 + smoothstep(.50, .80, n1.y * .45 + n2.y * .55) * (1. - smoothstep(.3, 1.4, h)) * .34;
  vec3 c = vec3(.10, .13, .155) * (.5 + up) + vec3(.62, .70, .76) * fres * (.35 + .9 * up) + vec3(.93, .97, 1.) * spec * .95 + vec3(.74, .79, .83) * foam + texture(tL, uv).rgb * (.2 + fres);
  o = vec4(min(c, 1.) * cov, cov * clamp(.30 + fres * .5 + foam + spec, 0., .9));
}`;

// ---- Lightning: light from thin lines, spread the way an eye or a lens spreads it. ----

/** The exact light of one straight piece: no blur, and no dots where pieces meet. i1 light, reach, core. */
const ARC = `${PIECE}
void main() {
  vec2 d = f0.zw - f0.xy;
  float l = max(length(d), .01); d /= l;
  vec2 q = p - f0.xy;
  float u = dot(q, d), h = q.x * d.y - q.y * d.x, a2 = f1.z * f1.z, k = h * h + a2, e = f1.y * f1.y + a2;
  float v = ((l - u) / sqrt(k + (l - u) * (l - u)) + u / sqrt(k + u * u)) / k - ((l - u) / sqrt(e + (l - u) * (l - u)) + u / sqrt(e + u * u)) / e;
  o = vec4(f2.rgb * max(v, 0.) * a2 * .5 * f1.x, 0.);
}`;

const BOLT = `${SCREEN}
uniform sampler2D tE;
void main() {
  float e = texture(tE, uv).x * 26.;
  if (e < .004) discard;
  o = vec4(1. - exp(-e * vec3(.80, .88, 1.06)), 0.);
}`;

// ---- The black hole: light bent by the mass, looked up from the real equation of motion. ----

/** i0 the box, i1 the shadow's radius in px, tilt, how brightly the disc feeds, how electric. */
const HOLE = `${PIECE}${HASH}
uniform sampler2D tH;
uniform float time;
float nz(vec2 x, float py) { vec2 i = floor(x), f = fract(x); f = f*f*(3.-2.*f); float a = mod(i.y, py), b = mod(i.y + 1., py); return mix(mix(h1(vec2(i.x,a)), h1(vec2(i.x+1.,a)), f.x), mix(h1(vec2(i.x,b)), h1(vec2(i.x+1.,b)), f.x), f.y); }
void main() {
  vec2 q = (p - f0.xy - f0.zw * .5) / f1.x * 2.6; q.y = -q.y;
  float ct = cos(f1.y), st = sin(f1.y); q = mat2(ct, -st, st, ct) * q;
  float b = max(length(q), .0001), e = .17, cs = q.x / b, sn = q.y / b;
  float phi = atan(sin(e), -sn * cos(e)); if (phi < 0.) phi += 3.14159265;
  vec3 L = vec3(0); float tr = 1., black = 1. - smoothstep(2.55, 2.63, b);
  for (int m = 0; m < 2; m++) {
    float ph = phi + float(m) * 3.14159265, u = texture(tH, vec2(ph / 6.2831853, b / 14.)).x;
    if (u <= .03 || u >= .98) continue;
    float r = 1. / u;
    if (r < 3. || r > 10.5) continue;
    vec2 P = cos(ph) * vec2(0., -cos(e)) + sin(ph) * vec2(cs, sn * sin(e));
    float az = atan(P.y, P.x), om = sqrt(.5 / (r * r * r)), g = sqrt(1. - 1.5 / r) / (1. + om * b * cs * cos(e));
    float prof = pow(max(0., pow(3. / r, 3.) * (1. - sqrt(3. / r)) / .0567), .25);
    float spin = az + time * om * 9. + log(r) * 2.5;
    float n = .5 * nz(vec2(r * 4., spin / 6.2831853 * 12.), 12.) + .3 * nz(vec2(r * 11., spin / 6.2831853 * 36.), 36.) + .2 * nz(vec2(r * 2., spin / 6.2831853 * 5.), 5.);
    float i = pow(prof, 4.) * pow(g, 2.6) * (.10 + 2.6 * n * n * n);
    float tk = clamp(prof * pow(g, .7), 0., 1.2), a = .9 * smoothstep(3., 3.4, r) * (1. - smoothstep(6.5, 10.5, r));
    vec3 c = mix(vec3(1., .30, .06), vec3(1., .74, .46), smoothstep(.45, .95, tk)); c = mix(c, vec3(1., .95, .90), smoothstep(.95, 1.2, tk));
    c = mix(c, vec3(.55, .68, 1.), f1.w * .8);
    L += tr * a * c * i * f1.z * 2.1; tr *= 1. - a;
  }
  L += vec3(1., .86, .70) * exp(-sq((b - 2.63) / .036)) * .40 * min(f1.z, 1.5);
  float fade = 1. - smoothstep(9., 13., b), shade = max(black, .62 * exp(-max(b - 2.6, 0.) / 2.2)) * fade;
  o = vec4((1. - exp(-L)) * fade, max(shade, (1. - tr) * .8 * fade));
}`;

// ---- A fire whirl: flame wound round a column, which a flat flow cannot make by itself. ----

/** i0 the box, i1 strength, how far it has spun, seed. */
const WHIRL = `${PIECE}${FLAME}
uniform sampler2D tN;
uniform float time;
void main() {
  vec2 q = (p - f0.xy) / f0.zw; float y = clamp(1. - q.y, 0., 1.);
  float mid = .5 + f1.w * y + (texture(tN, vec2(y * .35 - time * .22, f1.z)).x - .5) * .34 * y + sin(y * 5. - time * 2.6) * .03 * y;
  float wide = (.065 + .25 * pow(y, 1.1)) * (.85 + .3 * texture(tN, vec2(y * .6 - time * .8, f1.z + .3)).y), x = (q.x - mid) / wide;
  float i = 0.;
  if (abs(x) < 1.25) for (int s = 0; s < 2; s++) {
    float lim = clamp(x, -.98, .98), th = asin(lim); if (s == 1) th = 3.14159 - th;
    vec2 at = vec2((th + f1.y + y * 3.4) / 6.2832, y * f0.w / 520. - time * 1.5 / (1. + float(s) * .1));
    vec4 a = texture(tN, at * vec2(1., .8)), b = texture(tN, at * vec2(3., 1.9) + .37), c = texture(tN, at * vec2(8., 4.) + .7);
    float n = a.x * .55 + b.y * .3 + c.z * .15, rim = .55 + .75 * pow(abs(lim), 3.);
    float e = max(0., n - .40 + .16 * (1. - y) - .5 * smoothstep(.72, 1.15, abs(x) + (b.x - .5) * .5) - .42 * smoothstep(.45, 1., y + (a.z - .5) * .5));
    i += e * e * 26. * rim * (s == 0 ? 1. : .55);
  }
  // Break up the contact with the burning surface so the column has no straight cutoff.
  float foot = texture(tN, vec2(q.x * 1.8 + f1.z, time * .54)).x;
  float start = .012 + .055 * foot + .025 * abs(x);
  i *= f1.x * smoothstep(start, start + .065 + .09 * foot, y) * (1. - smoothstep(.8, .99, y));
  vec3 f = flame(i / (1. + i * .55) * .62);
  o = vec4(1. - exp(-f), 1. - exp(-dot(f, vec3(.14))));
}`;

export const PROGRAMS = {
  vel: [FULL, VEL],
  dye: [FULL, DYE],
  curl: [FULL, CURL],
  div: [FULL, DIV],
  jac: [FULL, JAC],
  grad: [FULL, GRAD],
  push: [capsule("i1.x * 2."), PUSH],
  feed: [capsule("i1.x * 2.2"), FEED],
  mask: [BOX, MASK],
  glow: [FULL, GLOW],
  blur: [FULL, BLUR],
  gas: [FULL, GAS],
  copy: [FULL, COPY],
  replay: [FULL, REPLAY],
  relief: [FULL, RELIEF],
  bake: [FULL, BAKE],
  beads: [FULL, BEADS],
  surface: [BOX, SURFACE],
  panel: [BOX, PANEL],
  bit: [capsule("i1.x * (i1.y < .5 ? 5. : 2.)"), BIT],
  stream: [capsule("max(i1.x, i1.y) * 2.2"), STREAM],
  liquid: [FULL, LIQUID],
  arc: [capsule("i1.y"), ARC],
  bolt: [FULL, BOLT],
  hole: [BOX, HOLE],
  whirl: [BOX, WHIRL],
} as const;

export type ProgramName = keyof typeof PROGRAMS;
