import { blackbody } from "./particles";

// What the powers do to a button or an icon: a grid of small cells over it, each holding heat, fuel,
// how scorched it is, water, ice, powder snow and cold.
//
// Fire. Heat spreads to the neighbouring cells and rises (hot air carries it up), so fire climbs
// faster than it creeps sideways or down. A cell hotter than its own ignition point burns: it uses up
// its fuel and gives off more heat, which is what keeps a flame front moving. Every cell has a
// slightly different ignition point (smooth noise plus a little grain), so the front comes out ragged
// and uneven, the way paper burns. Heat browns the surface before it catches; burnt out it is black
// char going to grey ash, still glowing where it is hot.
//
// Ice works the same way the other way round. Cold spreads to the neighbouring cells and sinks (cold
// air is heavy), so a freeze creeps down faster than up. A cell colder than its own freezing point
// starts to set: while it sets it lays ice down and holds the cold of the freeze, which chills the
// cells round it past their own freezing points, so a ragged freezing front runs across the surface
// on its own, and on to anything touching it, like a fire does, until heat stops it. Water freezes
// first and thickest. Ice cannot burn; heat melts it back to water. Crystals landing pile up as powder
// snow. Along the bottom edge, where ice is setting and water feeds it, icicles grow; they drip as
// they melt.
//
// Water runs downhill: past a thin film it flows down the surface, wandering a little, in runs, and
// off the bottom edge in drips that land on whatever is below. It cannot get hotter than boiling (heat
// past that boils it off as steam), so it puts fire out and stops a front where it is wet. It washes
// char and scorch off as it runs, and the dirt goes with it. It melts ice and snow it lies on unless
// the cold is still at work, in which case it freezes.
//
// Drawn as small images, one cell per pixel, scaled up smoothly over the element: scorch and char,
// water (shaded so it shines), ice and snow (shaded by thickness, with a fine frost texture over them)
// and the glow of what is hot (added light).

/** Px per cell. */
export const CELL = 4;
/** Heat spreading to neighbours, per second (cell units). Must stay under 15 for a 1/60 s step. */
const SPREAD = 2.5;
/** Hot air carrying heat up one cell, per second. */
const RISE = 2.5;
/** Fraction of its heat a cell loses per second (more once its fuel is gone). */
const COOL = 0.9;
/** Fuel used per second while burning hard (so a spot burns for a couple of seconds). */
const BURN = 1.1;
/** Heat given off per unit of fuel burnt. */
const RELEASE = 1;
/** A burning cell holds at about the flame’s temperature while it has fuel, which is what carries
 *  the front on across the surface. */
const FLAME = 1.35;
const HOTTEST = 2;
/** Water will not get hotter than this; heat past it boils the water away. Under every ignition point. */
const BOIL = 0.26;
/** Water boiled off per unit of heat past boiling. */
const LATENT = 0.35;
/** Cold spreading to neighbours, and cold air sinking one cell, per second. */
const CSPREAD = 2.2;
const SINK = 2;
/** Fraction of its cold a cell loses per second once it has stopped setting. */
const THAW = 0.6;
/** A setting cell holds this cold while it freezes, which carries the freeze on. */
const FROST = 0.95;
/** Ice laid down per second while a cell sets (twice as fast where there is water). */
const SET = 1.8;
/** Water over this film runs down. */
const FILM = 0.2;
/** How fast what is over the film runs down, per second. */
const RUN = 7;
/** Water that runs off the bottom edge in one drip. */
const DRIP = 0.6;
/** Seconds for marks left alone to fade. */
const FADE = 300;

/** Smooth value noise, 0..1. */
function noise(x: number, y: number, seed: number) {
  const h = (i: number, j: number) => {
    const s = Math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const u = x - xi;
  const v = y - yi;
  const su = u * u * (3 - 2 * u);
  const sv = v * v * (3 - 2 * v);
  const a = h(xi, yi) + (h(xi + 1, yi) - h(xi, yi)) * su;
  const b = h(xi, yi + 1) + (h(xi + 1, yi + 1) - h(xi, yi + 1)) * su;
  return a + (b - a) * sv;
}

const SHADES = 64;
/** Glow colour by heat: a dull red through orange to yellow-white. */
const GLOW = Array.from({ length: SHADES }, (_, i) => blackbody(850 + (i / (SHADES - 1)) * 1900));

let feather: HTMLCanvasElement | null = null;
/** A tile of fine frost: small six-armed dendrites with side branches and a dusting of specks, white
 *  on clear, laid over ice and snow so they have the feathered grain real frost has. */
function frostTile() {
  if (feather) return feather;
  const size = 160;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  if (!g) return c;
  g.strokeStyle = "rgb(255,255,255)";
  g.lineCap = "round";
  const arm = (x: number, y: number, a: number, len: number, depth: number) => {
    const ex = x + Math.cos(a) * len;
    const ey = y + Math.sin(a) * len;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(ex, ey);
    g.stroke();
    if (depth <= 0) return;
    for (let s = 1; s <= 3; s++) {
      const f = s / 4;
      const bx = x + Math.cos(a) * len * f;
      const by = y + Math.sin(a) * len * f;
      const side = len * (1 - f) * 0.45;
      arm(bx, by, a + Math.PI / 3, side, depth - 1);
      arm(bx, by, a - Math.PI / 3, side, depth - 1);
    }
  };
  for (let n = 0; n < 34; n++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const len = 5 + Math.random() * 12;
    const a0 = Math.random() * Math.PI;
    g.globalAlpha = 0.25 + Math.random() * 0.35;
    g.lineWidth = 0.5 + Math.random() * 0.4;
    // Drawn three times round the tile's edges as needed, so it repeats without seams.
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox < -len || x + ox > size + len || y + oy < -len || y + oy > size + len) continue;
        for (let i = 0; i < 6; i++) arm(x + ox, y + oy, a0 + (i * Math.PI) / 3, len, 1);
      }
    }
  }
  g.fillStyle = "rgb(255,255,255)";
  for (let n = 0; n < 420; n++) {
    g.globalAlpha = Math.random() * 0.7;
    g.fillRect(Math.random() * size, Math.random() * size, 1, 1);
  }
  feather = c;
  return c;
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Fine detail for the ice, per CSS px, in a tile that repeats: two scales of smooth noise (-0.5..0.5)
 *  for its edge and surface, and a sparse sparkle. */
/** Builds the ice textures ahead of the first freeze (they take a moment, once). */
export function warmIce() {
  iceDetail();
  frostTile();
}

const DETAIL = 128;
let detail: { edge: Float32Array; surface: Float32Array; sparkle: Float32Array } | null = null;
function iceDetail() {
  if (detail) return detail;
  const edge = new Float32Array(DETAIL * DETAIL);
  const surface = new Float32Array(DETAIL * DETAIL);
  const sparkle = new Float32Array(DETAIL * DETAIL);
  // Noise that wraps at the tile size, so it repeats without seams.
  const wrap = (x: number, y: number, scale: number, seed: number) => {
    const p = DETAIL / scale;
    const u = x / scale;
    const v = y / scale;
    const a = noise(u, v, seed);
    const b = noise(u - p, v, seed);
    const c = noise(u, v - p, seed);
    const d = noise(u - p, v - p, seed);
    const fx = x / DETAIL;
    const fy = y / DETAIL;
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  };
  for (let y = 0; y < DETAIL; y++) {
    for (let x = 0; x < DETAIL; x++) {
      const k = y * DETAIL + x;
      edge[k] = 0.55 * wrap(x, y, 8, 3) + 0.3 * wrap(x, y, 3, 5) + 0.15 * wrap(x, y, 1.5, 7) - 0.5;
      surface[k] = 0.6 * wrap(x, y, 5, 11) + 0.4 * wrap(x, y, 2, 13) - 0.5;
      sparkle[k] = Math.random() < 0.012 ? Math.random() : 0;
    }
  }
  detail = { edge, surface, sparkle };
  return detail;
}

/** Smooth (Hermite) weight between neighbouring cells, so the interpolated field has no creases. */
const ease = (t: number) => t * t * (3 - 2 * t);

