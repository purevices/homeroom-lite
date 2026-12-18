// Cuts the dashboard's sound bank from CC0 recordings (see src/automatic/audio/CREDITS.md).
//   node dev/sounds.mjs <folder for the source recordings>
// Needs ffmpeg. Missing recordings are downloaded into the folder; only the cut bank is kept here.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const RATE = 44100;
const raw = process.argv[2];
if (!raw) throw new Error("Usage: node dev/sounds.mjs <folder for the source recordings>");
mkdirSync(raw, { recursive: true });
const out = path.resolve(import.meta.dirname, "../src/automatic/audio");

const sources = {
  pine: "447/447818_1224849",
  campfire: "370/370938_6621799",
  match: "481/481838_2524442",
  flame: "244/244926_3983630",
  arc: "403/403252_7809148",
  coil: "531/531421_9662992",
  thunder: "536/536900_57789",
  ice: "213/213578_154322",
  lake: "52/52143_623488",
  splash: "434/434978_1661766",
  drop: "792/792932_71257",
  pour: "257/257957_3025911",
  wind: "146/146914_1661766",
  paper: "405/405320_5387364",
  gravel: "179/179341_544580",
  vinyl: "556/556722_9159316",
  spool: "504/504516_4354684",
  keys: "680/680832_8154780",
  toggle: "361/361371_5984825",
  pencil: "426/426261_4653215",
  // Fire, added 18 December 2026
  night: "681/681366_5752443",
  gas: "181/181577_1857065",
  gas2: "181/181578_1857065",
  strike: "181/181580_1857065",
  whoosh: "260/260555_3968707",
  flare: "530/530355_10106687",
  combust: "412/412558_6031117",
  rumble: "794/794817_5487341",
  dying: "508/508845_1934171",
  wick: "662/662891_14083205",
  torch: "453/453408_612689",
  burning: "528/528662_6205775",
  steam: "870/870180_15636277",
  oven: "727/727387_14889307",
};

function load(name) {
  // A lossless original, when one was downloaded by hand, beats the lossy preview.
  const base = path.join(raw, path.basename(sources[name]));
  const original = [".wav", ".flac"].map((x) => base + x).find(existsSync);
  const file = original ?? base + "-hq.ogg";
  if (!existsSync(file))
    execFileSync("curl", [
      ...["-sSfL", "--max-time", "110", "-o", file],
      `https://cdn.freesound.org/previews/${sources[name]}-hq.ogg`,
    ]);
  const { stdout, status } = spawnSync(
    "ffmpeg",
    ["-v", "error", "-i", file, "-ac", "1", "-ar", String(RATE), "-f", "f32le", "-"],
    { maxBuffer: 2 ** 28 },
  );
  if (status) throw new Error("ffmpeg could not read " + file);
  return new Float32Array(stdout.buffer, stdout.byteOffset, stdout.length >> 2).slice();
}

/** Second-order high-pass: takes out room rumble and mains hum, leaves the snap. */
function highpass(x, hz) {
  const w = (2 * Math.PI * hz) / RATE;
  const a = Math.sin(w) / Math.SQRT2;
  const c = Math.cos(w);
  const [b0, b1, a1, a2] = [(1 + c) / 2, -(1 + c), -2 * c, 1 - a].map((v) => v / (1 + a));
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  return x.map((v) => {
    const y = b0 * (v + x2) + b1 * x1 - a1 * y1 - a2 * y2;
    [x2, x1, y2, y1] = [x1, v, y1, y];
    return y;
  });
}

/** Second-order low-pass: keeps a roar from doubling the crackle above it. */
function lowpass(x, hz) {
  const w = (2 * Math.PI * hz) / RATE;
  const a = Math.sin(w) / Math.SQRT2;
  const c = Math.cos(w);
  const [b0, b1, a1, a2] = [(1 - c) / 2, 1 - c, -2 * c, 1 - a].map((v) => v / (1 + a));
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  return x.map((v) => {
    const y = b0 * (v + x2) + b1 * x1 - a1 * y1 - a2 * y2;
    [x2, x1, y2, y1] = [x1, v, y1, y];
    return y;
  });
}

const cache = new Map();
function source(name, hz) {
  const key = name + hz;
  if (!cache.has(name)) cache.set(name, load(name));
  if (!cache.has(key)) cache.set(key, highpass(cache.get(name), hz));
  return cache.get(key);
}
const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

