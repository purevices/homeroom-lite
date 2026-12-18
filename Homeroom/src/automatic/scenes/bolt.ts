// Lightning for the powers' layer, lit the way a real stroke is. A faint stepped leader feels its way
// out from the cursor first, forking as it goes; when it reaches the target the channel flashes
// white-hot (the return stroke), then flashes again once or twice down the same, slightly shifted,
// channel as it fades. The forks go out before the main channel, and the channel leaves a violet
// afterglow behind it for a moment, the way it stays on your eyes.

export type Fork = {
  path: number[];
  /** How far along its parent it starts (0..1), so the leader reaches it in turn. */
  from: number;
  depth: number;
  /** How bright it is against the main channel. */
  light: number;
};

export type Bolt = {
  /** The main channel, x and y pairs. */
  path: number[];
  forks: Fork[];
  age: number;
  life: number;
  /** Line width of the core, px. */
  width: number;
  /** How long the leader takes to reach the end, s (0 for a spark that is just there). */
  lead: number;
  /** When the return strokes come, s after the leader lands. */
  strokes: number[];
  seed: number;
  /** It starts at the cursor and follows it while it lights. */
  tied?: boolean;
  retract?: boolean;
};

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** A number from a bell curve: mostly within 1 of 0. */
const gauss = () =>
  Math.sqrt(-2 * Math.log(Math.random() + 1e-9)) * Math.cos(Math.PI * 2 * Math.random());

/** The way a stepped leader goes: steps of uneven length, each turned a little from the last, with a
 *  slow drift that keeps coming back to the way it set out. Not a line shaken sideways, which is what
 *  makes drawn lightning look drawn. `bend` is how far off it starts. */
function walk(n: number, step: number, bend: number) {
  let w = 0;
  let x = 0;
  let y = 0;
  const p = [0, 0];
  for (let i = 0; i < n; i++) {
    w = 0.9 * w + 0.38 * 0.436 * gauss();
    const a = bend * Math.exp(-i / 10) + w + 0.26 * gauss();
    const l = step * Math.exp(0.45 * gauss());
    x += Math.cos(a) * l;
    y += Math.sin(a) * l;
    p.push(x, y);
  }
  return p;
}

/** Turns and stretches a path that starts at 0, 0 so it runs from one point to the other. */
function lay(p: number[], x0: number, y0: number, x1: number, y1: number) {
  const ex = p[p.length - 2]!;
  const ey = p[p.length - 1]!;
  const d = ex * ex + ey * ey || 1;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const re = (dx * ex + dy * ey) / d;
  const im = (dy * ex - dx * ey) / d;
  const out: number[] = [];
  for (let i = 0; i < p.length; i += 2)
    out.push(x0 + p[i]! * re - p[i + 1]! * im, y0 + p[i]! * im + p[i + 1]! * re);
  return out;
}

/** Forks off a channel, and forks off those: most of them faint, each shorter than what is left. */
function branch(
  path: number[],
  step: number,
  forky: number,
  depth: number,
  light: number,
  out: Fork[],
) {
  const n = path.length / 2;
  let i = n * 0.06;
  for (;;) {
    i += 1 - (Math.log(1 - Math.random()) * 0.11 * n * (depth === 1 ? 1 : 1.5)) / forky;
    const k = Math.floor(i);
    if (k > n * 0.92) return;
    const left = n - k;
    const m = Math.max(
      3,
      Math.floor(Math.min(left * 0.9, (0.12 - 0.35 * Math.log(1 - Math.random())) * left)),
    );
    const on = Math.min(n - 1, k + 4);
    const x = path[k * 2]!;
    const y = path[k * 2 + 1]!;
    const a = Math.atan2(path[on * 2 + 1]! - y, path[on * 2]! - x);
    const side = (Math.random() < 0.5 ? -1 : 1) * (0.28 + 0.25 * Math.abs(gauss()));
    const p = walk(m, depth === 1 ? step : step * 0.72, side);
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const fork: number[] = [];
    for (let j = 0; j < p.length; j += 2)
      fork.push(x + p[j]! * cos - p[j + 1]! * sin, y + p[j]! * sin + p[j + 1]! * cos);
    const bright = depth === 1 ? 0.1 + 0.4 * Math.random() * Math.random() : light * 0.35;
    out.push({ path: fork, from: k / n, depth, light: bright });
    if (depth < 2 && m > 14) branch(fork, step, forky, 2, bright, out);
  }
}