export class Scorch {
  readonly cols: number;
  readonly rows: number;
  readonly width: number;
  readonly height: number;
  private temp: Float32Array;
  private next: Float32Array;
  private fuel: Float32Array;
  private scorch: Float32Array;
  private ignite: Float32Array;
  private grain: Float32Array;
  /** Opacity of the burnt plates and the pale cracks between them, fixed for this grid. */
  private charAlpha: Float32Array;
  private crack: Float32Array;
  /** Where burnt-out char goes to grey ash: soft patches, not dots. */
  private ashTone: Float32Array;
  /** Water on it, 0..1 (more than about 0.2 runs), and the dirt it has washed off and carries. */
  private wet: Float32Array;
  private dirt: Float32Array;
  /** Ice on it, 0..1 (thin frost to solid ice), and powder snow. */
  private ice: Float32Array;
  private snow: Float32Array;
  /** Cold, spreading and sinking like heat rises. */
  private chill: Float32Array;
  private nextChill: Float32Array;
  /** Each cell's own freezing point and how thick its ice sets. */
  private freezeAt: Float32Array;
  private depth: Float32Array;
  /** Char still glowing inside long after the flames are gone, 0..1, and cracks from a blow or from
   *  meeting the opposite temperature, 0..1. */
  private ember: Float32Array;
  private cracks: Float32Array;
  /** Setting: freezing now, laying ice down and holding the cold that carries the freeze on. */
  private setting: Uint8Array;
  private spent: Uint8Array;
  /** Alight: once a cell catches it burns until its fuel is gone (or it is put out). */
  private lit: Uint8Array;
  /** Icicles along the bottom edge: how long each is, px, and how long it can get (0: none there). */
  private icicle: Float32Array;
  private icicleMax: Float32Array;
  /** Water gathering at the bottom edge to drip. */
  private gather: Float32Array;
  private radius: number;
  private sides: Float32Array;
  private gust: undefined | { x: number; y: number; radius: number; ux: number; uy: number };
  private soot: HTMLCanvasElement;
  private light: HTMLCanvasElement;
  private water: HTMLCanvasElement;
  private frost: HTMLCanvasElement | null = null;
  private frostData: ImageData | null = null;
  /** Fine px per CSS px the ice is drawn at, and when it was last drawn (s). */
  private fine = 1;
  private drawnAt = -1e9;
  /** The ice field smoothed, ready for drawing: height, ice, snow, and the height's slope. */
  private iceH: Float32Array | null = null;
  private iceC: Float32Array | null = null;
  private iceS: Float32Array | null = null;
  private iceGX: Float32Array | null = null;
  private iceGY: Float32Array | null = null;
  private pattern: CanvasPattern | null = null;
  /** When the cells were last painted (s), and whether anything changed them since that the flags
   *  (hottest, chilling, damp) would not show: a settled element is painted a few times a second. */
  private paintedAt = -1e9;
  private changed = true;
  private frontRings: { rings: number[][]; next: number; time: number } | undefined;
  /** Whether the glow layer had anything in it last paint. */
  private glowing = false;
  /** The marks, water and ice composed once at the window's resolution and redrawn only when they
   *  change, so a settled element costs one draw a frame instead of a blur per layer. */
  private cache: HTMLCanvasElement | null = null;
  private cacheScale = 0;
  private stale = true;
  /** When the caches were last composed (s): while it changes, at most 15 times a second. */
  private composedAt = -1e9;
  /** The glow, blurred once when composed, and its bloom at a quarter of the size. */
  private lightCache: HTMLCanvasElement | null = null;
  private bloomCache: HTMLCanvasElement | null = null;
  private blooming = false;
  private sootData: ImageData;
  private lightData: ImageData;
  private waterData: ImageData;
  /** Cells burning now, for flames to rise from. */
  front: number[] = [];
  /** Cells setting now, for frost vapour and glints. */
  freezing: number[] = [];
  /** How hard the whole thing is burning (sum of burn rates). */
  burning = 0;
  /** Its hottest cell. */
  hottest = 0;
  /** Mean char and scorch, for darkening the element itself. */
  char = 0;
  marks = 0;
  /** Mean water and ice (snow counted in) on it. */
  damp = 0;
  /** A puddle can carry a strike even when most of a large tile is dry. */
  get conductive() {
    return this.damp >= 0.02 || (this.damp > 0.002 && this.wet.some((v) => v >= 0.08));
  }
  icy = 0;
  /** Mean cracks, and the brightest ember. */
  cracked = 0;
  embers = 0;
  /** Any cold still working (a freeze may still be running). */
  chilling = false;
  /** Water boiled off since the layer last took it, for steam. */
  steam = 0;
  /** Cells that just burnt through, for ash to come off. */
  ash: number[] = [];
  /** Drips off the bottom since the layer last took them: x px from the left, how dirty (0..1), and
   *  whether off an icicle tip (y then the tip, below the bottom edge). */
  drips: ({ x: number; dirt: number; below: number } & (
    { side?: never } | { side: 1 | -1; y: number; ux: number }
  ))[] = [];

  private remainder = 0;
  constructor(width: number, height: number, picture = false, radius = 0) {
    this.radius = radius = Math.min(radius, width / 2, height / 2);
    this.width = width;
    this.height = height;
    this.cols = Math.max(2, Math.ceil(width / CELL));
    this.rows = Math.max(2, Math.ceil(height / CELL));
    const n = this.cols * this.rows;
    this.temp = new Float32Array(n);
    this.next = new Float32Array(n);
    this.fuel = new Float32Array(n);
    this.scorch = new Float32Array(n);
    this.ignite = new Float32Array(n);
    this.grain = new Float32Array(n);
    this.charAlpha = new Float32Array(n);
    this.crack = new Float32Array(n);
    this.ashTone = new Float32Array(n);
    this.wet = new Float32Array(n);
    this.dirt = new Float32Array(n);
    this.ice = new Float32Array(n);
    this.snow = new Float32Array(n);
    this.chill = new Float32Array(n);
    this.nextChill = new Float32Array(n);
    this.freezeAt = new Float32Array(n);
    this.depth = new Float32Array(n);
    this.ember = new Float32Array(n);
    this.cracks = new Float32Array(n);
    this.setting = new Uint8Array(n);
    this.spent = new Uint8Array(n);
    this.lit = new Uint8Array(n);
    this.icicle = new Float32Array(this.cols);
    this.icicleMax = new Float32Array(this.cols);
    this.gather = new Float32Array(this.cols);
    this.sides = new Float32Array(2 * this.rows);
    const seed = Math.random() * 100;
    for (let j = 0; j < this.rows; j++) {
      for (let i = 0; i < this.cols; i++) {
        const k = j * this.cols + i;
        // Coarse patches that catch (or freeze) easier or harder, and a fine grain on top.
        const patch = noise(i / 7, j / 7, seed);
        const fine = noise(i / 2, j / 2, seed + 9);
        this.ignite[k] = 0.3 + 0.4 * patch + 0.15 * fine;
        this.freezeAt[k] = 0.28 + 0.3 * noise(i / 6, j / 6, seed + 51) + 0.12 * fine;
        this.depth[k] = 0.5 + 0.5 * noise(i / 4, j / 4, seed + 63);
        this.fuel[k] = 1;
        this.grain[k] = Math.random();
        const a =
          noise(i / 3.5, j / 3.5, seed + 21) * 0.7 + noise(i / 1.5, j / 1.5, seed + 33) * 0.3;
        this.ashTone[k] = clamp01((a - 0.55) / 0.3) * (picture ? 0.15 : 0.2);
        const plate = noise(i / 4.5, j / 4.5, seed + 71) + 0.08 * (fine - 0.5);
        if (picture) {
          // Ragged bites in from the rounded edge, with gaps between islands of char inside.
          const x = (i + 0.5) * CELL;
          const y = (j + 0.5) * CELL;
          const dx = Math.min(x, width - x);
          const dy = Math.min(y, height - y);
          const edge =
            dx < radius && dy < radius
              ? radius - Math.hypot(radius - dx, radius - dy)
              : Math.min(dx, dy);
          const rim = clamp01(1.5 + 3 * fine - edge / CELL);
          const patch = 0.9 * clamp01((plate - 0.59) * 7);
          this.charAlpha[k] = 0.5 + 0.44 * Math.max(rim, patch);
        } else {
          this.charAlpha[k] = 0.82 + 0.14 * clamp01((plate - 0.25) * 2);
          this.crack[k] = clamp01(1 - Math.abs(plate - 0.5) / 0.07);
        }
      }
    }
    // Icicles hang here and there along the bottom, clear of the rounded corners.
    for (let i = 4; i < this.cols - 4; i++) {
      if (Math.random() < 0.3 && this.icicleMax[i - 1] === 0)
        this.icicleMax[i] = 6 + Math.random() ** 1.5 * 30;
    }
    const canvas = () => {
      const c = document.createElement("canvas");
      c.width = this.cols;
      c.height = this.rows;
      return c;
    };
    this.soot = canvas();
    this.light = canvas();
    this.water = canvas();
    this.sootData = new ImageData(this.cols, this.rows);
    this.lightData = new ImageData(this.cols, this.rows);
    this.waterData = new ImageData(this.cols, this.rows);
  }

