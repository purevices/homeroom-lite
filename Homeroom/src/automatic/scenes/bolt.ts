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
};

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** A jagged line by midpoint displacement: each pass halves the segments and shakes the new points
 *  sideways, by less each time, so it is rough at every scale like a real channel. */
function jag(x0: number, y0: number, x1: number, y1: number, rough: number, passes: number) {
  let pts = [x0, y0, x1, y1];
  let shake = Math.hypot(x1 - x0, y1 - y0) * rough;
  for (let p = 0; p < passes; p++) {
    const out = [pts[0]!, pts[1]!];
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const ax = pts[i]!;
      const ay = pts[i + 1]!;
      const bx = pts[i + 2]!;
      const by = pts[i + 3]!;
      const len = Math.hypot(bx - ax, by - ay) || 1;
      const off = rand(-shake, shake);
      out.push((ax + bx) / 2 + (-(by - ay) / len) * off, (ay + by) / 2 + ((bx - ax) / len) * off);
      out.push(bx, by);
    }
    pts = out;
    shake *= 0.55;
  }
  return pts;
}

/** Forks off a channel, and forks off those, each shorter and thinner. */
function branch(path: number[], length: number, forky: number, depth: number, out: Fork[]) {
  const n = path.length / 2;
  const along = Math.atan2(path[path.length - 1]! - path[1]!, path[path.length - 2]! - path[0]!);
  for (let i = 2; i < n - 2; i++) {
    if (Math.random() > (depth === 1 ? 0.11 : 0.07) * forky) continue;
    const x = path[i * 2]!;
    const y = path[i * 2 + 1]!;
    const a = along + rand(0.3, 0.95) * (Math.random() < 0.5 ? -1 : 1);
    const reach = length * (1 - i / n) * rand(0.25, 0.6);
    if (reach < 6) continue;
    const fork = jag(x, y, x + Math.cos(a) * reach, y + Math.sin(a) * reach, 0.22, 4);
    out.push({ path: fork, from: i / n, depth });
    if (depth < 2) branch(fork, reach, forky * 0.8, depth + 1, out);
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
  const path = jag(x0, y0, x1, y1, 0.17, length > 80 ? 6 : 4);
  const forks: Fork[] = [];
  if (forky > 0) branch(path, length, forky, 1, forks);
  const spark = life < 0.2;
  const strokes = [0];
  if (!spark) {
    strokes.push(rand(0.06, 0.1));
    if (Math.random() < 0.7) strokes.push(rand(0.15, 0.24));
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
  [1.2, "rgb(248,250,255)", 1],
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
    const shape = leading ? growing(b, reach) : shapeOf(b, strokeOf(b));
    // The afterglow: the channel stays faintly on, violet, after the flash.
    const after = leading ? 0 : 1 - b.age / b.life;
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