/** A stroke from (x0, y0) to (x1, y1). `forky` is how much it branches (0 none); short-lived ones are
 *  sparks with no leader. */
export function strike(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width = 1.6,
  forky = 1,
  life = 0.55,
): Bolt {
  const length = Math.hypot(x1 - x0, y1 - y0);
  const step = Math.min(7, Math.max(1.8, length / 18));
  const path = lay(walk(Math.max(4, Math.round((length / step) * 0.9)), step, 0), x0, y0, x1, y1);
  const forks: Fork[] = [];
  if (forky > 0) branch(path, step, forky, 1, 1, forks);
  const spark = life < 0.2;
  const strokes = [0];
  if (!spark) {
    strokes.push(rand(0.05, 0.08));
    if (Math.random() < 0.7) strokes.push(rand(0.12, 0.17));
  }
  return {
    path,
    forks,
    age: 0,
    life,
    width,
    lead: spark ? 0 : Math.min(0.09, 0.03 + length / 6000),
    strokes,
    seed: Math.random() * 1000,
  };
}

/** How bright the bolt is now, 0..1: dim while the leader feels its way, then a flash for each
 *  return stroke, each fading fast. */
export function brightness(b: Bolt) {
  if (b.retract) return 0.45 * Math.min(1, (1 - b.age / b.life) * 5);
  if (b.age < b.lead) return 0.3;
  const t = b.age - b.lead;
  let v = 0;
  for (const s of b.strokes) if (t >= s) v = Math.max(v, Math.exp(-(t - s) * 20));
  return v * Math.min(1, (1 - b.age / b.life) * 3);
}

/** Which return stroke it is on, so each re-flash takes a slightly different line. */
function strokeOf(b: Bolt) {
  const t = b.age - b.lead;
  let k = 0;
  for (let i = 0; i < b.strokes.length; i++) if (t >= b.strokes[i]!) k = i;
  return k;
}

/** Adds the points of a channel to a path, up to `upto` of its length; re-flashes (`shift` > 0)
 *  wander a pixel or so off the first channel. */
function trace(p: Path2D, pts: number[], upto: number, shift: number, seed: number) {
  const n = pts.length / 2;
  const last = Math.max(1, Math.min(n - 1, Math.floor(upto * (n - 1))));
  for (let i = 0; i <= last; i++) {
    let off = 0;
    if (shift) {
      const h = Math.sin(i * 12.9898 + seed) * 43758.5453;
      off = shift * (h - Math.floor(h) - 0.5) * 2;
    }
    const x = pts[i * 2]! + off;
    const y = pts[i * 2 + 1]! - off;
    if (i === 0) p.moveTo(x, y);
    else p.lineTo(x, y);
  }
}

/** The channel and its forks (by depth) as paths, for one return stroke. */
type Shape = { main: Path2D; forks: [Path2D, Path2D] };
const shapes = new WeakMap<Bolt, (Shape | undefined)[]>();

/** Built once per return stroke and kept: the bolt does not change shape while it lights. */
function shapeOf(b: Bolt, k: number): Shape {
  let list = shapes.get(b);
  if (!list) {
    list = [];
    shapes.set(b, list);
  }
  const have = list[k];
  if (have) return have;
  const shift = k * 1.2;
  const seed = b.seed + k * 17;
  const main = new Path2D();
  trace(main, b.path, 1, shift, seed);
  const forks: [Path2D, Path2D] = [new Path2D(), new Path2D()];
  for (const f of b.forks)
    trace(forks[f.depth === 1 ? 0 : 1], f.path, 1, shift, seed + f.from * 100);
  const shape = { main, forks };
  list[k] = shape;
  return shape;
}

