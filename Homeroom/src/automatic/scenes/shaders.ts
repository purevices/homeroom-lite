import type { ThemeId } from "../themes";

// Every scene is one fragment shader, drawn procedurally at the canvas's full pixel density.
// uI is the effect intensity: 0 is the calm still frame, 1 is the full event (rain, flames...).
// uShade is the hero text block in pixels; the scene darkens softly behind it so text stays legible.

const HELPERS = /* glsl */ `
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
vec3 hash32(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yzz) * p3.zyx); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = m * p; a *= 0.5; }
  return v;
}
// 1 inside [a, b], with soft edges of width w.
float band(float x, float a, float b, float w) { return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }
// Below the line y = h, antialiased by w.
float below(float y, float h, float w) { return 1.0 - smoothstep(h - w, h + w, y); }
`;

const COMMON = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform float uI;
uniform float uWind;
uniform vec3 uAccent;
uniform vec4 uShade;
out vec4 outColor;
${HELPERS}
vec3 scene(vec2 fc);

void main() {
  vec2 fc = gl_FragCoord.xy;
  vec3 c = scene(fc);
  if (uShade.z > 0.0) {
    vec2 hs = uShade.zw * 0.5;
    vec2 q = abs(fc - (uShade.xy + hs)) - hs;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    float soft = 0.12 * uRes.y;
    c *= mix(1.0, 0.28, 1.0 - smoothstep(-soft * 0.25, soft, d));
  }
  c += (hash21(fc + fract(uTime) * 17.0) - 0.5) / 255.0;
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

const RAIN = /* glsl */ `
// The city at night, out of focus behind the glass. blur 1 is clear glass; ~0.15 is the view
// through a drop, which works as a tiny lens: sharper and upside down.
vec3 city(vec2 uv, float blur) {
  float aspect = uRes.x / uRes.y;
  vec3 col = mix(vec3(0.05, 0.045, 0.07), vec3(0.012, 0.016, 0.04), smoothstep(0.2, 1.0, uv.y));
  col += vec3(0.16, 0.08, 0.04) * exp(-abs(uv.y - 0.22) * 4.0) * 0.8;
  // Tower blocks, softened by the focus.
  float bx = uv.x * aspect * 5.0;
  float tower = 0.45 + 0.4 * hash11(floor(bx)) * step(0.3, hash11(floor(bx) + 7.0));
  float edge = 0.02 + 0.05 * blur;
  col = mix(col, vec3(0.03, 0.03, 0.05), (1.0 - smoothstep(tower - edge, tower + edge, uv.y)) * 0.7);
  vec2 q = vec2(uv.x * aspect, uv.y);
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float sc = 5.0 + fl * 5.0;
    vec2 g = q * sc + vec2(fl * 13.1, fl * 7.7);
    vec2 id = floor(g);
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 cid = id + vec2(float(x), float(y));
        vec3 h = hash32(cid + fl * 31.0);
        vec2 c = cid + 0.5 + (h.xy - 0.5) * 0.8;
        float height = (c.y - fl * 7.7) / sc;
        float present = step(0.38, h.z) * (1.0 - smoothstep(0.5, 0.95, height)) * (0.35 + 0.65 * (1.0 - smoothstep(0.1, 0.6, height)));
        if (present <= 0.0) continue;
        float r = mix(0.26, 0.6, h.x) * blur + 0.03;
        float d = length(g - c);
        float disc = 1.0 - smoothstep(r * (1.0 - 0.3 * blur) - 0.012, r, d);
        float ring = 1.0 + 0.7 * smoothstep(r * 0.55, r, d) * blur;
        vec3 lc = h.y < 0.42 ? vec3(1.0, 0.58, 0.24)
                : h.y < 0.68 ? vec3(1.0, 0.9, 0.78)
                : h.y < 0.8 ? vec3(1.0, 0.24, 0.18)
                : h.y < 0.92 ? vec3(0.55, 0.74, 1.0)
                : uAccent;
        float lum = 0.045 / (r * r + 0.006) * mix(1.0, 0.6, fl / 2.0);
        col += lc * disc * ring * lum * present * 0.5;
      }
    }
  }
  return col;
}

// xy: the drop's surface normal, z: coverage, w: radius in screen heights.
vec3 drop(vec2 q, float r, float px) {
  float d = length(q);
  return vec3(q / max(r, 1e-4), 1.0 - smoothstep(r - px, r + px, d));
}

// Beads that sit still on the glass and fill in as the rain gets heavier.
vec4 beads(vec2 p, float scale, float amount, float seed, float px) {
  vec2 g = p * scale;
  vec2 id = floor(g);
  vec3 h = hash32(id + seed);
  float threshold = hash21(id + seed + 3.7);
  float grow = smoothstep(threshold, threshold + 0.12, amount);
  float r = mix(0.1, 0.3, h.z * h.z) * grow;
  if (r < 0.02) return vec4(0.0);
  vec2 c = id + 0.5 + (h.xy - 0.5) * (0.92 - 2.0 * r);
  vec2 q = g - c;
  q.y *= q.y < 0.0 ? 0.85 : 1.05;
  q.x *= 1.0 + (h.x - 0.5) * 0.25;
  vec3 d = drop(q, r, px * scale);
  return vec4(d.xy, d.z, r / scale);
}

float meander(float y, float col, float h1, float h2) {
  return col + 0.5 + (h2 - 0.5) * 0.3 + 0.06 * sin(y * 3.1 + h1 * 20.0) + 0.03 * sin(y * 7.3 + h2 * 9.0);
}

// Big drops that stick, then slip down the glass, leaving a clean path and a trail of beads.
vec4 slider(vec2 p, float scale, float amount, float seed, float t, float px, inout float wipe) {
  vec2 g = p * scale;
  float col = floor(g.x);
  float h1 = hash11(col * 12.9898 + seed);
  float h2 = hash11(col * 78.233 + seed * 1.7);
  float on = smoothstep(h1, h1 + 0.2, amount);
  if (on <= 0.0) return vec4(0.0);
  float m = t * mix(0.3, 0.7, h2) + h1 * 17.0;
  float k = floor(m) + pow(fract(m), 3.0);
  float span = scale + 1.2;
  float yDrop = scale + 0.6 - mod(k * 0.5, span);
  float r = mix(0.16, 0.24, h2) * on;
  vec2 q = g - vec2(meander(yDrop, col, h1, h2), yDrop);
  q.y *= q.y < 0.0 ? 0.78 : 1.35;
  vec3 d = drop(q, r, px * scale);
  vec4 res = vec4(d.xy, d.z, r / scale);

  float above = g.y - yDrop;
  float trailLen = 2.4;
  if (above > 0.0 && above < trailLen) {
    float path = abs(g.x - meander(g.y, col, h1, h2));
    wipe = max(wipe, (1.0 - smoothstep(r * 0.5, r * 0.95, path)) * (1.0 - above / trailLen) * on);
    float sp = 0.22;
    float slot = floor(g.y / sp);
    float ty = (slot + 0.5) * sp;
    float th = hash21(vec2(col, slot) + seed);
    float tr = r * mix(0.25, 0.5, th) * step(0.3, th) * (1.0 - (ty - yDrop) / trailLen);
    if (ty > yDrop + r && tr > 0.01) {
      vec3 td = drop(g - vec2(meander(ty, col, h1, h2) + (th - 0.5) * 0.05, ty), tr, px * scale);
      if (td.z > res.z) res = vec4(td.xy, td.z, tr / scale);
    }
  }
  return res;
}

vec3 scene(vec2 fc) {
  vec2 uv = fc / uRes;
  vec2 p = fc / uRes.y;
  float aspect = uRes.x / uRes.y;
  float px = 1.0 / uRes.y;
  float wipe = 0.0;
  vec4 a = slider(p, 2.2, uI, 1.0, uTime, px, wipe);
  vec4 b = slider(p, 3.6, uI * 0.9, 7.0, uTime * 1.13, px, wipe);
  vec4 c = beads(p, 6.0, 0.22 + uI * 0.6, 3.0, px);
  vec4 d = beads(p, 12.0, 0.25 + uI * 0.6, 9.0, px);
  vec4 e = beads(p, 26.0, 0.2 + uI * 0.6, 17.0, px);
  float keep = 1.0 - wipe;
  c.z *= keep; d.z *= keep; e.z *= keep;
  vec4 dr = a;
  if (b.z > dr.z) dr = b;
  if (c.z > dr.z) dr = c;
  if (d.z > dr.z) dr = d;
  if (e.z > dr.z) dr = e;

  // Condensation softens the view; the paths the drops cleared are sharper.
  vec3 bg = city(uv, mix(1.0, 0.65, wipe));
  // Rain falling outside, catching the light.
  vec2 s = vec2(p.x * 70.0 + p.y * (9.0 + 40.0 * uWind), p.y * 1.6 + uTime * 3.2);
  float sh = hash11(floor(s.x));
  float streak = (1.0 - smoothstep(0.0, 0.25, abs(fract(s.x) - 0.5))) * smoothstep(0.8, 1.0, fract(s.y + sh * 7.0));
  bg += vec3(0.5, 0.55, 0.65) * streak * step(sh, uI * 0.5) * 0.05;
  if (dr.z <= 0.0) return bg;

  // A drop is a small lens: it shows the scene right behind it, flipped and in sharper focus.
  vec2 n = dr.xy;
  float nn = clamp(dot(n, n), 0.0, 1.0);
  float rim = sqrt(nn);
  vec2 offs = -n * dr.w * 2.6;
  offs.x /= aspect;
  vec3 lens = city(uv + offs, 0.22) * 1.3 + bg * 0.3 + vec3(0.012, 0.014, 0.02);
  // Light bends away at the edge, so the rim goes dark; a thin bright line hugs the very edge.
  lens *= mix(1.0, 0.25, smoothstep(0.8, 0.98, rim));
  lens += bg * 0.7 * smoothstep(0.95, 1.0, rim);
  vec3 N = normalize(vec3(n, sqrt(1.0 - nn) * 1.1 + 0.05));
  vec3 L = normalize(vec3(-0.45, 0.6, 0.65));
  float size = smoothstep(0.004, 0.02, dr.w);
  float spec = pow(max(dot(reflect(-L, N), vec3(0.0, 0.0, 1.0)), 0.0), 60.0);
  lens += vec3(1.0, 0.97, 0.92) * spec * mix(0.25, 1.0, size);
  // Light gathered by the drop pools at its lower edge.
  float pool = smoothstep(0.4, 0.92, -n.y) * (1.0 - smoothstep(0.88, 0.98, rim));
  lens += (bg * 1.1 + vec3(0.04, 0.035, 0.03)) * pool * size;
  return mix(bg, lens, dr.z);
}
`;

const FIRE = /* glsl */ `
vec3 fireColor(float t) {
  t = clamp(t, 0.0, 1.4);
  return vec3(t * 1.25, pow(t, 2.0) * 0.95, pow(t, 5.0) * 0.75);
}

vec3 scene(vec2 fc) {
  vec2 uv = fc / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float t = uTime;
  float heat = mix(0.2, 1.0, uI);
  vec3 col = vec3(0.022, 0.010, 0.008) + vec3(0.06, 0.018, 0.004) * (1.0 - uv.y);

  // Licking flames: noise that rises and folds back on itself.
  vec2 q = p * vec2(2.4, 1.5);
  vec2 w = vec2(fbm(q + vec2(0.0, -t * 1.1)), fbm(q * 1.3 + vec2(5.2, -t * 1.5)));
  float f = fbm(q * 1.7 + w * 1.5 + vec2(0.0, -t * 2.3));
  float reach = heat * (0.62 + 0.55 * fbm(vec2(p.x * 1.3, t * 0.25))) * mix(0.55, 1.0, smoothstep(0.25, 0.9, uv.x));
  float body = f * 1.15 - uv.y / max(reach, 0.06) * 0.82;
  float flame = smoothstep(0.0, 0.55, body);
  col += fireColor(flame * 1.25) * flame;
  // Warm light thrown up by the fire.
  col += vec3(0.32, 0.09, 0.015) * heat * exp(-uv.y * 3.0) * 0.6;

  // The bed of coals, cracked and breathing.
  float bedTop = 0.07 + 0.05 * fbm(vec2(p.x * 2.5, 0.0)) + 0.03 * smoothstep(0.3, 0.7, noise(vec2(p.x * 4.0, 3.0)));
  float bed = below(uv.y, bedTop, 0.006);
  float cracks = pow(fbm(p * vec2(14.0, 9.0) + vec2(0.0, t * 0.15)), 2.4);
  float breath = 0.75 + 0.25 * sin(t * 1.3 + p.x * 4.0);
  col = mix(col, vec3(0.03, 0.012, 0.008) + fireColor(cracks * 1.6 * breath) * 0.9, bed);

  // Embers drifting up.
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float sc = 9.0 + fl * 7.0;
    vec2 g = p * sc + vec2(0.0, -t * (0.35 + fl * 0.12) * sc);
    vec2 id = floor(g);
    vec3 h = hash32(id + fl * 11.0);
    if (h.z > 0.035 + uI * 0.16) continue;
    vec2 c = id + 0.5 + vec2(sin(t * (1.0 + h.x) + h.y * 6.28) * 0.35, 0.0) + (h.xy - 0.5) * 0.7;
    float d = length(g - c);
    float flick = 0.6 + 0.4 * sin(t * (6.0 + h.y * 8.0) + h.x * 30.0);
    float life = 1.0 - smoothstep(0.2, 0.95, uv.y);
    col += vec3(1.0, 0.5, 0.15) * (exp(-d * d * 420.0) + 0.12 * exp(-d * d * 30.0)) * flick * life * (1.2 - fl * 0.3);
  }
  return col;
}
`;

const SNOW = /* glsl */ `
vec3 scene(vec2 fc) {
  vec2 uv = fc / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float t = uTime;
  vec3 col = mix(vec3(0.06, 0.08, 0.13), vec3(0.012, 0.018, 0.04), smoothstep(0.0, 1.0, uv.y));

  // Distant pines on the ridge, then a few warm windows in the valley.
  float ridge = 0.3 + 0.06 * fbm(vec2(p.x * 1.6, 3.0));
  float tree = 1.0 - abs(fract(p.x * 14.0) - 0.5) * 2.0;
  ridge += tree * 0.05 * step(0.35, hash11(floor(p.x * 14.0)));
  col = mix(col, vec3(0.018, 0.026, 0.045), below(uv.y, ridge, 0.002));
  vec2 wg = p * vec2(40.0, 60.0);
  vec2 wid = floor(wg);
  float lit = step(0.93, hash21(wid)) * band(uv.y, 0.14, 0.24, 0.002) * band(fract(wg.x), 0.3, 0.7, 0.05) * band(fract(wg.y), 0.3, 0.7, 0.05);
  col += vec3(1.0, 0.7, 0.35) * lit * 0.7;

  // Snow on the ground.
  float ground = 0.12 + 0.025 * sin(p.x * 2.3 + 1.0) + 0.015 * fbm(p * vec2(5.0, 1.0));
  float gm = below(uv.y, ground, 0.003);
  vec3 drift = mix(vec3(0.24, 0.29, 0.40), vec3(0.50, 0.56, 0.68), uv.y / ground) * (0.85 + 0.3 * fbm(p * vec2(9.0, 30.0)));
  col = mix(col, drift, gm);

  // Flakes: the far ones small and sharp, the near ones big and out of focus.
  float amount = 0.08 + 0.3 * uI;
  for (int l = 0; l < 4; l++) {
    float fl = float(l) / 3.0;
    float sc = mix(26.0, 5.0, fl);
    vec2 g = p * sc + vec2(sin(t * 0.25 + fl * 3.0) * 0.6, t * mix(0.05, 0.2, fl) * sc);
    vec2 id = floor(g);
    vec3 h = hash32(id + fl * 17.0);
    if (h.z > amount * mix(1.0, 0.3, fl)) continue;
    vec2 c = id + 0.5 + (h.xy - 0.5) * 0.8 + vec2(sin(t * (0.6 + h.x) + h.y * 6.28) * 0.15, 0.0);
    float d = length(g - c);
    float r = mix(0.04, 0.09, h.x * h.x) * (1.0 + fl * 0.5);
    float soft = mix(0.02, 0.6, fl) * r;
    float flake = 1.0 - smoothstep(r - soft * 0.5, r + soft, d);
    col += vec3(0.88, 0.92, 1.0) * flake * mix(0.8, 0.45, fl);
  }
  return col;
}
`;

const AURORA = /* glsl */ `
vec3 scene(vec2 fc) {
  vec2 uv = fc / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float t = uTime;
  vec3 col = mix(vec3(0.012, 0.035, 0.05), vec3(0.0, 0.006, 0.02), uv.y);

  vec2 sg = p * 90.0;
  vec2 sid = floor(sg);
  vec3 sh = hash32(sid);
  float sd = length(fract(sg) - 0.5 - (sh.xy - 0.5) * 0.6);
  col += vec3(0.85, 0.9, 1.0) * pow(sh.z, 18.0) * exp(-sd * sd * 60.0) * (0.7 + 0.3 * sin(t * 3.0 + sh.x * 40.0));

  float power = 0.55 + 0.75 * uI;
  float s = t * 0.06;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float base = 0.48 + fi * 0.06 + 0.4 * (fbm(vec2(p.x * 0.55 + fi * 3.1, s * 2.0 + fi)) - 0.5) + 0.07 * sin(p.x * 2.2 + fi * 1.7 + s * 3.0);
    float dy = uv.y - base;
    float rays = 0.45 + 0.55 * fbm(vec2(p.x * 16.0 + fi * 7.0 + fbm(vec2(p.x * 2.0, s * 4.0)) * 3.0, s * 5.0));
    float curtain = (dy > 0.0 ? exp(-dy * mix(3.5, 6.0, fi / 3.0)) : exp(dy * 45.0)) * rays * (0.4 + 0.9 * smoothstep(0.3, 0.7, fbm(vec2(p.x * 1.1 + fi * 5.0, s * 3.0))));
    vec3 c = mix(vec3(0.15, 1.0, 0.55), uAccent, 0.3);
    c = mix(c, vec3(0.6, 0.25, 0.9), smoothstep(0.1, 0.4, dy));
    col += c * curtain * 0.62 * power;
  }
  // The sky glows green under the curtains.
  col += vec3(0.03, 0.16, 0.09) * power * smoothstep(0.25, 0.6, uv.y) * (1.0 - smoothstep(0.6, 1.0, uv.y));

  // Mountains, with the lights reflected faintly in the lake below.
  float m = 0.2 + 0.1 * fbm(vec2(p.x * 1.4, 2.0)) + 0.06 * (1.0 - abs(fract(p.x * 0.9) - 0.5) * 2.0);
  col = mix(col, vec3(0.006, 0.012, 0.018), below(uv.y, m, 0.002));
  float lake = below(uv.y, 0.1, 0.002);
  float shimmer = fbm(vec2(p.x * 3.0, uv.y * 40.0 + t * 0.2));
  col = mix(col, vec3(0.008, 0.03, 0.035) + vec3(0.08, 0.45, 0.28) * power * 0.22 * shimmer, lake);
  return col;
}
`;

const FIREFLIES = /* glsl */ `
vec3 scene(vec2 fc) {
  vec2 uv = fc / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float t = uTime;
  vec3 col = mix(vec3(0.07, 0.10, 0.09), vec3(0.015, 0.03, 0.05), smoothstep(0.1, 1.0, uv.y));

  // Two rows of pines, the far row hazier.
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    float k = 7.0 + fl * 4.0;
    float cell = floor(p.x * k + fl * 0.5);
    float tri = 1.0 - abs(fract(p.x * k + fl * 0.5) - 0.5) * 2.0;
    float h = (0.45 - fl * 0.15) + hash11(cell + fl * 9.0) * 0.18;
    float top = (0.22 - fl * 0.05) + tri * h + 0.01 * noise(vec2(p.x * 80.0, fl));
    col = mix(col, mix(vec3(0.03, 0.05, 0.05), vec3(0.012, 0.02, 0.018), fl), below(uv.y, top, 0.003));
  }
  // Grass in front.
  float blades = 0.07 + 0.06 * pow(abs(sin(p.x * 70.0 + sin(p.x * 11.0) * 2.0)), 6.0) + 0.02 * noise(vec2(p.x * 30.0, 0.0));
  col = mix(col, vec3(0.006, 0.012, 0.008), below(uv.y, blades, 0.003));

  float amount = 0.1 + 0.35 * uI;
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    float sc = 6.0 + fl * 5.0;
    vec2 g = p * sc;
    vec2 id = floor(g);
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 cid = id + vec2(float(x), float(y));
        vec3 h = hash32(cid + fl * 13.0);
        if (h.z > amount) continue;
        vec2 c = cid + 0.5 + (h.yx - 0.5) * 0.9 + vec2(sin(t * 0.4 * (0.5 + h.x) + h.y * 6.28), cos(t * 0.33 * (0.5 + h.y) + h.x * 6.28)) * 0.45;
        float d = length(g - c) / sc;
        float blink = pow(max(0.0, sin(t * (0.8 + h.y * 1.6) + h.z * 40.0)), 4.0);
        float glow = exp(-d * d * 9000.0) * 1.4 + exp(-d * d * 500.0) * 0.35 + exp(-d * d * 60.0) * 0.05;
        col += mix(vec3(0.85, 1.0, 0.35), uAccent, 0.3) * glow * blink * (1.0 - fl * 0.35);
      }
    }
  }
  return col;
}
`;

const SAKURA = /* glsl */ `
float petal(vec2 q, float r) {
  float body = length(q * vec2(1.0, 1.55)) - r;
  float notch = length(q - vec2(0.0, r * 0.66)) - r * 0.2;
  return max(body, -notch);
}

vec3 scene(vec2 fc) {
  vec2 uv = fc / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float t = uTime;
  vec3 col = mix(vec3(0.17, 0.08, 0.12), vec3(0.04, 0.025, 0.07), smoothstep(0.0, 1.0, uv.y));
  col += vec3(0.25, 0.1, 0.08) * exp(-abs(uv.y - 0.2) * 6.0) * 0.4;

  // A blossoming branch reaching in from the top right.
  vec2 bp = p - vec2(aspect, 1.0);
  float branchY = -0.18 + 0.12 * bp.x + 0.04 * sin(bp.x * 6.0) + 0.02 * fbm(vec2(bp.x * 8.0, 1.0));
  float width = 0.004 + 0.012 * smoothstep(-aspect * 0.6, 0.0, bp.x);
  float limb = 1.0 - smoothstep(width * 0.6, width + 0.003, abs(bp.y - branchY));
  limb *= smoothstep(-aspect * 0.55, -aspect * 0.35, bp.x);
  float bloom = smoothstep(0.55, 0.7, fbm(p * 9.0)) * (1.0 - smoothstep(0.02, 0.12, abs(bp.y - branchY - 0.02)));
  bloom *= smoothstep(-aspect * 0.6, -aspect * 0.3, bp.x);
  col = mix(col, vec3(0.06, 0.025, 0.03), limb);
  col = mix(col, mix(vec3(0.85, 0.45, 0.6), vec3(1.0, 0.78, 0.86), fbm(p * 30.0)) * 0.75, bloom);

  float amount = 0.1 + 0.8 * uI;
  float gust = 0.4 + 0.6 * uI;
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float sc = mix(14.0, 5.0, fl / 2.0);
    vec2 g = p * sc + vec2(t * gust * mix(0.08, 0.25, fl / 2.0) * sc, t * mix(0.05, 0.14, fl / 2.0) * sc);
    vec2 id = floor(g);
    vec3 h = hash32(id + fl * 21.0);
    if (h.z > amount) continue;
    vec2 c = id + 0.5 + (h.xy - 0.5) * 0.5 + vec2(sin(t * (0.7 + h.x) + h.y * 6.28) * 0.15, 0.0);
    vec2 q = g - c;
    float a = t * (0.6 + h.x * 1.2) + h.y * 6.28;
    q = mat2(cos(a), sin(a), -sin(a), cos(a)) * q;
    float tumble = cos(t * (1.1 + h.z * 2.0) + h.x * 9.0);
    q.x /= max(abs(tumble), 0.18);
    float r = mix(0.1, 0.16, h.x);
    float dist = petal(q, r);
    float aa = 0.02 / max(abs(tumble), 0.18) + 0.01;
    float m = 1.0 - smoothstep(-aa, aa, dist);
    vec3 pc = mix(vec3(1.0, 0.62, 0.76), vec3(1.0, 0.86, 0.9), smoothstep(-r, r, q.y));
    pc *= 0.55 + 0.45 * abs(tumble);
    col = mix(col, pc * mix(0.75, 1.0, fl / 2.0), m);
  }
  return col;
}
`;

const OCEAN = /* glsl */ `
float cells(vec2 x, float t) {
  vec2 n = floor(x), f = fract(x);
  float f1 = 8.0, f2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      o = 0.5 + 0.45 * sin(t + 6.2831 * o);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
    }
  }
  return sqrt(f2) - sqrt(f1);
}

vec3 scene(vec2 fc) {
  vec2 uv = fc / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float t = uTime;
  vec3 col = mix(vec3(0.004, 0.03, 0.05), vec3(0.02, 0.15, 0.2), pow(uv.y, 1.4));

  // Light shafts from the surface, swaying.
  float shafts = fbm(vec2(p.x * 2.2 + uv.y * 0.9 + t * 0.05, t * 0.08));
  col += vec3(0.12, 0.35, 0.38) * pow(shafts, 3.0) * smoothstep(0.1, 1.0, uv.y) * 0.9;
  // The surface itself, rippling.
  float surf = cells(p * vec2(3.0, 9.0) + vec2(0.0, t * 0.2), t * 0.9);
  col += vec3(0.3, 0.7, 0.75) * (1.0 - smoothstep(0.0, 0.1, surf)) * smoothstep(0.86, 1.0, uv.y) * 0.5;

  // The sea floor, laced with caustics.
  float floorY = 0.14 + 0.04 * fbm(vec2(p.x * 2.0, 4.0));
  float fm = below(uv.y, floorY, 0.004);
  float caustic = pow(1.0 - smoothstep(0.0, 0.14, cells(p * 7.0, t * 0.8)), 2.0);
  vec3 sand = vec3(0.07, 0.12, 0.11) + vec3(0.25, 0.55, 0.5) * caustic * 0.55;
  col = mix(col, sand * (0.6 + uv.y / floorY * 0.4), fm);

  // Drifting specks.
  vec2 sg = p * 40.0 + vec2(t * 0.2, t * 0.3);
  vec2 sid = floor(sg);
  vec3 sh = hash32(sid);
  float sd = length(fract(sg) - 0.5 - (sh.xy - 0.5) * 0.6);
  col += vec3(0.5, 0.8, 0.8) * step(0.85, sh.z) * exp(-sd * sd * 120.0) * 0.25;

  // Bubbles rising.
  float amount = 0.05 + 0.32 * uI;
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    float sc = 8.0 + fl * 6.0;
    vec2 g = p * sc - vec2(0.0, t * (0.5 + fl * 0.2) * sc * 0.3);
    vec2 id = floor(g);
    vec3 h = hash32(id + fl * 7.0);
    if (h.z > amount) continue;
    vec2 c = id + 0.5 + vec2(sin(t * 2.0 + h.x * 20.0) * 0.1, 0.0) + (h.xy - 0.5) * 0.6;
    vec2 q = g - c;
    float r = mix(0.06, 0.18, h.x * h.x);
    float d = length(q);
    float edge = exp(-pow((d - r) / (0.022 + r * 0.08), 2.0));
    float inner = 1.0 - smoothstep(r - 0.02, r, d);
    float spot = exp(-dot(q - vec2(-0.35, 0.4) * r, q - vec2(-0.35, 0.4) * r) / (r * r * 0.03));
    col = col * (1.0 - inner * 0.15) + vec3(0.6, 0.9, 0.95) * (edge * 0.5 + spot * 0.9) * (1.0 - fl * 0.3);
  }
  return col;
}
`;

const STORM = /* glsl */ `
float boltX(float y, float slot, float x0) {
  return x0 + (fbm(vec2(y * 5.0, slot * 3.1)) - 0.5) * 0.4 + (noise(vec2(y * 40.0, slot)) - 0.5) * 0.03;
}

vec3 scene(vec2 fc) {
  vec2 uv = fc / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float t = uTime;

  float slot = floor(t * 0.55);
  float ph = fract(t * 0.55);
  float strike = step(hash11(slot * 3.7 + 1.0), uI * 0.8);
  float flash = strike * (exp(-ph * 22.0) + 0.7 * exp(-abs(ph - 0.09) * 45.0) + 0.4 * exp(-abs(ph - 0.2) * 60.0));

  float cloud = fbm(p * vec2(1.2, 2.6) + vec2(t * 0.04, 0.0) + fbm(p * 2.0 + t * 0.02));
  vec3 col = mix(vec3(0.03, 0.032, 0.055), vec3(0.2, 0.2, 0.26), smoothstep(0.3, 0.85, cloud) * smoothstep(0.05, 0.9, uv.y));
  col += vec3(0.32, 0.2, 0.12) * smoothstep(0.55, 0.08, uv.y) * smoothstep(0.25, 0.8, cloud) * 0.45;
  col += vec3(0.45, 0.45, 0.65) * flash * smoothstep(0.35, 0.9, cloud) * 0.6;
  col += vec3(0.2, 0.2, 0.3) * flash * 0.15;

  // The bolt and one fork.
  float x0 = mix(0.3, 0.92, hash11(slot * 9.1)) * aspect;
  float yEnd = mix(0.05, 0.3, hash11(slot * 5.3));
  float visible = strike * step(ph, 0.22) * (0.6 + 0.4 * step(fract(ph * 30.0), 0.6));
  float dist = abs(p.x - boltX(uv.y, slot, x0));
  float bolt = step(yEnd, uv.y) * (exp(-dist * 1100.0) * 1.6 + exp(-dist * 70.0) * 0.25);
  float yb = mix(0.45, 0.7, hash11(slot * 2.2));
  float dir = hash11(slot * 4.4) < 0.5 ? -1.0 : 1.0;
  float fx = boltX(yb, slot, x0) + (yb - uv.y) * dir * 0.5 + (noise(vec2(uv.y * 30.0, slot + 5.0)) - 0.5) * 0.04;
  float fork = band(uv.y, yb - 0.28, yb, 0.01) * exp(-abs(p.x - fx) * 1400.0) * (1.0 - (yb - uv.y) / 0.28);
  col += mix(vec3(0.85, 0.85, 1.0), uAccent, 0.25) * (bolt + fork) * visible;

  // City far below, then heavy slanted rain.
  float roofs = 0.08 + 0.06 * step(0.5, hash11(floor(p.x * 20.0))) + 0.04 * hash11(floor(p.x * 7.0));
  col = mix(col, vec3(0.01, 0.01, 0.018) + vec3(0.15, 0.15, 0.25) * flash * 0.3, below(uv.y, roofs, 0.002));
  vec2 win = floor(p * vec2(160.0, 220.0));
  col += vec3(1.0, 0.72, 0.4) * step(0.9, hash21(win)) * below(uv.y, roofs - 0.01, 0.002) * 0.5;
  float rain = 0.15 + 0.85 * uI;
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    vec2 s = vec2((p.x + p.y * 0.25) * (90.0 - fl * 40.0), p.y * (2.0 - fl * 0.6) + t * (4.0 + fl * 2.0));
    float sh = hash11(floor(s.x) + fl * 50.0);
    float line = (1.0 - smoothstep(0.0, 0.2, abs(fract(s.x) - 0.5))) * smoothstep(0.75, 1.0, fract(s.y + sh * 9.0));
    col += vec3(0.5, 0.55, 0.7) * line * step(sh, rain * 0.6) * (0.05 + flash * 0.3) * (1.0 + fl);
  }
  return col;
}
`;

const NIGHT_SKY = /* glsl */ `
float segment(vec2 p, vec2 a, vec2 b, out float along) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  along = h;
  return length(pa - ba * h);
}

vec3 scene(vec2 fc) {
  vec2 uv = fc / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float t = uTime;
  vec3 col = mix(vec3(0.035, 0.04, 0.075), vec3(0.004, 0.006, 0.018), smoothstep(0.0, 0.9, uv.y));

  // The Milky Way: a dusty band across the sky.
  vec2 axis = normalize(vec2(1.0, 0.55));
  float across = dot(p - vec2(aspect * 0.5, 0.45), vec2(-axis.y, axis.x));
  float galaxy = exp(-across * across * 18.0);
  float dust = fbm(p * 5.0 + 3.0);
  float lanes = smoothstep(0.45, 0.75, fbm(p * 9.0 + vec2(dust * 2.0)));
  col += mix(vec3(0.12, 0.11, 0.16), vec3(0.2, 0.15, 0.12), dust) * galaxy * dust * (1.0 - lanes * 0.8) * 0.9;

  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    vec2 g = p * (40.0 + fl * 45.0) + fl * 17.0;
    vec2 id = floor(g);
    vec3 h = hash32(id);
    float d = length(fract(g) - 0.5 - (h.xy - 0.5) * 0.7);
    float bright = pow(h.z, mix(10.0, 22.0, fl / 2.0)) * (1.0 + galaxy * 2.0);
    vec3 tint = mix(vec3(0.7, 0.8, 1.0), vec3(1.0, 0.85, 0.7), hash11(h.x * 91.0));
    col += tint * bright * exp(-d * d * (40.0 + fl * 30.0)) * (0.75 + 0.25 * sin(t * (2.0 + h.y * 4.0) + h.x * 50.0)) * 1.5;
  }

  // Meteors.
  for (int k = 0; k < 3; k++) {
    float fk = float(k);
    float clock = t * 0.32 + fk * 0.37;
    float slot = floor(clock);
    float ph = fract(clock);
    vec3 h = hash32(vec2(slot, fk * 13.0));
    if (h.x > uI * 0.9) continue;
    vec2 dir = normalize(vec2(-1.0, -0.42 - h.y * 0.3));
    vec2 start = vec2(mix(0.45, 1.0, h.y) * aspect, mix(0.75, 1.05, h.z));
    float life = smoothstep(0.0, 0.08, ph) * (1.0 - smoothstep(0.35, 0.55, ph));
    vec2 head = start + dir * ph * 1.6;
    float along;
    float d = segment(p, head - dir * 0.35, head, along);
    col += mix(vec3(0.85, 0.9, 1.0), uAccent, 0.35) * (exp(-d * d * 1.5e5) + exp(-d * d * 4e3) * 0.15) * along * along * life * 1.4;
  }

  // Dunes on the horizon, black against the sky.
  float hills = 0.1 + 0.05 * fbm(vec2(p.x * 1.2, 5.0)) + 0.03 * sin(p.x * 2.0);
  col = mix(col, vec3(0.006, 0.006, 0.012), below(uv.y, hills, 0.002));
  return col;
}
`;

const DESERT = /* glsl */ `
float dune(float x, float f, float ph) {
  float s = fract(x * f + ph);
  return s < 0.72 ? smoothstep(0.0, 1.0, s / 0.72) : smoothstep(0.0, 1.0, (1.0 - s) / 0.28);
}

vec3 scene(vec2 fc) {
  vec2 uv = fc / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float t = uTime;

  // Heat shimmer near the horizon when the wind is up.
  float shimmer = uI * 0.0025 * band(uv.y, 0.25, 0.5, 0.05);
  p.x += sin(uv.y * 140.0 + t * 7.0) * shimmer;

  vec3 col = mix(vec3(0.5, 0.24, 0.1), vec3(0.06, 0.05, 0.12), smoothstep(0.25, 1.0, uv.y));
  vec2 sun = vec2(aspect * 0.8, 0.4);
  float sd = length(p - sun);
  col += vec3(1.0, 0.62, 0.3) * exp(-sd * 5.0) * 0.45 + vec3(1.0, 0.85, 0.6) * (1.0 - smoothstep(0.045, 0.05, sd));

  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float f = 0.7 + fl * 0.5;
    float ph = fl * 0.37;
    float base = 0.36 - fl * 0.1;
    float amp = 0.07 + fl * 0.05;
    float s = dune(p.x, f, ph);
    float top = base + amp * s + 0.012 * fbm(vec2(p.x * 3.0, fl));
    float lit = fract(p.x * f + ph) < 0.72 ? 1.0 : 0.35;
    vec3 sand = mix(vec3(0.35, 0.17, 0.07), vec3(0.75, 0.42, 0.18), lit * (0.5 + 0.5 * s));
    sand = mix(sand, col, 0.55 - fl * 0.22);
    sand *= 0.55 + fl * 0.2 - (top - uv.y) * 1.2;
    col = mix(col, max(sand, vec3(0.03, 0.015, 0.01)), below(uv.y, top, 0.003));

    // Sand blowing off the crests.
    float near = band(uv.y, top - 0.04, top + 0.05, 0.02);
    vec2 g = vec2(p.x * 45.0 - t * (3.0 + fl * 2.0), uv.y * 160.0);
    vec2 id = floor(g);
    float h = hash21(id + fl * 5.0);
    float grain = step(1.0 - uI * 0.35, h) * (1.0 - smoothstep(0.0, 0.5, abs(fract(g.y) - 0.5))) * fract(g.x);
    col += vec3(0.95, 0.7, 0.45) * grain * near * 0.35;
  }
  return col;
}
`;

const BODIES: Record<ThemeId, string> = {
  rain: RAIN,
  fire: FIRE,
  snow: SNOW,
  aurora: AURORA,
  fireflies: FIREFLIES,
  sakura: SAKURA,
  ocean: OCEAN,
  storm: STORM,
  "night-sky": NIGHT_SKY,
  desert: DESERT,
};

export function fragmentFor(theme: ThemeId) {
  return COMMON + BODIES[theme];
}

/** How long an event lasts, in seconds. */
export const EVENT_SECONDS: Record<ThemeId, number> = {
  rain: 40,
  fire: 26,
  snow: 34,
  aurora: 30,
  fireflies: 28,
  sakura: 26,
  ocean: 24,
  storm: 22,
  "night-sky": 26,
  desert: 22,
};

// ---------------------------------------------------------------------------------------------
// Layers: shaders drawn into the window-wide effects layer (particles.ts) rather than the hero.
// They are see-through, so each returns premultiplied colour with alpha, in CSS px: uSize is the
// strip's size, uPointer the cursor (x, y from the strip's top, strength 0..1), and uTune the
// effects settings as factors (amount, size, wind -1..1, randomness with 1 as designed).

const LAYER = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform vec2 uSize;
uniform float uTime;
uniform float uI;
uniform vec3 uAccent;
uniform vec3 uPointer;
uniform vec4 uTune;
out vec4 outColor;
${HELPERS}
vec4 layer(vec2 fc);

void main() {
  outColor = layer(gl_FragCoord.xy);
}
`;

// A fire burning along the bottom edge of the window, the hero's flame (after Leonxlnx/procedural-fire)
// laid out in CSS px: noise that rises and folds back on itself, cut off at a height that wanders
// along the edge in tongues. Calm, it is a low bed of flames; an event sends them up the window.
const FIRE_LAYER = /* glsl */ `
vec3 fireColor(float t) {
  t = clamp(t, 0.0, 1.4);
  return vec3(t * 1.25, pow(t, 2.0) * 0.95, pow(t, 5.0) * 0.75);
}

vec4 layer(vec2 fc) {
  vec2 c = fc / uRes * uSize;
  float t = uTime;
  float size = uTune.y;
  // The cursor bends the flames away from it (smoothly through its own x, so the fire never tears
  // into a seam under it); the wind leans them.
  vec2 d = c - vec2(uPointer.x, uSize.y - uPointer.y);
  c.x += d.x / sqrt(d.x * d.x + 900.0) * uPointer.z * 60.0 * exp(-dot(d, d) / 9000.0);
  c.x -= uTune.z * c.y * 0.5;
  vec2 q = c / (vec2(80.0, 120.0) * size);
  vec2 w = vec2(fbm(q + vec2(0.0, -t * 1.1)), fbm(q * 1.3 + vec2(5.2, -t * 1.5)));
  float f = fbm(q * 1.7 + w * 1.5 + vec2(0.0, -t * 2.3));
  float spread = 0.6 * uTune.w;
  float tongues = clamp(1.0 + spread * (fbm(vec2(c.x / (240.0 * size), t * 0.25)) - 0.5) * 2.0, 0.25, 1.8);
  float reach = (70.0 + 330.0 * uI) * size * tongues * min(uTune.x, 1.8);
  float body = f * 1.15 - c.y / max(reach, 1.0) * 0.82;
  float flame = smoothstep(0.0, 0.55, body) * step(0.01, uTune.x);
  // Hot yellow at the heart, never a white band over the page.
  vec3 col = fireColor(flame * (0.95 + 0.25 * uI)) * flame * 0.85;
  // Coals along the very edge, breathing.
  float coals = exp(-c.y / (7.0 * size)) * (0.45 + 0.55 * fbm(vec2(c.x / 16.0, t * 0.5)));
  col += vec3(1.0, 0.42, 0.1) * coals * min(uTune.x, 1.5) * 0.7;
  float a = clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0);
  return vec4(min(col, vec3(a)), a);
}
`;

// The aurora hanging from the top edge of the window, as in the hero after olawlor/AuroraRendererUnity:
// curtains with a sharp, bright green lower edge, rays that fade upward into a violet fringe, folding
// slowly. The cursor lifts and brightens the curtain near it.
const AURORA_LAYER = /* glsl */ `
vec4 layer(vec2 fc) {
  vec2 uv = fc / uRes;
  float x = uv.x * uSize.x;
  float y = (1.0 - uv.y) * uSize.y;
  float t = uTime * 0.06;
  float size = uTune.y;
  float off = (x - uPointer.x) / 180.0;
  float near = uPointer.z * exp(-off * off) * (1.0 - smoothstep(0.0, uSize.y + 120.0, uPointer.y));
  x -= uTune.z * 40.0 * sin(t * 2.0 + y * 0.01);
  vec3 col = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float px = x / (420.0 * size);
    float edge = (80.0 + 70.0 * uI + fi * 34.0
      + 110.0 * uTune.w * (fbm(vec2(px * 1.3 + fi * 3.1, t * 2.0 + fi)) - 0.5)
      + 22.0 * sin(px * 5.0 + fi * 1.7 + t * 3.0)) * size
      + near * 40.0;
    float dy = edge - y;
    float rays = 0.35 + 0.65 * fbm(vec2(x / (13.0 * size) + fi * 7.0 + fbm(vec2(px * 4.0, t * 4.0)) * 3.0, t * 5.0));
    float hang = dy > 0.0 ? exp(-dy / ((60.0 + 60.0 * uI) * size)) : exp(dy / 5.0);
    float curtain = hang * rays * (0.3 + 0.9 * smoothstep(0.3, 0.7, fbm(vec2(px * 2.2 + fi * 5.0, t * 3.0))));
    vec3 c = mix(vec3(0.15, 1.0, 0.55), uAccent, 0.3);
    c = mix(c, vec3(0.62, 0.26, 0.95), smoothstep(25.0, 120.0, dy));
    col += c * curtain;
  }
  col *= (0.3 + 0.8 * uI) * min(uTune.x, 2.0) * (1.0 + 1.6 * near);
  col *= 1.0 - smoothstep(uSize.y * 0.55, uSize.y, y);
  float a = clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0);
  return vec4(min(col, vec3(a)), a);
}
`;

// Under water: light from the surface comes down in slow slanted rays, and caustics ripple across
// the top where the waves focus it. The cursor stirs the caustics and brightens the water near it.
const OCEAN_LAYER = /* glsl */ `
vec4 layer(vec2 fc) {
  vec2 uv = fc / uRes;
  float x = uv.x * uSize.x;
  float y = (1.0 - uv.y) * uSize.y;
  float t = uTime;
  float size = uTune.y;
  vec2 d = vec2(x, y) - uPointer.xy;
  float near = uPointer.z * exp(-dot(d, d) / 14000.0);
  // Rays: slanted bands that shift slowly, fading with depth.
  float s = x + y * (0.35 + 0.3 * uTune.z);
  float rays = smoothstep(0.42, 0.85, fbm(vec2(s / (110.0 * size), t * 0.12)));
  rays *= exp(-y / ((260.0 + 160.0 * uI) * size));
  // Caustics: the bright folds of light the waves focus, sharp near the surface.
  vec2 p = vec2(x, y) / (95.0 * size) + d * near * 0.004;
  float n = fbm(p + vec2(t * 0.25, t * 0.18));
  float m = fbm(p * 1.4 + n * 1.8 - vec2(t * 0.2, -t * 0.1));
  float caustic = pow(1.0 - abs(m * 2.0 - 1.0), 7.0) * exp(-y / (150.0 * size));
  vec3 water = mix(vec3(0.45, 0.85, 1.0), uAccent, 0.35);
  vec3 col = water * (rays * 0.2 + caustic * 0.3 + near * 0.06) * (0.7 + 0.8 * uI) * min(uTune.x, 2.0);
  col *= 1.0 - smoothstep(uSize.y * 0.7, uSize.y, y);
  float a = clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0);
  return vec4(min(col, vec3(a)), a);
}
`;

/** Themes whose effects layer is a shader strip rather than particles alone. */
export const LAYERS = { fire: FIRE_LAYER, aurora: AURORA_LAYER, ocean: OCEAN_LAYER } as const;

export function layerFragment(body: string) {
  return LAYER + body;
}