/** Starts 0.7 ms before the snap nearest the given time, and lets the tail fall away. */
function hit(x, at, length, tail = 0.55, sense = 0.16) {
  const from = Math.max(0, Math.round((at - 0.02) * RATE));
  const near = x.subarray(from, from + Math.round(0.09 * RATE));
  const top = peak(near);
  const start = Math.max(0, from + near.findIndex((v) => Math.abs(v) > top * sense) - 31);
  const clip = x.slice(start, start + Math.round(length * RATE));
  const fall = Math.round(clip.length * tail);
  for (let i = 0; i < fall; i++) clip[clip.length - 1 - i] *= (i / fall) ** 1.5;
  for (let i = 0; i < 18; i++) clip[i] *= i / 18;
  return clip;
}

/** Single, clean snaps: quiet before, gone soon after, peaking inside the given range. */
function snaps(x, [from, to], [low, high], length, count) {
  const found = [];
  const step = 64;
  for (let i = from * RATE; i < to * RATE && found.length < count; i += step) {
    const top = peak(x.subarray(i, i + step));
    if (top < low) continue;
    const whole = peak(x.subarray(i, i + length * RATE));
    const before = peak(x.subarray(i - 0.02 * RATE, i - step));
    const after = peak(x.subarray(i + length * 0.75 * RATE, i + length * 1.3 * RATE));
    if (whole < high && before < whole * 0.13 && after < whole * 0.2)
      found.push(hit(x, i / RATE, length));
    i += length * RATE;
  }
  return found;
}

/** A longer piece with its own rise and fall. */
function swell(x, at, length, top = 0.3) {
  const clip = x.slice(at * RATE, (at + length) * RATE);
  return clip.map((v, i) => {
    const t = i / clip.length;
    const u = t < top ? t / top : (1 - t) / (1 - top);
    return v * u * u * (3 - 2 * u);
  });
}

/** A bed whose end is already blended into its start, so it can repeat without a seam. */
function bed(x, at, length, fade = 0.6) {
  const n = Math.round(length * RATE);
  const over = Math.round(fade * RATE);
  const clip = x.slice(at * RATE, at * RATE + n + over);
  for (let i = 0; i < over; i++) {
    const a = (Math.PI / 2) * (i / over);
    clip[i] = clip[n + i] * Math.cos(a) + clip[i] * Math.sin(a);
  }
  return clip.subarray(0, n);
}

/** Played at another speed: lower and longer below 1. */
function speed(x, rate) {
  return Float32Array.from({ length: Math.floor((x.length - 1) / rate) }, (_, i) => {
    const t = i * rate;
    const k = Math.floor(t);
    return x[k] + (x[k + 1] - x[k]) * (t - k);
  });
}

const pine = source("pine", 180);
const coil = source("coil", 140);
const match = source("match", 130);
const arc = source("arc", 110);
const ice = source("ice", 160);
const splash = source("splash", 90);
const thunder = source("thunder", 45);
const gravel = source("gravel", 140);
const keys = source("keys", 90);
const wind = source("wind", 190);
const spool = source("spool", 160);
const at = (x, times, length, tail, sense) => times.map((t) => hit(x, t, length, tail, sense));