/** While the leader feels its way the shape grows every frame, so it is traced fresh (a few frames). */
function growing(b: Bolt, reach: number): Shape {
  const main = new Path2D();
  trace(main, b.path, reach, 0, b.seed);
  const forks: [Path2D, Path2D] = [new Path2D(), new Path2D()];
  for (const f of b.forks) {
    if (f.from > reach) continue;
    const grown = Math.min(1, (reach - f.from) / Math.max(0.05, 1 - f.from));
    trace(forks[f.depth === 1 ? 0 : 1], f.path, grown, 0, b.seed + f.from * 100);
  }
  return { main, forks };
}

/** Line width, colour and alpha of each pass, widest first: a wide faint halo, a glow, a white core.
 *  Layered strokes added on stand in for a blur, which Chromium would run once per stroke. */
const PASSES: [number, string, number][] = [
  [16, "rgb(90,110,255)", 0.06],
  [9, "rgb(110,135,255)", 0.11],
  [4.5, "rgb(165,188,255)", 0.38],
  [1.5, "rgb(248,250,255)", 1],
];

/** Draws all the bolts as added light, one pass at a time across them all (so the canvas state changes
 *  a handful of times a frame, not per bolt): the violet afterglow, the halo, the glow and the core,
 *  then the tip of each leader. No filters. */
export function drawBolts(g: CanvasRenderingContext2D, bolts: Bolt[]) {
  if (!bolts.length) return;
  g.globalCompositeOperation = "lighter";
  g.filter = "none";
  g.lineCap = "round";
  g.lineJoin = "round";
  // What each bolt draws this frame.
  const lit: { b: Bolt; v: number; shape: Shape; forks: boolean }[] = [];
  g.strokeStyle = "rgb(150,110,255)";
  for (const b of bolts) {
    const leading = b.age < b.lead;
    const reach = b.lead > 0 ? Math.min(1, b.age / b.lead) : 1;
    const shape = b.retract
      ? growing(b, 1 - b.age / b.life)
      : leading
        ? growing(b, reach)
        : shapeOf(b, strokeOf(b));
    // The afterglow: the channel stays faintly on, violet, after the flash.
    const after = leading || b.retract ? 0 : 1 - b.age / b.life;
    if (after > 0 && b.width > 1.2) {
      g.lineWidth = b.width * 2.4;
      g.globalAlpha = 0.22 * after;
      g.stroke(shapeOf(b, 0).main);
    }
    const v = brightness(b);
    if (v >= 0.02) lit.push({ b, v, shape, forks: b.age < b.lead + (b.life - b.lead) * 0.45 });
  }
  for (const [mul, colour, a] of PASSES) {
    g.strokeStyle = colour;
    for (const { b, v, shape, forks } of lit) {
      // Small sparks skip the widest halo.
      if (mul > 10 && b.width <= 1.2) continue;
      const w = b.width * mul;
      g.lineWidth = w;
      g.globalAlpha = Math.min(1, a * v);
      g.stroke(shape.main);
      if (!forks) continue;
      g.lineWidth = w * 0.55;
      g.globalAlpha = Math.min(1, a * v * 0.75);
      g.stroke(shape.forks[0]);
      g.lineWidth = w * 0.3;
      g.globalAlpha = Math.min(1, a * v * 0.5);
      g.stroke(shape.forks[1]);
    }
  }
  // The tip of each leader, bright as it feels its way.
  g.fillStyle = "rgb(235,240,255)";
  g.globalAlpha = 0.9;
  for (const b of bolts) {
    if (b.age >= b.lead) continue;
    const n = b.path.length / 2;
    const i = Math.max(0, Math.min(n - 1, Math.floor((b.age / b.lead) * (n - 1))));
    g.beginPath();
    g.arc(b.path[i * 2]!, b.path[i * 2 + 1]!, b.width * 1.4, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
  g.globalCompositeOperation = "source-over";
}