  /** Thin the char under a label or icon, feathering out over a cell and a half. */
  keepClear(left: number, top: number, right: number, bottom: number) {
    const i0 = Math.max(0, Math.floor(left / CELL) - 1);
    const i1 = Math.min(this.cols, Math.ceil(right / CELL) + 1);
    const j0 = Math.max(0, Math.floor(top / CELL) - 1);
    const j1 = Math.min(this.rows, Math.ceil(bottom / CELL) + 1);
    for (let j = j0; j < j1; j++) {
      const y = (j + 0.5) * CELL;
      const dy = Math.max(top - y, y - bottom, 0);
      for (let i = i0; i < i1; i++) {
        const x = (i + 0.5) * CELL;
        const dx = Math.max(left - x, x - right, 0);
        const distance = Math.hypot(dx, dy) / (1.5 * CELL);
        const k = j * this.cols + i;
        this.charAlpha[k] = Math.min(this.charAlpha[k]!, 0.47 + 0.49 * distance);
        this.crack[k] = Math.min(this.crack[k]!, distance);
      }
    }
  }

  /** Adds heat in a soft disc at (x, y), px from the element's top left. */
  heat(x: number, y: number, radius: number, amount: number) {
    this.around(x, y, radius, (k, f) => {
      // Heat on thick ice splits it before it melts.
      if (this.ice[k]! > 0.25) this.split(k, amount * f * 1.4);
      const t = Math.min(HOTTEST, this.temp[k]! + amount * f);
      this.temp[k] = t;
      // Warm now, so the next step works the heat through instead of treating it as cold.
      if (t > this.hottest) this.hottest = t;
    });
  }

  /** Burns straight through a soft disc: an instant char mark where a jet or a bolt lands. Water and ice
   *  shield what is under them. Call it with heat(), which wakes the grid. */
  sear(x: number, y: number, radius: number, amount: number) {
    this.around(x, y, radius, (k, f) => {
      if (this.wet[k]! > 0.03 || this.ice[k]! > 0.03) return;
      // A little is left to glow, and nothing gets its fuel back.
      this.fuel[k] = Math.min(this.fuel[k]!, Math.max(0.06, this.fuel[k]! - amount * f));
      this.scorch[k] = Math.max(this.scorch[k]!, Math.min(1, f * 1.6));
    });
  }

  private split(k: number, amount: number) {
    this.cracks[k] = Math.min(1, this.cracks[k]! + amount);
    this.cracked = Math.max(this.cracked, 0.003);
    this.changed = true;
  }

  /** A hard blow at (x, y) cracks the surface round it. */
  fracture(x: number, y: number, radius: number, amount: number) {
    this.around(x, y, radius, (k, f) => this.split(k, amount * f));
  }

  /** Heat at (x, y), px from the top left (0 outside). */
  heatAt(x: number, y: number) {
    const k = this.cellOf(x, y);
    return k < 0 ? 0 : this.temp[k]!;
  }

  wetAt(x: number, y: number) {
    const k = this.cellOf(x, y);
    return k < 0 ? 0 : this.wet[k]!;
  }

  /** Heat at (x, y) if that spot is alight and still has fuel, else 0: only real flames pass fire on. */
  flameAt(x: number, y: number) {
    const k = this.cellOf(x, y);
    return k >= 0 && this.lit[k] && this.fuel[k]! > 0.05 ? this.temp[k]! : 0;
  }

  /** Cold at (x, y) if that spot is setting, else 0: only a running freeze passes on. */
  frostAt(x: number, y: number) {
    const k = this.cellOf(x, y);
    return k >= 0 && this.setting[k] ? this.chill[k]! : 0;
  }

  /** Water landing on (x, y): wets it and cools it. Heat it meets boils it off. Returns the steam. */
  soak(x: number, y: number, radius: number, amount: number) {
    let steam = 0;
    this.around(x, y, radius, (k, f) => {
      const a = amount * f;
      const before = this.temp[k]!;
      const t = before * Math.exp(-3 * a);
      this.temp[k] = t;
      steam += Math.max(0, before - Math.max(t, BOIL)) * 0.6;
      this.wet[k] = Math.min(1, this.wet[k]! + a);
      this.ember[k]! *= Math.exp(-9 * a);
      this.lit[k] = 0;
    });
    this.damp = Math.max(this.damp, 0.011);
    if (steam > 0) this.hottest = Math.max(this.hottest, 0.03);
    return steam;
  }

  /** Flood only the connected film. Bucket arrival times once so a moving
   * freeze front visits each wet cell once, even on the largest controls. */
  flashFreeze(x: number, y: number, strength: number, delay = 0, still = false) {
    const start = this.cellOf(x, y);
    if (start < 0 || this.wet[start]! <= 0.08) return;
    const seen = new Uint8Array(this.wet.length);
    const cells = [start],
      rings: number[][] = [];
    seen[start] = 1;
    const visit = (k: number) => {
      if (!seen[k] && this.wet[k]! > 0.08) {
        seen[k] = 1;
        cells.push(k);
      }
    };
    for (let i = 0; i < cells.length; i++) {
      const k = cells[i]!,
        col = k % this.cols;
      const [cx, cy] = this.cellAt(k);
      const distance = Math.hypot(cx - x, cy - y) + 20 * this.grain[k]! - 10;
      const ring = Math.max(0, Math.floor(distance / (10 * strength)));
      (rings[ring] ??= []).push(k);
      if (col) visit(k - 1);
      if (col + 1 < this.cols) visit(k + 1);
      visit(k - this.cols);
      visit(k + this.cols);
    }
    this.frontRings = { rings, next: 0, time: -delay };
    this.chilling = true;
    if (still) this.advanceFreeze(Infinity);
  }

  private advanceFreeze(dt: number) {
    const f = this.frontRings;
    if (!f) return;
    f.time += dt;
    while (f.next < f.rings.length && f.next < f.time * 60) {
      for (const k of f.rings[f.next++] ?? []) {
        const w = this.wet[k]!;
        if (w <= 0.08) continue;
        this.ice[k] = Math.max(this.ice[k]!, Math.min(this.depth[k]!, w * 1.1));
        this.wet[k] = w * 0.15;
        this.setting[k] = 1;
        this.chill[k]! += 0.4;
        this.changed = true;
      }
    }
    if (f.next === f.rings.length) this.frontRings = undefined;
  }

  freezePendant(x: number, length: number) {
    const i = Math.min(this.cols - 1, Math.max(0, Math.floor(x / CELL)));
    this.icicleMax[i] = Math.max(this.icicleMax[i]!, length);
    this.icicle[i] = Math.min(this.icicleMax[i]!, this.icicle[i]! + length);
    this.changed = true;
  }

  /** The ice power's cold on (x, y): takes the heat out, puts fire out, and freezes what gets cold
   *  enough. Returns the steam where it met heat. */
  freeze(x: number, y: number, radius: number, amount: number) {
    let steam = 0;
    this.around(x, y, radius, (k, f) => {
      const a = amount * f;
      const before = this.temp[k]!;
      this.temp[k] = before * Math.exp(-8 * a);
      steam += (before - this.temp[k]!) * 0.3;
      // Glowing hot and suddenly freezing: it shrinks too fast and cracks.
      const hot = Math.max(before, this.ember[k]!);
      if (hot > 0.3) this.split(k, hot * a * 5);
      this.ember[k]! *= Math.exp(-8 * a);
      this.chill[k] = Math.min(1.5, this.chill[k]! + a);
      // Direct hits nucleate ice as soon as the local freezing point is reached.
      // Cold spreading to neighbours still uses the slower natural growth in tick().
      if (
        this.temp[k]! < 0.12 &&
        this.chill[k]! > this.freezeAt[k]! &&
        this.ice[k]! < this.depth[k]! * 0.7
      )
        this.setting[k] = 1;
      if (a > 0.004) this.lit[k] = 0;
    });
    this.chilling = true;
    return steam;
  }