const takes = {
  // Interface
  toggle: at(source("toggle", 200), [0.99, 2.29, 4.11, 6.57, 7.61, 10.48], 0.075),
  key: at(keys, [5.6, 6.58, 7.72, 8.87, 10.54, 11.6], 0.13, 0.7, 0.45),
  tick: at(
    source("pencil", 500),
    [2.04, 2.67, 3.16, 4.05, 4.54, 6.5, 7.46, 8.4, 9.38],
    0.045,
    0.6,
    0.5,
  ),
  paper: at(source("paper", 160), [0.26, 0.7, 1.11, 1.58, 2.06], 0.24, 0.8),
  // Fire
  pop: at(
    pine,
    [
      ...[6.41, 16.33, 22.06, 33.94, 34.43, 37.62, 40.49, 42.21, 55.17, 58.95, 70.49, 80.35],
      ...[86.28, 96.47, 100.33, 122.04, 179.28, 181.45],
    ],
    0.095,
  ),
  snap: snaps(pine, [30, 150], [0.02, 0.2], 0.03, 20),
  match: [
    ...at(match, [0.68, 2.08, 3.97, 7.37, 8.78, 10.67], 0.62, 0.8),
    hit(source("strike", 130), 0.02, 0.62, 0.8),
  ],
  // A gas fire catching: the low whoomph.
  ignite: [
    hit(source("gas", 70), 1.72, 0.7, 0.75),
    hit(source("gas2", 70), 1.72, 0.7, 0.75),
    hit(source("combust", 70), 0.3, 0.8, 0.7),
    hit(source("flare", 70), 0.01, 0.7, 0.6),
  ],
  // Fire thrown through the air, never sped up.
  whoosh: [
    hit(source("whoosh", 70), 0.02, 1.1, 0.75),
    hit(source("flare", 90), 0.01, 0.7, 0.6),
    swell(source("flame", 70), 0.2, 0.9, 0.2),
  ],
  // Gas burning up into a roar.
  surge: [swell(source("gas2", 70), 5.4, 3.2, 0.6), swell(source("gas2", 70), 6.4, 2, 0.5)],
  // Paper and card catching.
  burn: [
    ...at(source("burning", 150), [1.02, 27.1, 37.4, 59.2], 0.5, 0.7),
    hit(source("combust", 150), 0.5, 0.6, 0.7),
  ],
  // Water on a burning fire: the burst, then what is left of it.
  steam: [0.1, 1.3, 2.5].map((t) => swell(source("steam", 140), t, 1.1, 0.12)),
  sizzle: [5.6, 7.1, 9.9, 11.2, 12.9].map((t) => swell(source("steam", 150), t, 0.35, 0.25)),
  // Embers raked over: a fire settling.
  settle: at(source("oven", 150), [0.02, 1.02, 2.52, 7.5], 0.5, 0.7),
  // A dying fire's own small ticks.
  ember: snaps(source("dying", 180), [0, 144], [0.02, 0.6], 0.05, 12),
  // Lightning
  arc: at(arc, [0.78, 1.69, 2.27], 0.36, 0.7),
  zap: at(arc, [0.78, 0.85, 1.69, 1.75, 2.27, 2.33, 2.39], 0.05),
  thunder: [hit(thunder, 2.27, 2.2, 0.85), hit(thunder, 2.64, 2, 0.85)],
  // Water
  splash: [
    hit(splash, 1.37, 0.75, 0.8),
    hit(splash, 3.33, 0.4, 0.7),
    hit(splash, 5.3, 0.36, 0.7),
    speed(hit(splash, 1.37, 0.95, 0.75), 1.3),
  ],
  drop: [0.8, 0.95, 1.1, 1.3, 1.55].map((r) => speed(hit(source("drop", 120), 0.13, 0.15), r)),
  drip: at(source("pour", 400), [4.4, 4.8, 5.2, 5.6, 6, 6.4, 6.8, 7.2], 0.06, 0.7),
  // Ice
  ice: at(
    ice,
    [37.56, 39.02, 64.78, 74.4, 77.54, 80.87, 82.37, 83.3, 84.26, 85.33, 86.43, 93.65],
    0.22,
    0.7,
  ),
  shard: snaps(ice, [31, 99], [0.03, 0.4], 0.04, 18),
  lake: [hit(source("lake", 120), 0.14, 1.1, 0.8), hit(source("lake", 120), 0.48, 1, 0.8)],
  // Wind
  gust: [swell(wind, 4, 0.9), swell(wind, 21.2, 1.1, 0.35), swell(wind, 50, 0.8, 0.25)],
  grit: [
    ...at(gravel, [0.45, 2.36, 11.35], 0.09),
    ...at(gravel, [0.61, 2.61, 3.4, 5.75, 7.88, 11.64], 0.07),
  ],
  crunch: at(gravel, [0.61, 3.2, 5.56, 7.33, 11.64], 0.3, 0.7),
  // Void: the same thunder, dragged down, and its tail pulled backwards
  deep: [speed(hit(thunder, 2.64, 1.1, 0.8), 0.5), speed(hit(thunder, 4.4, 1, 0.8), 0.5)],
  pull: [speed(hit(thunder, 2.64, 0.5, 0.9), 0.62).reverse(), hit(splash, 1.37, 0.7).reverse()],
  dust: [
    ...snaps(source("vinyl", 700), [0.6, 6.6], [0.0015, 0.2], 0.018, 8),
    ...snaps(pine, [150, 250], [0.02, 0.2], 0.03, 8).map((x) => speed(x, 0.55)),
  ],
  // Rewind
  button: at(spool, [2.91, 5.52, 16.06], 0.14),
  zip: [7.2, 8.4, 9.6].map((t) => speed(swell(spool, t, 0.7, 0.4), 1.35)),
  back: [...at(pine, [80.35, 179.28, 100.33], 0.1), ...at(ice, [77.54, 83.3], 0.16)].map((clip) =>
    clip.reverse(),
  ),
};