  /** Crystals landing on (x, y): powder snow, cold with it. */
  dust(x: number, y: number, radius: number, amount: number) {
    this.around(x, y, radius, (k, f) => {
      if (this.temp[k]! > 0.3) return;
      const a = amount * f;
      this.snow[k] = Math.min(1, this.snow[k]! + a);
      this.chill[k] = Math.min(1.5, this.chill[k]! + a * 0.8);
      this.lit[k] = 0;
    });
    this.chilling = true;
  }

  /** Wind across (x, y): blows flames out (cools what burns and puts it out), dries water and blows
   *  loose snow off. */
  blow(x: number, y: number, radius: number, amount: number, ux = 0, uy = 0) {
    if (ux || uy) this.gust = { x, y, radius, ux, uy };
    this.changed = true;
    this.around(x, y, radius, (k, f) => {
      const a = amount * f;
      this.temp[k]! *= Math.exp(-2.5 * a);
      if (this.lit[k] && Math.random() < a * 3) this.lit[k] = 0;
      this.wet[k] = Math.max(0, this.wet[k]! - a * 0.25);
      this.snow[k] = Math.max(0, this.snow[k]! - a * 0.4);
    });
  }

  /** Nearest substantial piece of the sheet, including when the core
   * has already hollowed out its centre. Only sampled on a stripping pulse. */
  nearestIce(x: number, y: number, reach: number) {
    let best = -1,
      d = reach * reach;
    for (let k = 0; k < this.ice.length; k++) {
      if (this.ice[k]! + this.snow[k]! < 0.06) continue;
      const dx = ((k % this.cols) + 0.5) * CELL - x,
        dy = (Math.floor(k / this.cols) + 0.5) * CELL - y;
      const distance = dx * dx + dy * dy;
      if (distance < d) {
        d = distance;
        best = k;
      }
    }
    return best < 0 ? null : this.cellAt(best);
  }

  iceDepth(x: number, y: number, r: number) {
    let depth = 0;
    this.around(x, y, r, (k) => {
      depth = Math.max(depth, this.ice[k]! / this.depth[k]!);
    });
    return depth;
  }

  /** Breaks the ice and snow round (x, y) off, and any icicles under it. Returns how much came off. */
  shatter(x: number, y: number, radius: number) {
    this.changed = true;
    let off = 0;
    this.around(x, y, radius, (k, f) => {
      const taken = Math.min(1, f * 1.6);
      off += (this.ice[k]! + this.snow[k]!) * taken;
      this.ice[k]! *= 1 - taken;
      this.snow[k]! *= 1 - taken;
      this.setting[k] = 0;
    });
    for (let i = 0; i < this.cols; i++) {
      if (Math.abs((i + 0.5) * CELL - x) < radius && this.height - y < radius * 2) {
        off += this.icicle[i]! * 0.15;
        this.icicle[i] = 0;
      }
    }
    return off;
  }

  /** Winds (x, y) back toward new: fuel back, marks, water, ice, snow and heat gone. */
  rewind(x: number, y: number, radius: number, amount: number) {
    this.changed = true;
    let done = 0;
    this.around(x, y, radius, (k, f) => {
      const a = amount * f;
      done += 1 - this.fuel[k]! + this.scorch[k]! + this.ice[k]! + this.snow[k]! + this.wet[k]!;
      this.fuel[k] = Math.min(1, this.fuel[k]! + a);
      this.scorch[k] = Math.max(0, this.scorch[k]! - a);
      this.ice[k] = Math.max(0, this.ice[k]! - a);
      this.snow[k] = Math.max(0, this.snow[k]! - a);
      this.wet[k] = Math.max(0, this.wet[k]! - a);
      this.dirt[k] = Math.max(0, this.dirt[k]! - a);
      this.ember[k] = Math.max(0, this.ember[k]! - a);
      this.cracks[k] = Math.max(0, this.cracks[k]! - a);
      this.chill[k] = Math.max(0, this.chill[k]! - a);
      this.temp[k]! *= Math.exp(-4 * a);
      this.lit[k] = 0;
      this.setting[k] = 0;
      if (this.fuel[k]! > 0.3) this.spent[k] = 0;
    });
    for (let i = 0; i < this.cols; i++) {
      if (Math.abs((i + 0.5) * CELL - x) < radius && this.height - y < radius)
        this.icicle[i] = Math.max(0, this.icicle[i]! - amount * 60);
    }
    return done;
  }

  private cellOf(x: number, y: number) {
    const i = Math.floor(x / CELL);
    const j = Math.floor(y / CELL);
    if (i < 0 || j < 0 || i >= this.cols || j >= this.rows) return -1;
    return j * this.cols + i;
  }