const beds = {
  "fire-bed": [bed(source("campfire", 160), 13.4, 6), bed(source("night", 150), 40.2, 6)],
  "fire-roar": bed(lowpass(source("rumble", 60), 900), 20, 5, 1),
  "fire-embers": bed(source("wick", 180), 12, 4, 1),
  "fire-torch": bed(source("torch", 150), 10, 2.2, 0.5),
  "fire-burn": bed(source("burning", 150), 3.2, 5, 0.8),
  "lightning-bed": bed(coil, 0.1, 4),
  "water-bed": bed(source("pour", 140), 4.35, 2.9),
  "ice-bed": bed(ice, 79.8, 6),
  "wind-bed": bed(wind, 38.4, 7),
  "void-bed": bed(speed(source("thunder", 45).subarray(5 * RATE, 9 * RATE), 0.6), 0.2, 5),
  "rewind-bed": bed(spool, 7.1, 3.6),
};

// A drop or a big crack rings on, so at the same peak it sounds far louder than a snap.
const level = { drop: 0.45, ice: 0.8, shard: 0.85, steam: 0.7, sizzle: 0.75, surge: 0.8 };
const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const clips = {};
const pieces = [];
let end = 0;
const add = (x) => {
  const start = end;
  pieces.push(x);
  end += x.length;
  return start;
};
// One click first: an MP3 decoder may add a few silent milliseconds, and the app measures them here.
add(new Float32Array(RATE * 0.05).fill(0.9, 1000, 1003));
const gap = new Float32Array(RATE * 0.03);
for (const [name, list] of Object.entries(takes)) {
  if (list.length < 2 || list.some((x) => x.length < 300 || !(peak(x) > 0.001)))
    throw new Error("Bad cut: " + name);
  // Keep some of the natural difference between loud and quiet takes, not all of it.
  const loudest = Math.max(...list.map(peak));
  clips[name] = list.map((x) => {
    const scale = (0.85 * (level[name] ?? 1) * (peak(x) / loudest) ** 0.35) / peak(x);
    const start = add(x.map((v) => v * scale));
    add(gap);
    return [start, x.length];
  });
}
for (const [name, list] of Object.entries(beds)) {
  clips[name] = [list].flat().map((x) => {
    const scale = Math.min(0.1 / rms(x), 0.9 / peak(x));
    const cut = x.map((v) => v * scale);
    // Run on past the loop point on both sides, so the encoder sees a continuous sound there.
    add(cut.slice(-1323));
    const start = add(cut);
    add(cut.slice(0, 1323));
    add(gap);
    return [start, cut.length];
  });
}

const all = new Float32Array(end);
let offset = 0;
for (const x of pieces) {
  all.set(x, offset);
  offset += x.length;
}
const mp3 = path.join(out, "bank.mp3");
rmSync(mp3, { force: true });
const encoded = spawnSync(
  "ffmpeg",
  [
    ...["-v", "error", "-f", "f32le", "-ar", String(RATE), "-ac", "1", "-i", "-"],
    ...["-map_metadata", "-1", "-c:a", "libmp3lame", "-b:a", "160k", mp3],
  ],
  { input: Buffer.from(all.buffer) },
);
if (encoded.status) throw new Error(String(encoded.stderr));
const lines = Object.entries(clips).map(
  ([name, list]) => `  ${JSON.stringify(name)}: ${JSON.stringify(list)}`,
);
writeFileSync(
  path.join(out, "clips.ts"),
  `// Written by dev/sounds.mjs. Where each take sits in bank.mp3: [first sample, samples].
// prettier-ignore
export const clips = {
${lines.join(",\n")},
} satisfies Record<string, [number, number][]>;
export type Clip = keyof typeof clips;
`,
);
console.log(
  `${(end / RATE).toFixed(1)} s in bank.mp3:`,
  Object.entries(clips)
    .map(([name, list]) => `${name} ${list.length}`)
    .join(", "),
);