  private around(x: number, y: number, radius: number, each: (k: number, falloff: number) => void) {
    const r = radius / CELL;
    const ci = x / CELL;
    const cj = y / CELL;
    const i0 = Math.max(0, Math.floor(ci - r));
    const i1 = Math.min(this.cols - 1, Math.ceil(ci + r));
    const j0 = Math.max(0, Math.floor(cj - r));
    const j1 = Math.min(this.rows - 1, Math.ceil(cj + r));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(i + 0.5 - ci, j + 0.5 - cj) / Math.max(r, 0.5);
        if (d < 1) each(j * this.cols + i, 1 - d * d);
      }
    }
  }

  /** Nothing hot, no cold at work and no water running: only marks and ice wearing off slowly. */
  get cold() {
    return !this.frontRings && this.hottest < 0.02 && !this.chilling && this.damp < 0.01;
  }

  /** Nothing left to show. */
  get clean() {
    let icicles = 0;
    for (const l of this.icicle) icicles += l;
    return (
      this.cold &&
      this.marks < 0.002 &&
      this.char < 0.002 &&
      this.damp < 0.002 &&
      this.icy < 0.002 &&
      this.cracked < 0.002 &&
      icicles < 0.5
    );
  }

  step(dt: number) {
    if (this.cold) {
      this.fade(dt);
      this.gust = undefined;
      return;
    }
    // Small steps keep the heat flow stable.
    this.remainder += dt;
    if (this.remainder < 1 / 60) return;
    while (this.remainder >= 1 / 60) {
      this.tick(1 / 60);
      this.remainder -= 1 / 60;
    }
    this.gust = undefined;
  }

  private fade(dt: number) {
    const { fuel, scorch, wet, ice, snow } = this;
    const n = fuel.length;
    let char = 0;
    let marks = 0;
    let damp = 0;
    let icy = 0;
    let cracked = 0;
    let embers = 0;
    for (let k = 0; k < n; k++) {
      embers = Math.max(embers, this.smoulder(k, dt, wet[k]! > 0.03));
      cracked += this.cracks[k] = Math.max(0, this.cracks[k]! - dt / FADE);
      // Ice and snow melt slowly to water, water dries, marks wear off.
      const melt = Math.min(ice[k]!, dt * 0.012);
      ice[k]! -= melt;
      const thaw = Math.min(snow[k]!, dt * 0.02);
      snow[k]! -= thaw;
      wet[k] = Math.max(0, Math.min(1, wet[k]! + (melt + thaw) * 0.9) - dt * 0.03);
      if (wet[k]! < 0.01) this.dirt[k] = 0;
      fuel[k] = Math.min(1, fuel[k]! + dt / FADE);
      scorch[k] = Math.max(0, scorch[k]! - dt / FADE);
      if (fuel[k]! > 0.3) this.spent[k] = 0;
      this.temp[k] = 0;
      this.chill[k] = 0;
      this.lit[k] = 0;
      this.setting[k] = 0;
      char += 1 - fuel[k]!;
      marks += scorch[k]!;
      damp += wet[k]!;
      icy += ice[k]! + snow[k]! * 0.6;
    }
    this.icicles(dt, false);
    this.char = char / n;
    this.marks = marks / n;
    this.damp = damp / n;
    this.icy = icy / n;
    this.cracked = cracked / n;
    this.embers = embers;
    this.front = [];
    this.freezing = [];
    this.burning = 0;
    this.hottest = 0;
  }

  /** Char keeps glowing for half a minute or so, dying down, unless something puts it out. */
  private smoulder(k: number, dt: number, out: boolean) {
    const e = this.ember[k]!;
    if (e <= 0) return 0;
    const left = e * Math.exp(-dt * (out ? 8 : 0.06 + 0.75 * this.ignite[k]! ** 2));
    return (this.ember[k] = left < 0.02 ? 0 : left);
  }

  private tick(dt: number) {
    this.advanceFreeze(dt);
    const { cols, rows, temp, next, fuel, scorch, ignite, wet, ice, snow, chill, nextChill } = this;
    const n = cols * rows;
    // Heat flow: spread to the four neighbours, and rise one cell with the hot air. Cold the same, but
    // sinking. The edges lose both to the air outside.
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        const t = temp[k]!;
        const l = i > 0 ? temp[k - 1]! : 0;
        const r = i < cols - 1 ? temp[k + 1]! : 0;
        const u = j > 0 ? temp[k - cols]! : 0;
        const d = j < rows - 1 ? temp[k + cols]! : 0;
        next[k] = t + SPREAD * dt * (l + r + u + d - 4 * t) + RISE * dt * (d - t);
        const c = chill[k]!;
        const cl = i > 0 ? chill[k - 1]! : 0;
        const cr = i < cols - 1 ? chill[k + 1]! : 0;
        const cu = j > 0 ? chill[k - cols]! : 0;
        const cd = j < rows - 1 ? chill[k + cols]! : 0;
        nextChill[k] = c + CSPREAD * dt * (cl + cr + cu + cd - 4 * c) + SINK * dt * (cu - c);
      }
    }
    this.flow(dt);
    let burning = 0;
    let hottest = 0;
    let char = 0;
    let marks = 0;
    let damp = 0;
    let icy = 0;
    let chilling = false;
    let cracked = 0;
    let embers = 0;
    this.front = [];
    this.freezing = [];
    for (let k = 0; k < n; k++) {
      let t = Math.max(0, next[k]!);
      let ch = Math.max(0, nextChill[k]!);
      let f = fuel[k]!;
      let w = wet[k]!;
      let c = ice[k]!;
      let sn = snow[k]!;
      // Heat and cold use each other up.
      if (t > 0 && ch > 0) {
        const m = Math.min(t, ch) * Math.min(1, 6 * dt);
        t -= m;
        ch -= m;
      }
      // Heat melts snow, then ice, taking the heat to do it.
      if (sn > 0 && t > 0.04) {
        const m = Math.min(sn, dt * 4 * t);
        sn -= m;
        w = Math.min(1, w + m * 0.6);
        t = Math.max(0, t - m * 1.5);
      }
      if (c > 0 && !this.setting[k]) {
        // Water lying on ice melts it too, unless the cold is still at work.
        const warm = Math.max(0, t - 0.02) * 3 + (ch < 0.1 && w > 0.1 ? 0.3 * w : 0);
        const melt = Math.min(c, dt * warm);
        c -= melt;
        w = Math.min(1, w + melt * 0.9);
        if (c > 0.05) t = Math.min(t, 0.05 + (1 - c) * 0.2);
      }
      // Water dries, and boils off fast where it is heated past boiling: the heat goes into that.
      if (w > 0) {
        // Only what the heat drives off shows as steam; plain drying does not.
        let boil = dt * 0.4 * Math.max(0, t - 0.08);
        if (t > BOIL) {
          boil += (t - BOIL) * LATENT;
          t = BOIL;
        }
        boil = Math.min(w, boil);
        this.steam += boil;
        // A thin film dries in seconds; standing water takes a while.
        w -= Math.min(w, boil + dt * (w < 0.08 ? 0.1 : 0.02));
        // It washes the char and scorch off as it goes, and carries the dirt.
        if (w > 0.06 && t < 0.3) {
          const wash = Math.min(1 - f, dt * 0.5 * w);
          f += wash;
          scorch[k] = Math.max(0, scorch[k]! - dt * 0.7 * w);
          this.dirt[k] = Math.min(1, this.dirt[k]! + wash * 1.2);
          if (f > 0.3) this.spent[k] = 0;
        }
        if (w < 0.01) this.dirt[k] = 0;
      }
      // Freezing: past its own freezing point a cell starts to set (water first, and sooner), and while
      // it sets it lays ice down and holds the cold that carries the freeze on to its neighbours.
      const goal = this.depth[k]! * (w > 0.05 ? 1 : 0.8);
      if (this.setting[k]) {
        if (t > 0.2) this.setting[k] = 0;
        else {
          const grow = Math.min(Math.max(0, goal - c), dt * SET * (w > 0.05 ? 2 : 1));
          c += grow;
          w = Math.max(0, w - grow * 0.8);
          ch = Math.max(ch, FROST);
          if (c >= goal - 0.01) this.setting[k] = 0;
          else this.freezing.push(k);
        }
      } else if (
        c < goal * 0.9 &&
        t < 0.12 &&
        ch > this.freezeAt[k]! * (w > 0.05 ? 0.6 : 1) &&
        Math.random() < dt * 6
      ) {
        this.setting[k] = 1;
      }
      if (!this.setting[k]) ch -= ch * THAW * dt;
      if (ch > 0.02 || this.setting[k]) chilling = true;
      const damped = w > 0.03 || c > 0.03 || sn > 0.05 || ch > 0.08;
      if (damped) this.lit[k] = 0;
      // Hot enough, a cell catches by chance, so the front tears along unevenly; once alight it burns
      // until its fuel is gone, giving off the heat that keeps the front going.
      else if (!this.lit[k] && f > 0.05 && t > ignite[k]! && Math.random() < dt * 5)
        this.lit[k] = 1;
      if (this.lit[k] && f <= 0) this.lit[k] = 0;
      if (this.lit[k]) {
        const rate = BURN * Math.min(1, 0.35 + (t - ignite[k]!) * 2.5);
        const used = Math.min(f, rate * dt);
        f -= used;
        t = Math.max(t + RELEASE * used, FLAME);
        burning += rate;
        if (rate > 0.5) this.front.push(k);
      }
      t -= t * (f > 0.05 ? COOL : COOL * 1.8) * dt;
      t = Math.min(HOTTEST, t);
      // Heat browns the surface before it catches.
      if (t > 0.15) scorch[k] = Math.max(scorch[k]!, Math.min(1, (t - 0.15) * 1.6));
      if (f < 0.08 && !this.spent[k]) {
        this.spent[k] = 1;
        this.ash.push(k);
      }
      if (t > 0.35 && f < 0.8) {
        const glow = Math.min(1, (t - 0.2) * 0.95) * Math.min(1, (0.8 - f) * 2);
        if (glow > this.ember[k]!) this.ember[k] = glow;
      }
      embers = Math.max(embers, this.smoulder(k, dt, damped));
      cracked += this.cracks[k]!;
      fuel[k] = f;
      temp[k] = t;
      wet[k] = w;
      ice[k] = c;
      snow[k] = sn;
      chill[k] = ch;
      if (t > hottest) hottest = t;
      char += 1 - f;
      marks += scorch[k]!;
      damp += w;
      icy += c + sn * 0.6;
    }
    this.icicles(dt, chilling);
    this.burning = burning;
    this.cracked = cracked / n;
    this.embers = embers;
    this.hottest = hottest;
    this.chilling = chilling;
    this.char = char / n;
    this.marks = marks / n;
    this.damp = damp / n;
    this.icy = icy / n;
  }

  /** Water over a thin film runs down a cell, now and then a cell to the side, so it goes in wandering
   *  runs; off the bottom edge it gathers into drips. Done from the bottom up so water moves one cell
   *  a step. Frozen cells hold it. */
  private flow(dt: number) {
    if (this.damp < 0.002) return;
    const { cols, rows, wet, dirt, ice, grain, gather } = this;
    for (let j = rows - 1; j >= 0; j--) {
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        const w = wet[k]!;
        if (w <= FILM || ice[k]! > 0.3) continue;
        const gust = this.gust;
        const x = (i + 0.5) * CELL,
          y = (j + 0.5) * CELL;
        const falloff = gust
          ? clamp01(1 - ((x - gust.x) ** 2 + (y - gust.y) ** 2) / gust.radius ** 2)
          : 0;
        const ux = (gust?.ux ?? 0) * falloff;
        const down = 1 + (Math.max(0, gust?.uy ?? 0) * falloff) / 900;
        let out = (w - FILM) * Math.min(1, RUN * dt * (0.5 + grain[k]!) * down);
        let carried = dirt[k]! * (out / w);
        wet[k] = w - out;
        dirt[k]! -= carried;
        // Always write to the next row. Otherwise a rightward gust would move
        // the same water again each time the loop advances one column.
        if (ux) {
          const share = Math.min(0.6, Math.abs(ux) / 600);
          const side = ux < 0 ? -1 : 1;
          const col = i + side;
          if (col < 0 || col >= cols) {
            const row = Math.max(this.radius, Math.min(this.height - this.radius, y));
            const slot = Math.min(rows - 1, Math.floor(row / CELL)) * 2 + (side > 0 ? 1 : 0);
            this.sides[slot]! += out * share;
            if (this.sides[slot]! >= DRIP) {
              this.sides[slot]! -= DRIP;
              this.drips.push({
                side,
                x: side < 0 ? 0 : this.width,
                y: row,
                ux,
                below: 0,
                dirt: Math.min(1, carried / out),
              });
            }
            out *= 1 - share;
            carried *= 1 - share;
          } else if (j < rows - 1 && ice[k + cols + side]! <= 0.3) {
            const q = k + cols + side;
            const sent = Math.min(1 - wet[q]!, out * share);
            const soil = carried * (sent / out);
            wet[q]! += sent;
            dirt[q]! += soil;
            out -= sent;
            carried -= soil;
          }
        }
        if (j === rows - 1) {
          // Route the curved part of the lip to the nearest straight column.
          const first = Math.ceil(this.radius / CELL - 0.5);
          const last = Math.floor((this.width - this.radius) / CELL - 0.5);
          const col = Math.max(first, Math.min(last, i));
          gather[col]! += out;
          if (gather[col]! > DRIP) {
            gather[col]! -= DRIP;
            const x = first > last ? this.width / 2 : (col + 0.5) * CELL;
            this.drips.push({ x, dirt: Math.min(1, carried / out), below: 0 });
          }
          continue;
        }
        // Mostly straight down, sometimes off to one side.
        const r = ux ? 0.5 : Math.random();
        const di = r < 0.12 && i > 0 ? -1 : r > 0.88 && i < cols - 1 ? 1 : 0;
        const q = k + cols + di;
        if (ice[q]! > 0.3) {
          wet[k]! += out;
          dirt[k]! += carried;
          continue;
        }
        wet[q] = Math.min(1, wet[q]! + out);
        dirt[q] = Math.min(1, dirt[q]! + carried);
      }
    }
  }

  /** Icicles grow where the bottom edge is iced and the cold is at work (fastest fed by water), and
   *  melt back in the warm, dripping from the tip. */
  private icicles(dt: number, cold: boolean) {
    const { cols, rows, icicle, icicleMax } = this;
    for (let i = 0; i < cols; i++) {
      const most = icicleMax[i]!;
      if (most === 0) continue;
      const k = (rows - 1) * cols + i;
      const l = icicle[i]!;
      if (cold && this.ice[k]! > 0.4 && (this.chill[k]! > 0.15 || this.setting[k])) {
        icicle[i] = Math.min(most, l + dt * (3 + 14 * this.wet[k]! + 6 * this.ice[k]!));
      } else if (l > 0) {
        const t = this.temp[k]!;
        const melt = dt * (0.25 + 30 * t);
        icicle[i] = Math.max(0, l - melt);
        if (Math.random() < melt * 0.6) this.drips.push({ x: (i + 0.5) * CELL, dirt: 0, below: l });
      }
    }
  }

  /** Water on it is being boiled off. */
  get steaming() {
    return this.damp > 0.01 && this.hottest > 0.06;
  }

  /** Writes the cells out for the graphics card, if they changed enough to send again (since: s since
   *  the last time). a: burnt, scorched, heat, wet. b: ice, snow, flame, cracks. */
  send(a: Uint8Array, b: Uint8Array, since: number) {
    if (!this.changed && since < (this.cold ? (this.embers > 0 ? 0.1 : 0.5) : 1 / 30)) return false;
    if (since < 1 / 60) return false;
    this.changed = false;
    const { fuel, scorch, temp, ember, wet, ice, snow, lit, cracks } = this;
    for (let k = 0, o = 0; k < fuel.length; k++, o += 4) {
      a[o] = 255 * (1 - fuel[k]!);
      a[o + 1] = 255 * Math.min(1, scorch[k]!);
      a[o + 2] = 255 * Math.min(1, Math.max((temp[k]! - 0.25) * 0.9, ember[k]!));
      a[o + 3] = 255 * Math.min(1, wet[k]!);
      b[o] = 255 * Math.min(1, ice[k]!);
      b[o + 1] = 255 * Math.min(1, snow[k]!);
      b[o + 2] = lit[k] ? 255 * Math.min(1, 0.45 + fuel[k]! * 1.2) : 0;
      b[o + 3] = 255 * cracks[k]!;
    }
    return true;
  }

  /** Every icicle: px from the left, how long, and how it bends. */
  eachIcicle(each: (x: number, length: number, bend: number) => void) {
    for (let i = 0; i < this.cols; i++) {
      const l = this.icicle[i]!;
      if (l >= 1) each((i + 0.5) * CELL, l, (this.grain[i]! - 0.5) * l * 0.1);
    }
  }

  /** Centre of cell k, px from the top left. */
  cellAt(k: number): [number, number] {
    const i = k % this.cols;
    const j = (k - i) / this.cols;
    return [(i + 0.5) * CELL, (j + 0.5) * CELL];
  }

  /** Heat of cell k. */
  tempOf(k: number) {
    return this.temp[k]!;
  }

  /** A random cell with ice or snow on it, if one turns up in a few tries. */
  icyCell() {
    for (let tries = 0; tries < 8; tries++) {
      const k = Math.floor(Math.random() * this.ice.length);
      if (this.ice[k]! + this.snow[k]! > 0.3) return k;
    }
    return -1;
  }

  /** Repaints the small images from the cells. `time` makes embers flicker. */
  /** The ice wants drawing again (it is drawn at full resolution, so the layer rations it). */
  iceDue(time: number) {
    return this.icy > 0.0005 && time - this.drawnAt >= (this.chilling ? 0.05 : 0.25);
  }

  /** When the ice was last drawn (s), so the layer can serve the longest waiting first. */
  get iceAt() {
    return this.drawnAt;
  }

  paint(time: number, iceAllowed = true) {
    if (time >= this.paintedAt && time - this.paintedAt < 1 / 15) return;
    const iceNow = iceAllowed && this.iceDue(time);
    if (!this.changed && this.cold && !iceNow && time - this.paintedAt < 0.25) return;
    this.changed = false;
    this.paintedAt = time;
    this.stale = true;
    let glow = false;
    const { cols, rows, temp, fuel, scorch, grain, ashTone, wet, ice, snow, dirt } = this;
    const sd = this.sootData.data;
    const ld = this.lightData.data;
    const wd = this.waterData.data;
    const n = cols * rows;
    const frozen = this.icy > 0.0005;
    const watery = this.damp > 0.0005;
    // Height of the ice and snow, and of the water, for shading: a slope facing the light (from the top
    // left) is brighter, one facing away darker, and the steepest catch a highlight.
    const shade = (f: (k: number) => number, k: number, i: number) => {
      const l = i > 0 ? f(k - 1) : f(k);
      const r = i < cols - 1 ? f(k + 1) : f(k);
      const u = k >= cols ? f(k - cols) : f(k);
      const d = k + cols < n ? f(k + cols) : f(k);
      return { lit: 0.55 * (r - l) + 0.83 * (d - u), steep: Math.abs(r - l) + Math.abs(d - u) };
    };
    const waterHeight = (k: number) => wet[k]!;
    for (let k = 0; k < n; k++) {
      const i = k % cols;
      const c = 1 - fuel[k]!;
      const s = scorch[k]!;
      const g = 0.9 + 0.2 * grain[k]!;
      // Brown scorch darkens into black plates, then the cracks open and ash settles on top.
      const blackness = Math.min(1, c * 1.3) ** 0.7;
      const ashy = c > 0.9 ? ashTone[k]! * Math.min(1, (c - 0.9) * 10) : 0;
      const split = this.crack[k]! * clamp01((c - 0.55) * 4) * (1 - ashy);
      const body = 1 - ashy - split;
      const o = k * 4;
      sd[o] = ((96 - 92 * blackness) * body + 44 * split + 64 * ashy) * g;
      sd[o + 1] = ((58 - 55 * blackness) * body + 42 * split + 62 * ashy) * g;
      sd[o + 2] = ((26 - 24 * blackness) * body + 40 * split + 60 * ashy) * g;
      sd[o + 3] = Math.min(0.96, 0.55 * s * (1 - c) + this.charAlpha[k]! * c ** 0.8) * 255;
      // Water: a dark film that shines where its surface faces the light, browner the dirtier it is.
      const w = wet[k]!;
      if (watery && w > 0.004) {
        const { lit, steep } = shade(waterHeight, k, i);
        const muddy = Math.min(1, dirt[k]! / Math.max(w, 0.05));
        const glint = clamp01((lit - 0.1) * 3) * 0.45 + clamp01(steep - 0.6) * 0.1;
        wd[o] = 12 + 32 * muddy + 210 * glint;
        wd[o + 1] = 22 + 14 * muddy + 214 * glint;
        wd[o + 2] = 34 - 6 * muddy + 216 * glint;
        wd[o + 3] = Math.min(0.6, Math.min(0.4, w * 0.8) + glint * 0.35) * 255;
      } else wd[o + 3] = 0;
      // Glow: what is hot shines, coloured by heat; char still glowing flickers like embers. A freeze
      // that is setting gives a faint cold light along its front.
      const t = temp[k]!;
      const hot = clamp01((t - 0.28) / 1.3);
      if (hot <= 0) {
        if (this.setting[k]) {
          ld[o] = 170;
          ld[o + 1] = 222;
          ld[o + 2] = 255;
          ld[o + 3] = 70;
          glow = true;
        } else ld[o + 3] = 0;
        continue;
      }
      glow = true;
      const ember = fuel[k]! < 0.1 ? 0.65 + 0.35 * Math.sin(time * 7 + grain[k]! * 40) : 1;
      const [r, gg, b] = GLOW[Math.min(SHADES - 1, Math.floor(hot * SHADES))]!;
      ld[o] = r;
      ld[o + 1] = gg;
      ld[o + 2] = b;
      ld[o + 3] = Math.min(1, hot ** 1.6 * 1.5 * ember) * 255;
    }
    if (this.char > 0.002 || this.marks > 0.002)
      this.soot.getContext("2d")?.putImageData(this.sootData, 0, 0);
    // An empty glow layer only needs clearing once.
    if (glow || this.glowing) this.light.getContext("2d")?.putImageData(this.lightData, 0, 0);
    this.glowing = glow;
    if (watery) this.water.getContext("2d")?.putImageData(this.waterData, 0, 0);
    // The ice is drawn at full resolution, which costs more, so only as often as it visibly changes.
    if (frozen && iceNow) {
      this.drawnAt = time;
      this.renderIce();
    }
  }

  /**
   * Draws the ice and snow at full resolution rather than one cell per pixel: the cell field is
   * smoothed, read between cells with smooth weights, and cut at a sharp edge that fine noise
   * roughens, so its edges come out crisp and feathered instead of in steps. Shading follows the
   * smoothed slope; the edge itself catches a bright rim, as frost does, and snow is matte and grainy.
   */
  private renderIce() {
    const { cols, rows, ice, snow } = this;
    const n = cols * rows;
    if (!this.iceH) {
      this.iceH = new Float32Array(n);
      this.iceC = new Float32Array(n);
      this.iceS = new Float32Array(n);
      this.iceGX = new Float32Array(n);
      this.iceGY = new Float32Array(n);
    }
    const H = this.iceH;
    const C = this.iceC!;
    const S = this.iceS!;
    const GX = this.iceGX!;
    const GY = this.iceGY!;
    // Smooth the cells (1-2-1 each way) so the drawn field has no corners.
    const at = (f: Float32Array, i: number, j: number) =>
      f[Math.min(rows - 1, Math.max(0, j)) * cols + Math.min(cols - 1, Math.max(0, i))]!;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        let c = 0;
        let sn = 0;
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const wgt = (di ? 1 : 2) * (dj ? 1 : 2);
            c += at(ice, i + di, j + dj) * wgt;
            sn += at(snow, i + di, j + dj) * wgt;
          }
        }
        const k = j * cols + i;
        C[k] = c / 16;
        S[k] = sn / 16;
        H[k] = C[k]! + S[k]! * 1.4;
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        GX[k] = (at(H, i + 1, j) - at(H, i - 1, j)) / 2;
        GY[k] = (at(H, i, j + 1) - at(H, i, j - 1)) / 2;
      }
    }
    const fine = this.chilling
      ? 1
      : Math.min(2, Math.max(1, Math.round((window.devicePixelRatio || 1) * 2) / 2));
    const fw = Math.round(cols * CELL * fine);
    const fh = Math.round(rows * CELL * fine);
    if (!this.frost || this.fine !== fine || this.frost.width !== fw) {
      this.fine = fine;
      this.frost = document.createElement("canvas");
      this.frost.width = fw;
      this.frost.height = fh;
      this.frostData = new ImageData(fw, fh);
      this.pattern = null;
    }
    const data = this.frostData!.data;
    data.fill(0);
    const { edge, surface, sparkle } = iceDetail();
    const per = CELL * fine;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        // Nothing frozen near this cell: its pixels stay clear.
        let near = 0;
        for (let dj = -1; dj <= 1; dj++)
          for (let di = -1; di <= 1; di++) near = Math.max(near, at(H, i + di, j + dj));
        if (near < 0.03) continue;
        const y0 = Math.round(j * per);
        const y1 = Math.min(fh, Math.round((j + 1) * per));
        const x0 = Math.round(i * per);
        const x1 = Math.min(fw, Math.round((i + 1) * per));
        for (let py = y0; py < y1; py++) {
          const v = (py + 0.5) / per - 0.5;
          const j0 = Math.floor(v);
          const wy = ease(v - j0);
          const ja = Math.max(0, j0) * cols;
          const jb = Math.min(rows - 1, j0 + 1) * cols;
          const dy = (((py / fine) | 0) % DETAIL) * DETAIL;
          for (let px = x0; px < x1; px++) {
            const u = (px + 0.5) / per - 0.5;
            const i0 = Math.floor(u);
            const wx = ease(u - i0);
            const ia = Math.max(0, i0);
            const ib = Math.min(cols - 1, i0 + 1);
            // Bilinear weights for the four cells round this pixel, shared by every field.
            const a0 = ja + ia;
            const a1 = ja + ib;
            const b0 = jb + ia;
            const b1 = jb + ib;
            const w00 = (1 - wx) * (1 - wy);
            const w01 = wx * (1 - wy);
            const w10 = (1 - wx) * wy;
            const w11 = wx * wy;
            const h = H[a0]! * w00 + H[a1]! * w01 + H[b0]! * w10 + H[b1]! * w11;
            if (h < 0.02) continue;
            const d = dy + (((px / fine) | 0) % DETAIL);
            const e = edge[d]!;
            // The edge: sharp, pushed in and out by the noise so it feathers.
            const cut = h + e * 0.16;
            const cover = clamp01((cut - 0.07) / 0.035);
            // Past the edge, a thin feathered fringe of frost where the fine noise lets it through.
            const fringe =
              clamp01((cut + 0.02) / 0.06) * clamp01((surface[d]! + 0.04) * 7) * (1 - cover);
            if (cover <= 0 && fringe <= 0) continue;
            const rim = clamp01(1 - Math.abs(cut - 0.1) / 0.035) * 0.55;
            const c = C[a0]! * w00 + C[a1]! * w01 + C[b0]! * w10 + C[b1]! * w11;
            const sn = S[a0]! * w00 + S[a1]! * w01 + S[b0]! * w10 + S[b1]! * w11;
            const gx = GX[a0]! * w00 + GX[a1]! * w01 + GX[b0]! * w10 + GX[b1]! * w11;
            const gy = GY[a0]! * w00 + GY[a1]! * w01 + GY[b0]! * w10 + GY[b1]! * w11;
            const fine1 = surface[d]!;
            const lit = 0.55 * gx + 0.83 * gy + fine1 * 0.05;
            const light = clamp01(0.55 + lit * 3);
            const spec = clamp01((light - 0.8) * 5) + sparkle[d]! * light;
            // Ice: frost white when thin, clearer and bluer as it thickens.
            const clear = clamp01((c - 0.35) / 0.55);
            const tone = 0.72 + 0.38 * light + fine1 * 0.12;
            let r = (226 - 74 * clear) * tone;
            let g = (238 - 40 * clear) * tone;
            let b = (252 - 14 * clear) * (0.78 + 0.28 * light + fine1 * 0.1);
            let a = 0.24 + 0.58 * Math.min(1, c * 1.4) - 0.12 * clear;
            // Snow over it: matte, grainy, blue in its shadows.
            const sa = Math.min(0.96, sn * 1.25);
            if (sa > 0) {
              const grainy = 1 + fine1 * 0.16;
              r = r * (1 - sa) + (184 + 64 * light) * grainy * sa;
              g = g * (1 - sa) + (199 + 52 * light) * grainy * sa;
              b = b * (1 - sa) + (228 + 27 * light) * grainy * sa;
              a = sa + a * (1 - sa);
            }
            const shine = spec * 0.7 + rim;
            const o = (py * fw + px) * 4;
            data[o] = Math.min(255, r + 255 * shine);
            data[o + 1] = Math.min(255, g + 255 * shine);
            data[o + 2] = Math.min(255, b + 255 * shine);
            data[o + 3] = Math.min(1, (a + spec * 0.3 + rim * 0.4) * cover + fringe * 0.4) * 255;
          }
        }
      }
    }
    const g = this.frost.getContext("2d");
    if (!g) return;
    g.putImageData(this.frostData!, 0, 0);
    // The fine frost texture over it, only where there is ice or snow.
    if (!this.pattern) {
      this.pattern = g.createPattern(frostTile(), "repeat");
      this.pattern?.setTransform(
        new DOMMatrix()
          .scaleSelf(fine, fine)
          .translateSelf(Math.random() * 160, Math.random() * 160),
      );
    }
    if (this.pattern) {
      g.globalCompositeOperation = "source-atop";
      g.globalAlpha = 0.45;
      g.fillStyle = this.pattern;
      g.fillRect(0, 0, fw, fh);
      g.globalCompositeOperation = "source-over";
      g.globalAlpha = 1;
    }
  }

  /** Draws the marks, the water, the ice and snow, then the glow, over the element's box (already
   *  clipped to its shape). */
  draw(g: CanvasRenderingContext2D, x: number, y: number, scale = 1, time = 0) {
    const w = this.cols * CELL;
    const h = this.rows * CELL;
    const marked = this.char > 0.002 || this.marks > 0.002;
    const wet = this.damp > 0.0005;
    const iced = this.icy > 0.0005 && this.frost !== null;
    const lit = this.glowing && (this.hottest > 0.02 || this.freezing.length > 0);
    // Composed when it changed, at most 15 times a second while it keeps changing (the flames over it
    // move every frame, so the stain and glow under them need not).
    if (
      this.cacheScale !== scale ||
      (this.stale && (this.cold || time - this.composedAt >= 1 / 15 || time < this.composedAt))
    )
      this.compose(scale, time, marked, wet, iced, lit);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    g.filter = "none";
    if ((marked || wet || iced) && this.cache) g.drawImage(this.cache, x, y, w, h);
    if (lit && this.lightCache) {
      g.globalCompositeOperation = "lighter";
      g.drawImage(this.lightCache, x, y, w, h);
      g.globalCompositeOperation = "source-over";
    }
  }

  /** Composes the marks (a soft blur hides the cells, leaving ragged but smooth edges), the water and
   *  the ice into the cache, at the window's pixels so it looks the same as drawing them each frame. */
  private compose(
    scale: number,
    time: number,
    marked: boolean,
    wet: boolean,
    iced: boolean,
    lit: boolean,
  ) {
    const w = this.cols * CELL;
    const h = this.rows * CELL;
    this.cacheScale = scale;
    this.composedAt = time;
    this.stale = false;
    const c = this.canvasFor("cache", w, h, scale);
    if (c) this.layers(c, 0, 0, marked, wet, iced);
    if (lit) {
      const l = this.canvasFor("lightCache", w, h, scale);
      if (l) {
        l.filter = `blur(${CELL * 0.5}px)`;
        l.drawImage(this.light, 0, 0, w, h);
        l.filter = "none";
      }
    }
    // The bloom: the glow again, larger and much softer, made small (it is all blur anyway).
    this.blooming = this.hottest >= 0.3;
    if (this.blooming) {
      const b = this.canvasFor("bloomCache", w * 1.2 + 32, h * 1.3 + 32, 0.25);
      if (b) {
        b.filter = "blur(3.5px)";
        b.drawImage(this.light, 16, 16, w * 1.2, h * 1.3);
        b.filter = "none";
      }
    }
  }

  /** A cache canvas of this size at this scale, cleared and ready to draw on in CSS px. */
  private canvasFor(
    name: "cache" | "lightCache" | "bloomCache",
    w: number,
    h: number,
    scale: number,
  ) {
    const cw = Math.max(1, Math.ceil(w * scale));
    const ch = Math.max(1, Math.ceil(h * scale));
    let canvas = this[name];
    if (!canvas || canvas.width !== cw || canvas.height !== ch) {
      canvas = document.createElement("canvas");
      canvas.width = cw;
      canvas.height = ch;
      this[name] = canvas;
    }
    const c = canvas.getContext("2d");
    if (!c) return null;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, cw, ch);
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = "high";
    return c;
  }

  private layers(
    g: CanvasRenderingContext2D,
    x: number,
    y: number,
    marked: boolean,
    wet: boolean,
    iced: boolean,
  ) {
    const w = this.cols * CELL;
    const h = this.rows * CELL;
    if (marked) {
      g.filter = `blur(${CELL * 0.4}px)`;
      g.drawImage(this.soot, x, y, w, h);
    }
    if (wet) {
      g.filter = `blur(${CELL * 0.6}px)`;
      g.drawImage(this.water, x, y, w, h);
    }
    g.filter = "none";
    if (iced) g.drawImage(this.frost!, x, y, w, h);
  }

  /** Icicles hanging off the bottom edge (unclipped, below the element). */
  drawIcicles(g: CanvasRenderingContext2D, x: number, y: number) {
    const bottom = y + this.height;
    g.globalCompositeOperation = "source-over";
    for (let i = 0; i < this.cols; i++) {
      const l = this.icicle[i]!;
      if (l < 1) continue;
      const cx = x + (i + 0.5) * CELL;
      const half = Math.min(4.5, 1.4 + l * 0.12);
      const bend = (this.grain[i]! - 0.5) * l * 0.12;
      g.globalAlpha = 0.78;
      g.fillStyle = "rgb(196,224,248)";
      g.beginPath();
      g.moveTo(cx - half, bottom - 1);
      g.quadraticCurveTo(cx - half * 0.35, bottom + l * 0.55, cx + bend, bottom + l);
      g.quadraticCurveTo(cx + half * 0.35, bottom + l * 0.55, cx + half, bottom - 1);
      g.closePath();
      g.fill();
      // Light down its left side, and a bright tip.
      g.globalAlpha = 0.85;
      g.strokeStyle = "rgb(248,252,255)";
      g.lineWidth = 0.8;
      g.beginPath();
      g.moveTo(cx - half * 0.45, bottom);
      g.quadraticCurveTo(cx - half * 0.2, bottom + l * 0.5, cx + bend * 0.8, bottom + l * 0.88);
      g.stroke();
      g.fillStyle = "rgb(255,255,255)";
      g.fillRect(cx + bend - 0.6, bottom + l - 1.2, 1.2, 1.2);
    }
    g.globalAlpha = 1;
  }

  /** The glow again, larger and soft, unclipped: the light the burning throws around it. */
  bloom(g: CanvasRenderingContext2D, x: number, y: number) {
    if (this.hottest < 0.3 || !this.blooming || !this.bloomCache) return;
    const w = this.cols * CELL;
    const h = this.rows * CELL;
    g.globalCompositeOperation = "lighter";
    g.globalAlpha = 0.5;
    g.drawImage(this.bloomCache, x - w * 0.1 - 16, y - h * 0.2 - 16, w * 1.2 + 32, h * 1.3 + 32);
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
  }
}
