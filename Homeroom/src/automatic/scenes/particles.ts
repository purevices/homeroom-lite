import type { ThemeId } from "../themes";
import { DEFAULT_EFFECTS, type Effects } from "./effects";
import { tryLayer } from "./renderer";
import { LAYERS } from "./shaders";
import { igniteUI, windThreshold, type Touch } from "./powers";

// The window-wide layer each theme leaves on the app: drops on the glass, a low fire along the
// bottom, the aurora along the top, a petal now and then. Fire and aurora draw their light with a
// shader strip (renderer.ts LayerRenderer); everything else is particles. A scene event (see triggers.ts) raises `boost` from 0 to 1
// for a while and the same simulation gets busier. Everything is drawn in CSS pixels.

export type RGB = [number, number, number];
const TAU = Math.PI * 2;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
/** Keeps what `keep` says to, in place (no new array: a power touches the scene every frame). */
function compact<T>(list: T[], keep: (x: T) => boolean) {
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    const x = list[i]!;
    if (keep(x)) list[n++] = x;
  }
  list.length = n;
}
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Standard normal, Box-Muller. */
const gaussian = () => {
  let u = 0;
  while (u === 0) u = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * Math.random());
};
const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const rgba = ([r, g, b]: RGB, a: number) => `rgba(${r},${g},${b},${a})`;

export function sprite(size: number, paint: (g: CanvasRenderingContext2D, s: number) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d");
  if (g) paint(g, size);
  return canvas;
}

/** A soft round light, used for embers, fireflies, flakes and meteor heads. */
export function glow(color: RGB, size = 64, core = 0.12) {
  return sprite(size, (g, s) => {
    const r = s / 2;
    const fill = g.createRadialGradient(r, r, 0, r, r, r);
    fill.addColorStop(0, rgba(color, 1));
    fill.addColorStop(core, rgba(color, 0.85));
    fill.addColorStop(0.38, rgba(color, 0.22));
    fill.addColorStop(1, rgba(color, 0));
    g.fillStyle = fill;
    g.fillRect(0, 0, s, s);
  });
}

type Moving = { x: number; y: number; vx?: unknown; vy?: unknown };

/** 0 outside a touch’s reach, rising to 1 at its centre. */
function reachOf(t: Touch, x: number, y: number) {
  const d = Math.hypot(x - t.x, y - t.y);
  return d >= t.reach ? 0 : 1 - d / t.reach;
}

/** Wind from a touch: out from its centre and along the way it blows. */
function blow(p: Moving, t: Touch, k: number, dt: number) {
  const d = Math.hypot(p.x - t.x, p.y - t.y) || 1;
  const f = k * t.strength * dt;
  const ax = ((p.x - t.x) / d) * 900 * f + t.vx * 1.4 * f;
  const ay = ((p.y - t.y) / d) * 900 * f + t.vy * 1.4 * f;
  if (typeof p.vx === "number" && typeof p.vy === "number") {
    p.vx += ax;
    p.vy += ay;
  } else {
    p.x += ax * 0.3;
    p.y += ay * 0.3;
  }
}

/** A pull into a point, swirling round it on the way in. Returns false once it is swallowed. */
function pull(p: Moving, t: Touch, k: number, dt: number) {
  const dx = t.x - p.x;
  const dy = t.y - p.y;
  const d = Math.hypot(dx, dy) || 1;
  if (d < 12 && Math.random() < dt * 25) return false;
  const f = k * t.strength * dt;
  const ax = (dx / d) * 1500 * f - (dy / d) * 900 * f;
  const ay = (dy / d) * 1500 * f + (dx / d) * 900 * f;
  if (typeof p.vx === "number" && typeof p.vy === "number") {
    p.vx += ax;
    p.vy += ay;
    p.vx *= 1 - Math.min(1, 2 * k * dt);
    p.vy *= 1 - Math.min(1, 2 * k * dt);
  } else {
    p.x += ax * 0.25;
    p.y += ay * 0.25;
  }
  return true;
}

/** Cold: what moves slows almost to a stop, as if the air froze round it. */
function still(p: Moving, k: number, dt: number) {
  if (typeof p.vx === "number" && typeof p.vy === "number") {
    const keep = Math.exp(-7 * k * dt);
    p.vx *= keep;
    p.vy *= keep;
  }
}

/** The defaults are a touch busier than the first cut, which read as nothing at all. */
const AMOUNT_BASE = 1.6;
/** Full wind (100) drifts everything this many px per second sideways. */
const WIND_PX = 140;

type Pointer = { x: number; y: number; vx: number; vy: number; seen: number };

export abstract class Sim<P = unknown> {
  /** The theme's effects settings (effects.ts). Ambient sets it before every frame. */
  tune: Effects = DEFAULT_EFFECTS;
  protected items: P[] = [];
  protected born: P[] = [];
  protected clock = 0;
  /** Wall time shared by all cursor checks in this step. */
  protected stepTime = 0;
  /** Frame rate when no event is playing. Constant layers run slower to stay cheap. */
  idleFps = 60;
  /** A constant layer keeps drawing even with nothing spawned (a shimmer, a few fireflies). */
  protected constant = false;
  /**
   * The cursor in CSS px, its speed in px/s, and when it last moved (performance.now()). Ambient
   * keeps it current. Particles only answer a cursor that is moving.
   */
  pointer: Pointer = { x: -1e5, y: -1e5, vx: 0, vy: 0, seen: -1e9 };
  /** Boxes of the buttons and icons on screen, in CSS px; Ambient refreshes them if this asks. */
  surfaces: DOMRect[] = [];
  readonly wantsSurfaces: boolean = false;
  /** The most particles alive at once. */
  protected cap = 1500;
  /** The view size of the last step. */
  protected w = 0;
  protected h = 0;

  constructor(protected accent: RGB) {}

  /** New particles per second at this boost. */
  protected abstract rate(boost: number): number;
  protected abstract spawn(w: number, h: number, boost: number): P;
  /** Moves one particle; false removes it. */
  protected abstract update(p: P, dt: number, w: number, h: number, boost: number): boolean;
  protected abstract paint(g: CanvasRenderingContext2D, p: P, boost: number): void;

  /** Size setting as a factor (1 = as designed). */
  protected get sizeK() {
    return this.tune.size / 100;
  }
  /** Amount setting as a factor on the spawn rate. */
  protected get amountK() {
    return (this.tune.amount / 100) * AMOUNT_BASE;
  }
  /** rand(a, b) with the spread about the middle scaled by the randomness setting (50 = as designed). */
  protected vary(a: number, b: number) {
    const mid = (a + b) / 2;
    const v = mid + (rand(a, b) - mid) * (this.tune.randomness / 50);
    return a >= 0 ? Math.max(a * 0.3, v) : v;
  }

  /**
   * The moving cursor near (x, y): the direction away from it and a strength from 0 (at reach)
   * to 1 (right under it), or null.
   */
  protected near(x: number, y: number, reach: number) {
    const c = this.pointer;
    if (this.stepTime - c.seen > 350) return null;
    const dx = x - c.x;
    const dy = y - c.y;
    const d = Math.hypot(dx, dy);
    if (d >= reach) return null;
    const k = (1 - d / reach) ** 2;
    return d > 0.01 ? { nx: dx / d, ny: dy / d, k } : { nx: 0, ny: -1, k };
  }

  /**
   * The cursor's effect on one particle; false removes it. By default anything with x, y, vx and
   * vy is shoved aside and dragged along a little, like air behind a moving hand.
   */
  protected stir(p: P, dt: number): boolean {
    const q = p as { x?: unknown; y?: unknown; vx?: unknown; vy?: unknown };
    if (typeof q.x !== "number" || typeof q.y !== "number") return true;
    if (typeof q.vx !== "number" || typeof q.vy !== "number") return true;
    const f = this.near(q.x, q.y, 90);
    if (!f) return true;
    const m = q as { vx: number; vy: number };
    m.vx += (f.nx * 700 + this.pointer.vx * 1.5) * f.k * dt;
    m.vy += (f.ny * 700 + this.pointer.vy * 1.5) * f.k * dt;
    return true;
  }

  /**
   * A power at the cursor (powers.ts). By default fire burns away what it reaches, wind blows it
   * aside, cold stills it and the void pulls it in; water does nothing. Returns the steam given off.
   */
  touch(t: Touch, dt: number): number {
    if (t.kind === "water") return 0;
    compact(this.items, (p) => {
      const q = p as { x?: unknown; y?: unknown };
      if (typeof q.x !== "number" || typeof q.y !== "number") return true;
      const k = reachOf(t, q.x, q.y);
      if (k <= 0) return true;
      if (t.kind === "fire") return Math.random() > dt * 8 * t.strength * k;
      if (t.kind === "void") return pull(q as Moving, t, k, dt);
      if (t.kind === "ice") {
        still(q as Moving, k * t.strength, dt);
        return true;
      }
      blow(q as Moving, t, k, dt);
      return true;
    });
    return 0;
  }

  /** A surface whose top edge lies between y0 and y1 at x (something falling onto it), if any. */
  protected topEdge(x: number, y0: number, y1: number) {
    for (const s of this.surfaces) {
      if (x > s.left + 2 && x < s.right - 2 && y0 < s.top && y1 >= s.top) return s;
    }
    return null;
  }

  protected onSurface(x: number, y: number) {
    return this.surfaces.some((s) => x >= s.left && x <= s.right && y >= s.top && y <= s.bottom);
  }

  step(dt: number, boost: number, w: number, h: number) {
    this.stepTime = performance.now();
    this.w = w;
    this.h = h;
    // Speed runs the simulation's own clock faster or slower; the spawn rate stays per real second.
    const motion = (dt * this.tune.speed) / 100;
    this.clock += motion;
    const room = this.items.length < this.cap;
    const count = room ? Math.floor(this.rate(boost) * this.amountK * dt + Math.random()) : 0;
    for (let i = 0; i < count; i++) this.items.push(this.spawn(w, h, boost));
    const drift = (this.tune.wind / 100) * WIND_PX * motion;
    compact(this.items, (p) => {
      const keep = this.update(p, motion, w, h, boost) && this.stir(p, motion);
      const moving = p as { x?: unknown };
      if (drift && typeof moving.x === "number" && this.windCarries(p)) moving.x += drift;
      return keep;
    });
    for (const child of this.born) this.items.push(child);
    this.born.length = 0;
  }

  draw(g: CanvasRenderingContext2D, _w: number, _h: number, boost: number) {
    for (const p of this.items) this.paint(g, p, boost);
  }

  busy() {
    return this.constant || this.items.length > 0;
  }

  /** Whether the wind setting simply carries this particle along. Layers that do their own wind
   *  (or hold things that lie still on a surface) say no. */
  protected windCarries(_p: P) {
    return true;
  }

  /** The settings as a shader layer takes them (renderer.ts LayerInput.tune). */
  protected layerTune() {
    const t = this.tune;
    return [t.amount / 100, this.sizeK, t.wind / 100, t.randomness / 50] as const;
  }

  /** How strongly a shader layer feels the cursor: 0 when it is still, easing off after it stops. */
  protected layerPointer(top: number) {
    const c = this.pointer;
    const felt =
      clamp(1 - (this.stepTime - c.seen) / 700) * clamp(0.4 + Math.hypot(c.vx, c.vy) / 800);
    return [c.x, c.y - top, felt] as const;
  }

  protected get accent01() {
    return this.accent.map((v) => v / 255) as [number, number, number];
  }

  /** Frees anything the layer holds outside the page (a WebGL context). */
  protected layer: ReturnType<typeof tryLayer> = null;
  ready() {
    try {
      return this.layer?.ready() ?? true;
    } catch (error) {
      console.error(error);
      this.layer?.dispose();
      this.layer = null;
      return true;
    }
  }
  dispose() {
    this.layer?.dispose();
  }

  /** Seconds until the next ambient spawn, drawn from the Poisson gap. */
  idleDelay() {
    const rate = this.rate(0) * this.amountK;
    return rate > 0 ? -Math.log(1 - Math.random()) / rate : Infinity;
  }

  spawnOne(w: number, h: number) {
    this.items.push(this.spawn(w, h, 0));
  }
}

// ---------------------------------------------------------------------------------------------
// Rain: the window is a windshield in the rain. Drops keep hitting the glass, each with a small
// splash and a spatter of droplets around it. Drops that touch flow together into one (volume is
// kept), and once a drop is heavy enough to beat surface tension it runs down the glass, faster the
// bigger it is, slowing and speeding as it catches and frees itself, sweeping up the drops in its
// path and leaving a wet tail and a line of tiny beads; it stops again when it has shed enough water.
// Small drops slowly dry. The cursor moves through like a finger on the glass: water is pushed
// ahead of it and dragged along, gathers into bigger drops and runs, rather than popping. Water on
// a button or an icon clings longer and its wet path shows more and dries slower. After the
// rain-on-glass model in codrops/RainEffect (MIT, Lucas Bebber), drawn here without refraction.

type WetPoint = {
  x: number;
  y: number;
  age: number;
  /** Over a button or icon: shows more, dries slower. */
  wet: boolean;
  /** A gust spreads a thinner film than a slow run down the glass. */
  film: number;
};

/** The wet path a drop leaves, oldest point first. */
type Tail = { points: WetPoint[]; width: number; dead: boolean };

const DRY = 2.8;
const DRY_ON_UI = 7;
/** Seconds an impact's splash shows. */
const SPLASH = 0.22;

type Drop = {
  x: number;
  y: number;
  r: number;
  age: number;
  /** A resting drop dries when this runs out; a running one never does. */
  life: number;
  running: boolean;
  /** Seconds a heavy resting drop still holds before it lets go. */
  hold: number;
  /** Velocity, px/s; also how the drop is drawn stretched. */
  vx: number;
  vy: number;
  /** Velocity from the Wind power, independent of downhill motion. */
  wx: number;
  wy: number;
  /** Distance run since the last bead was left. */
  travel: number;
  seed: number;
  /** 0 at impact; the splash shows until SPLASH. */
  impact: number;
  trail: Tail | null;
  gone: boolean;
};

/** 1 when just wet, 0 when dry. */
const wetness = (q: WetPoint) => clamp(1 - q.age / (q.wet ? DRY_ON_UI : DRY)) ** 0.7;

class RainSim extends Sim<Drop> {
  override readonly wantsSurfaces = true;
  protected override constant = true;
  protected override cap = 900;
  /** Sideways push on running drops, as a share of their fall (the wind in Storm). */
  protected slant = 0;
  private tails: Tail[] = [];
  protected drop = sprite(128, (g, s) => {
    const c = s / 2;
    const r = c * 0.94;
    const body = g.createRadialGradient(c, c + r * 0.1, 0, c, c, r);
    body.addColorStop(0, "rgba(255,255,255,0.13)");
    body.addColorStop(0.68, "rgba(255,255,255,0.08)");
    body.addColorStop(0.86, "rgba(0,0,0,0.18)");
    body.addColorStop(0.97, "rgba(0,0,0,0.45)");
    body.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = body;
    g.beginPath();
    g.arc(c, c, r, 0, TAU);
    g.fill();
    g.save();
    g.clip();
    // The drop is a lens: light from above focuses into its lower half, carrying a little city colour.
    const lit = g.createRadialGradient(c, c + r * 0.55, 0, c, c + r * 0.55, r * 0.8);
    lit.addColorStop(0, "rgba(255,255,255,0.6)");
    lit.addColorStop(0.45, rgba(this.accent, 0.22));
    lit.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = lit;
    g.fillRect(0, 0, s, s);
    g.restore();
    g.strokeStyle = "rgba(255,255,255,0.45)";
    g.lineWidth = r * 0.05;
    g.beginPath();
    g.arc(c, c, r * 0.9, 0.18 * Math.PI, 0.82 * Math.PI);
    g.stroke();
    const sx = c - r * 0.32;
    const sy = c - r * 0.4;
    const spec = g.createRadialGradient(sx, sy, 0, sx, sy, r * 0.3);
    spec.addColorStop(0, "rgba(255,255,255,0.95)");
    spec.addColorStop(0.22, "rgba(255,255,255,0.55)");
    spec.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = spec;
    g.fillRect(0, 0, s, s);
  });

  /** Sideways wind on the glass, px/s: the wind setting, a light breeze that comes and goes, and a
   *  storm’s gale. */
  protected windNow() {
    const t = this.clock;
    const breeze = 30 * Math.sin(t * 0.23) * (0.6 + 0.4 * Math.sin(t * 0.71 + 1.3));
    return (this.tune.wind / 100) * WIND_PX + breeze + this.slant * 160;
  }

  /** Water on glass is held by surface tension: the wind works on it through windNow, not by carrying it. */
  protected override windCarries() {
    return false;
  }

  /** The radius at which a drop is heavy enough to run; water on the UI clings a little more. */
  private critical(p: Drop) {
    return 6.5 * this.sizeK * (this.onSurface(p.x, p.y) ? 1.3 : 1);
  }

  private make(x: number, y: number, r: number, impact = 0): Drop {
    return {
      x,
      y,
      r,
      age: 0,
      life: rand(14, 40) * (this.onSurface(x, y) ? 1.6 : 1) * Math.min(1, r / (2.5 * this.sizeK)),
      running: false,
      hold: rand(0.3, 2.2),
      wx: 0,
      wy: 0,
      vx: 0,
      vy: 0,
      travel: 0,
      seed: rand(0, TAU),
      impact,
      trail: null,
      gone: false,
    };
  }

  protected rate(boost: number) {
    // Impacts per second: steady rain, a downpour in an event.
    return 5 + 30 * boost;
  }

  protected spawn(w: number, h: number, boost: number): Drop {
    const heavy = Math.random() < 0.14 + 0.16 * boost;
    const r = (heavy ? this.vary(4.5, 8.5) : this.vary(1.2, 3.6)) * this.sizeK;
    const p = this.make(rand(0, w), rand(0, h), r);
    // The splash throws a few droplets out around the impact.
    const spatter = Math.floor(rand(0, heavy ? 5 : 2.5));
    for (let i = 0; i < spatter; i++) {
      const a = rand(0, TAU);
      const d = r * rand(1.6, 4);
      const bead = this.make(
        p.x + Math.cos(a) * d,
        p.y + Math.sin(a) * d,
        r * rand(0.15, 0.32),
        SPLASH,
      );
      bead.life = rand(4, 12);
      this.born.push(bead);
    }
    return p;
  }

  /** Extend the drop's wet tail to where it is now. */
  private wet(p: Drop) {
    const x = p.x;
    const y = p.y - p.r * 0.4;
    let t = p.trail;
    if (!t || t.dead) {
      if (this.tails.length >= 300) return;
      t = { points: [], width: Math.max(1.6, p.r * 0.85), dead: false };
      this.tails.push(t);
      p.trail = t;
    }
    t.width = Math.max(t.width * 0.98, p.r * 0.85);
    const last = t.points[t.points.length - 1];
    const film = 1 / (1 + Math.abs(p.wx) / 110);
    if (last && Math.hypot(last.x - x, last.y - y) < 3 + (1 - film) * 6) return;
    t.points.push({ x, y, age: 0, wet: this.onSurface(x, y), film });
  }

  protected update(p: Drop, dt: number, _w: number, h: number) {
    p.age += dt;
    if (p.impact < SPLASH) p.impact += dt;
    const critical = this.critical(p);
    const decay = Math.exp(-dt / 0.3);
    p.wx *= decay;
    p.wy *= decay;
    if (!p.running) {
      p.x += p.wx * dt;
      p.y += p.wy * dt;
      if (p.wx * p.wx + p.wy * p.wy > 225 && p.r > 2.5 * this.sizeK) this.wet(p);
      p.vx *= Math.max(0, 1 - 10 * dt);
      p.vy *= Math.max(0, 1 - 10 * dt);
      // Wind and its own weight work a drop along the glass in fits and starts; small ones stay put.
      const push = clamp(p.r / critical, 0, 1.2) ** 2;
      if (push > 0.2) {
        const stick = clamp(Math.sin(p.age * 2.3 + p.seed) * 1.6 - 0.3);
        p.x += this.windNow() * 0.35 * push * stick * dt;
        p.y += 9 * push * stick * dt;
        if (stick > 0.2 && p.r > 1.5 * this.sizeK) this.wet(p);
      }
      if (p.r < critical) {
        p.life -= dt;
        return p.life > 0;
      }
      p.hold -= dt;
      if (p.hold <= 0) p.running = true;
      return true;
    }
    // Running: the heavier, the faster; it catches and frees itself along the way.
    const drive = clamp(p.r / critical - 0.6, 0.1, 2.5);
    const grip =
      0.25 +
      0.75 *
        clamp(0.5 + 0.5 * Math.sin(p.age * 1.7 + p.seed) * Math.sin(p.age * 0.63 + p.seed * 2));
    const target = 230 * drive * grip;
    p.vy += (target - p.vy) * Math.min(1, 4 * dt);
    p.vx = (Math.sin(p.y * 0.035 + p.seed) * 0.18 + this.slant + this.windNow() / 500) * p.vy;
    const vx = p.vx + p.wx,
      vy = p.vy + p.wy;
    p.x += vx * dt;
    p.y += vy * dt;
    p.travel += Math.hypot(vx, vy) * dt;
    this.wet(p);
    // It sheds a bead every so often, and stops once it has lost enough water.
    if (p.travel > p.r * 1.8) {
      p.travel = 0;
      const b = p.r * rand(0.16, 0.26);
      p.r = Math.cbrt(Math.max(0, p.r ** 3 - b ** 3)) - 0.02;
      const bead = this.make(p.x + rand(-0.6, 0.6), p.y - p.r * 0.9, b, SPLASH);
      bead.life = rand(3, 8) * (this.onSurface(p.x, p.y) ? 2 : 1);
      this.born.push(bead);
    }
    if (p.r < critical * 0.72) {
      p.running = false;
      p.hold = rand(0.4, 2.5);
      p.life = rand(10, 25);
    }
    return p.y - p.r < h;
  }

  protected override stir(p: Drop, dt: number) {
    const f = this.near(p.x, p.y, p.r + 24);
    if (!f) return true;
    // A finger through water: it is pushed ahead and dragged along, and gathers rather than pops.
    const c = this.pointer;
    const dx = (c.vx * 0.9 + f.nx * 80) * f.k * dt;
    const dy = (c.vy * 0.9 + f.ny * 80) * f.k * dt;
    p.x += dx;
    p.y += dy;
    if (dt > 0) {
      p.vx = p.vx * 0.5 + (dx / dt) * 0.5;
      p.vy = p.running ? Math.max(p.vy, dy / dt) : p.vy * 0.5 + (dy / dt) * 0.5;
    }
    if (Math.hypot(dx, dy) > 0.5 && p.r > 1.5 * this.sizeK) this.wet(p);
    // Disturbed, a heavy drop lets go sooner.
    p.hold = Math.min(p.hold, 0.15);
    return true;
  }

  override touch(t: Touch, dt: number) {
    if (t.kind === "ice") return 0;
    if (t.kind === "void") return super.touch(t, dt);
    if (t.kind === "water") {
      // A spray: drops land on the glass, gather and run.
      const n = Math.floor(70 * t.strength * dt + Math.random());
      for (let i = 0; i < n && this.items.length < this.cap; i++) {
        const a = rand(0, TAU);
        const d = Math.sqrt(Math.random()) * t.reach;
        const r = this.vary(1.5, 4.5) * this.sizeK;
        this.items.push(this.make(t.x + Math.cos(a) * d, t.y + Math.sin(a) * d, r));
      }
      return 0;
    }
    let steam = 0;
    const speed = Math.hypot(t.vx, t.vy);
    for (const p of this.items) {
      const k = reachOf(t, p.x, p.y);
      if (k <= 0) continue;
      if (t.kind === "fire") {
        // Heat boils the water off the glass.
        const before = p.r;
        p.r = Math.max(0, p.r - 16 * k * t.strength * dt);
        steam += before - p.r;
        if (p.r < 0.6) p.gone = true;
        continue;
      }
      const u = speed * k * t.strength;
      const critical = windThreshold(p.r / this.sizeK);
      if (u <= critical) continue;
      const f = 1 - Math.exp(-dt / 0.25);
      p.wx += (t.vx * k - p.wx) * f;
      const target = t.vy > 0 || u > 1.6 * critical ? t.vy * k : 0;
      p.wy += (target - p.wy) * f;
      p.hold = 0;
    }
    compact(this.items, (p) => !p.gone);
    return steam;
  }

  /** Drops that touch flow into one; the bigger keeps going with the volume of both. */
  private merge() {
    const cell = Math.max(32, 40 * this.sizeK);
    const grid = new Map<number, Drop[]>();
    const key = (x: number, y: number) => x * 4096 + y;
    for (const p of this.items) {
      if (p.gone) continue;
      const cx = Math.floor(p.x / cell);
      const cy = Math.floor(p.y / cell);
      for (let oy = -1; oy <= 1 && !p.gone; oy++) {
        for (let ox = -1; ox <= 1 && !p.gone; ox++) {
          for (const q of grid.get(key(cx + ox, cy + oy)) ?? []) {
            if (q.gone || p.gone) continue;
            if (Math.hypot(p.x - q.x, p.y - q.y) > (p.r + q.r) * 0.8) continue;
            const [keep, lose] = p.running || (!q.running && p.r >= q.r) ? [p, q] : [q, p];
            const v1 = keep.r ** 3;
            const v2 = lose.r ** 3;
            const k = v2 / (v1 + v2);
            keep.x += (lose.x - keep.x) * k * (keep.running ? 0.3 : 1);
            keep.y += (lose.y - keep.y) * k * (keep.running ? 0.3 : 1);
            keep.wx += (lose.wx - keep.wx) * k;
            keep.wy += (lose.wy - keep.wy) * k;
            keep.r = Math.min(Math.cbrt(v1 + v2), 16 * this.sizeK);
            keep.life = Math.max(keep.life, lose.life);
            keep.impact = Math.min(keep.impact, lose.impact);
            keep.trail ??= lose.trail;
            lose.gone = true;
          }
        }
      }
      if (p.gone) continue;
      const k = key(cx, cy);
      const list = grid.get(k);
      if (list) list.push(p);
      else grid.set(k, [p]);
    }
    compact(this.items, (p) => !p.gone);
  }

  override step(dt: number, boost: number, w: number, h: number) {
    super.step(dt, boost, w, h);
    this.merge();
    const motion = (dt * this.tune.speed) / 100;
    for (const t of this.tails) {
      for (const q of t.points) q.age += motion;
      // Dries from the far end.
      while (t.points.length > 0 && t.points[0]!.age >= (t.points[0]!.wet ? DRY_ON_UI : DRY)) {
        t.points.shift();
      }
      if (t.points.length === 0) t.dead = true;
    }
    this.tails = this.tails.filter((t) => !t.dead);
  }

  override draw(g: CanvasRenderingContext2D, w: number, h: number, boost: number) {
    // Each tail is one soft shape, wide and wet at the drop, narrowing and fading as it dries.
    g.globalAlpha = 1;
    for (const t of this.tails) {
      const pts = t.points;
      const n = pts.length;
      if (n < 2) continue;
      const first = pts[0]!;
      const last = pts[n - 1]!;
      const ax = last.x - first.x;
      const ay = last.y - first.y;
      const span2 = ax * ax + ay * ay;
      if (span2 < 4) continue;
      const side = (i: number) => {
        const a = pts[Math.max(0, i - 1)]!;
        const b = pts[Math.min(n - 1, i + 1)]!;
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const half = (t.width * (0.25 + 0.75 * wetness(pts[i]!))) / 2;
        return [(-(b.y - a.y) / len) * half, ((b.x - a.x) / len) * half] as const;
      };
      g.beginPath();
      g.moveTo(first.x, first.y);
      for (let i = 1; i < n; i++) {
        const [sx, sy] = side(i);
        g.lineTo(pts[i]!.x + sx, pts[i]!.y + sy);
      }
      for (let i = n - 1; i >= 1; i--) {
        const [sx, sy] = side(i);
        g.lineTo(pts[i]!.x - sx, pts[i]!.y - sy);
      }
      g.closePath();
      const sheen = g.createLinearGradient(first.x, first.y, last.x, last.y);
      const stops = Math.min(n, 8);
      for (let k = 0; k < stops; k++) {
        const q = pts[Math.round((k / (stops - 1)) * (n - 1))]!;
        const a = wetness(q) * q.film * (q.wet ? 0.2 : 0.08);
        const along = clamp(((q.x - first.x) * ax + (q.y - first.y) * ay) / span2);
        sheen.addColorStop(along, `rgba(225,235,255,${a})`);
      }
      g.fillStyle = sheen;
      g.fill();
    }
    super.draw(g, w, h, boost);
  }

  protected paint(g: CanvasRenderingContext2D, p: Drop) {
    const drying = p.running ? 0 : smooth(2.5, 0, p.life);
    const landed = smooth(0, SPLASH * 0.6, p.impact);
    const r = p.r * (0.6 + 0.4 * landed) * (1 - 0.45 * drying);
    // The splash: a thin ring thrown out from the impact.
    if (p.impact < SPLASH) {
      const u = p.impact / SPLASH;
      g.globalAlpha = 0.4 * (1 - u);
      g.strokeStyle = "rgb(225,235,255)";
      g.lineWidth = 1;
      g.beginPath();
      g.arc(p.x, p.y, p.r * (1.2 + 2.6 * u), 0, TAU);
      g.stroke();
    }
    g.globalAlpha = (0.95 - 0.25 * smooth(2.4, 1, p.r)) * (1 - drying);
    const vx = p.vx + p.wx,
      vy = p.vy + p.wy;
    const speed = Math.hypot(vx, vy);
    if (speed < 15) {
      g.drawImage(this.drop, p.x - r, p.y - r * 1.05, r * 2, r * 2.1);
      return;
    }
    // Moving water stretches along its path, the tail end thinner.
    const stretch = 1 + Math.min(speed / 260, 0.6);
    g.save();
    g.translate(p.x, p.y);
    g.rotate(Math.atan2(vy, vx) - Math.PI / 2);
    g.drawImage(
      this.drop,
      -r / Math.sqrt(stretch),
      -r * stretch * 1.15,
      (2 * r) / Math.sqrt(stretch),
      2 * r * stretch,
    );
    g.restore();
  }
}

// ---------------------------------------------------------------------------------------------
// Snow. Physics after martinmarinov/snowstorm (MIT, Martin Marinov 2016): flakes fall under gravity
// against a cubic air drag scaled by flake size, pushed by a 5×5×5 grid of gaussian wind sections that
// re-randomise now and then; the 3D field is projected with P = Z/2, and near flakes fade because they
// are out of focus (alpha grows with depth). Here the wind eases to its new values instead of jumping.

type Flake = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
};

const SAFE = 200;
const GRAVITY = 40;
const DRAG = 1.5e-4;
const WIND = 26;
const Z_CLIP = 1;

/**
 * Snow lying along a top edge (a button, an icon) or the bottom of the window: a height per column
 * of COLUMN px, settling to a natural slope, melting slowly.
 */
type Cap = {
  left: number;
  top: number;
  heights: Float32Array;
  /** The surface was in the last scan. */
  seen: boolean;
  /** Material pushed past the left and right ends, not yet fallen. */
  spillL: number;
  spillR: number;
};

/** A clump knocked off a cap, falling. */
type Clump = { x: number; y: number; r: number; vx: number; vy: number };

const COLUMN = 4;

/** How a kind of drift looks and behaves (snow, sand). */
type DriftLook = {
  /** The steepest step between neighbouring columns before it slides (on the UI, on the ground). */
  slope: number;
  groundSlope: number;
  /** Px per second it wears away (melting snow, sand blown off), on the UI and on the ground. */
  melt: number;
  groundMelt: number;
  /** Fill, top of the pile to its foot. */
  top: string;
  base: string;
  /** How much goes over an edge before it falls (default 3 px: snow falls in clumps, sand in a trickle). */
  spillAt?: number;
  /** A texture laid over the fill (sand grains). */
  grain?: HTMLCanvasElement;
};

/**
 * Snow or sand lying on top of the buttons and icons on screen and along the bottom of the window:
 * one Cap per surface, kept in step with the surface scan. Material slides off anything steeper than
 * it can hold, falls off the ends and off surfaces that have gone, and the cursor brushes it away.
 */
class Drifts {
  caps = new Map<string, Cap>();
  private pattern: CanvasPattern | null = null;
  ground: Cap | null = null;

  constructor(
    private look: DriftLook,
    /** Material pushed past an end (side -1 left, 1 right) or off a surface that has gone (0). */
    private shed: (x: number, y: number, amount: number, side: number) => void,
    /** A piece the cursor knocked loose, with its velocity. */
    private kick: (x: number, y: number, vx: number, vy: number) => void,
  ) {}

  sync(surfaces: DOMRect[], w: number, h: number) {
    for (const c of this.caps.values()) c.seen = false;
    for (const s of surfaces) {
      if (s.width < 20) continue;
      const key = `${Math.round(s.left)},${Math.round(s.top)},${Math.round(s.width)}`;
      const c = this.caps.get(key);
      if (c) c.seen = true;
      else {
        this.caps.set(key, {
          left: s.left,
          top: s.top,
          heights: new Float32Array(Math.max(2, Math.floor(s.width / COLUMN))),
          seen: true,
          spillL: 0,
          spillR: 0,
        });
      }
    }
    for (const [key, c] of this.caps) {
      if (c.seen) continue;
      c.heights.forEach((v, i) => {
        if (v > 1) this.shed(c.left + (i + 0.5) * COLUMN, c.top - v, v, 0);
      });
      this.caps.delete(key);
    }
    const columns = Math.ceil(w / COLUMN) + 1;
    if (!this.ground || this.ground.heights.length !== columns || this.ground.top !== h) {
      this.ground = {
        left: 0,
        top: h,
        heights: new Float32Array(columns),
        seen: true,
        spillL: 0,
        spillR: 0,
      };
    }
  }

  step(motion: number, pointer: Pointer, now: number) {
    const l = this.look;
    const brushing = now - pointer.seen <= 350;
    for (const c of this.caps.values()) {
      this.settle(c, motion, l.melt, l.slope);
      if (brushing) this.brush(c, motion, pointer, false);
    }
    if (this.ground) {
      this.settle(this.ground, motion, l.groundMelt, l.groundSlope);
      if (brushing) this.brush(this.ground, motion, pointer, true);
    }
  }

  /** It slides off anything steeper than it can hold; past the ends it falls. */
  private settle(c: Cap, dt: number, melt: number, maxSlope: number) {
    const hs = c.heights;
    const n = hs.length;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        const here = hs[i]!;
        const left = i > 0 ? hs[i - 1]! : 0;
        const right = i < n - 1 ? hs[i + 1]! : 0;
        for (const [j, there] of [
          [i - 1, left],
          [i + 1, right],
        ] as const) {
          const excess = (here - there - maxSlope) * 0.25;
          if (excess <= 0) continue;
          hs[i]! -= excess;
          if (j < 0) c.spillL += excess;
          else if (j >= n) c.spillR += excess;
          else hs[j]! += excess;
        }
      }
    }
    for (let i = 0; i < n; i++) hs[i] = Math.max(0, hs[i]! - melt * dt);
    if (c === this.ground) {
      c.spillL = c.spillR = 0;
      return;
    }
    // What went over an edge falls from that edge.
    const at = this.look.spillAt ?? 3;
    if (c.spillL > at) {
      this.shed(c.left, c.top - hs[0]!, c.spillL, -1);
      c.spillL = 0;
    }
    if (c.spillR > at) {
      this.shed(c.left + n * COLUMN, c.top - hs[n - 1]!, c.spillR, 1);
      c.spillR = 0;
    }
  }

  /** The cursor brushes through a pile: it breaks off in pieces (thrown up off the ground). */
  private brush(c: Cap, motion: number, p: Pointer, throwUp: boolean) {
    const hs = c.heights;
    const first = Math.max(0, Math.floor((p.x - 22 - c.left) / COLUMN));
    const last = Math.min(hs.length - 1, Math.ceil((p.x + 22 - c.left) / COLUMN));
    for (let i = first; i <= last; i++) {
      const surface = c.top - hs[i]!;
      if (hs[i]! < 0.5 || p.y < surface - 14 || p.y > c.top + 10) continue;
      const take = Math.min(hs[i]!, 40 * motion + hs[i]! * 0.5);
      hs[i]! -= take;
      if (Math.random() < take / 2.5) {
        this.kick(
          c.left + (i + 0.5) * COLUMN,
          surface,
          p.vx * 0.3 + rand(-30, 30),
          throwUp ? -rand(80, 200) : p.vy * 0.3 + rand(-20, 40),
        );
      }
    }
  }

  /** Adds to a pile at x, spread a little over the neighbouring columns, up to `most` px deep. */
  deposit(c: Cap, x: number, amount: number, most: number) {
    const i = Math.floor((x - c.left) / COLUMN);
    for (const [j, share] of [
      [i - 1, 0.25],
      [i, 0.5],
      [i + 1, 0.25],
    ] as const) {
      if (j >= 0 && j < c.heights.length)
        c.heights[j] = Math.min(c.heights[j]! + amount * share, most);
    }
  }

  /**
   * Takes from every pile surface within reach of (x, y), up to `amount` at the centre (heat melting
   * it, wind blowing it); with `kick` the wind throws pieces off. Returns how much it took.
   */
  blast(x: number, y: number, reach: number, amount: number, kick: boolean, vx = 0, vy = 0) {
    let taken = 0;
    const piles = [...this.caps.values()];
    if (this.ground) piles.push(this.ground);
    for (const c of piles) {
      if (Math.abs(c.top - y) > reach + 60) continue;
      const hs = c.heights;
      const first = Math.max(0, Math.floor((x - reach - c.left) / COLUMN));
      const last = Math.min(hs.length - 1, Math.ceil((x + reach - c.left) / COLUMN));
      for (let i = first; i <= last; i++) {
        if (hs[i]! < 0.05) continue;
        const cx = c.left + (i + 0.5) * COLUMN;
        const top = c.top - hs[i]!;
        const d = Math.hypot(cx - x, top - y);
        if (d > reach) continue;
        const take = Math.min(hs[i]!, amount * (1 - d / reach));
        hs[i]! -= take;
        taken += take;
        if (kick && Math.random() < take / 1.5)
          this.kick(cx, top, vx * 0.5 + rand(-40, 40), Math.min(vy * 0.5, 0) - rand(40, 140));
      }
    }
    return taken;
  }

  /** Takes up to `amount` from the pile under x; returns what it took. */
  take(c: Cap, x: number, amount: number) {
    const i = Math.floor((x - c.left) / COLUMN);
    if (i < 0 || i >= c.heights.length) return 0;
    const got = Math.min(c.heights[i]!, amount);
    c.heights[i]! -= got;
    return got;
  }

  /** The pile whose surface lies between y0 and y1 at x (something falling onto it), if any. */
  capAt(x: number, y0: number, y1: number) {
    for (const c of this.caps.values()) {
      const i = Math.floor((x - c.left) / COLUMN);
      if (i < 0 || i >= c.heights.length) continue;
      const line = c.top - c.heights[i]!;
      if (y0 < line && y1 >= line) return c;
    }
    return null;
  }

  groundAt(x: number) {
    const g = this.ground;
    if (!g) return 0;
    return g.heights[clamp(Math.floor(x / COLUMN), 0, g.heights.length - 1)]!;
  }

  draw(g: CanvasRenderingContext2D) {
    for (const c of this.caps.values()) this.drawCap(g, c);
    if (this.ground) this.drawCap(g, this.ground);
  }

  private drawCap(g: CanvasRenderingContext2D, c: Cap) {
    const hs = c.heights;
    let peak = 0;
    for (const v of hs) peak = Math.max(peak, v);
    if (peak <= 0.4) return;
    const n = hs.length;
    g.beginPath();
    g.moveTo(c.left, c.top);
    g.lineTo(c.left, c.top - Math.min(hs[0]!, 1));
    for (let i = 0; i < n; i++) {
      const x = c.left + (i + 0.5) * COLUMN;
      const next = i < n - 1 ? hs[i + 1]! : 0;
      g.quadraticCurveTo(x, c.top - hs[i]!, x + COLUMN / 2, c.top - (hs[i]! + next) / 2);
    }
    g.lineTo(c.left + n * COLUMN, c.top);
    g.closePath();
    const fill = g.createLinearGradient(0, c.top - peak, 0, c.top);
    fill.addColorStop(0, this.look.top);
    fill.addColorStop(1, this.look.base);
    g.fillStyle = fill;
    g.fill();
    if (this.look.grain) {
      this.pattern ??= g.createPattern(this.look.grain, "repeat");
      if (this.pattern) {
        g.fillStyle = this.pattern;
        g.fill();
      }
    }
  }
}

class SnowSim extends Sim<Flake> {
  override readonly wantsSurfaces = true;
  protected override constant = true;
  protected override cap = 1400;
  private drifts = new Drifts(
    {
      slope: 1.6,
      groundSlope: 2.2,
      melt: 0.02,
      groundMelt: 0.006,
      top: "rgba(255,255,255,0.95)",
      base: "rgba(200,215,240,0.85)",
    },
    (x, y, amount, side) => this.shed(x, y, amount, side),
    (x, y, vx, vy) => {
      if (this.clumps.length < 400)
        this.clumps.push({ x, y, r: rand(1.2, 2.6) * Math.sqrt(this.sizeK), vx, vy });
    },
  );
  private clumps: Clump[] = [];
  private wind = Float32Array.from({ length: 125 }, () => gaussian() * 0.6 + 0.3);
  private target = Float32Array.from(this.wind);
  private retarget = rand(20, 50);
  private sharp = glow([255, 255, 255], 48, 0.3);
  private soft = glow([235, 242, 255], 64, 0.02);

  protected rate(boost: number) {
    // Flakes per second: a steady fall, a blizzard in an event.
    return 12 + 45 * boost;
  }

  protected spawn(w: number, h: number): Flake {
    const Z = Math.max(w, h);
    const P = Z / 2;
    const z = rand(Z * 0.08, Z);
    const sx = rand(-SAFE, w + SAFE);
    return {
      x: ((sx - w / 2) * z) / P + w / 2,
      y: ((-24 - h / 2) * z) / P + h / 2,
      z,
      vx: 0,
      vy: rand(10, 30),
      size: Math.max(1, gaussian() * (this.tune.randomness / 50) + 3) * this.sizeK,
      phase: rand(0, TAU),
    };
  }

  private shed(x: number, y: number, amount: number, side: number) {
    const pieces = Math.min(4, Math.ceil(amount / 3));
    for (let i = 0; i < pieces && this.clumps.length < 400; i++) {
      this.clumps.push({
        x: x + rand(-2, 2),
        y,
        r: rand(1.2, 2.4) * Math.sqrt(this.sizeK),
        vx: side * rand(5, 30) + rand(-15, 15),
        vy: rand(-10, 30),
      });
    }
  }

  override step(dt: number, boost: number, w: number, h: number) {
    this.retarget -= dt;
    if (this.retarget <= 0) {
      this.retarget = rand(20, 60);
      for (let i = 0; i < 125; i++) this.target[i] = gaussian() * 0.9 + 0.3;
    }
    const ease = 1 - Math.exp(-dt * 0.4);
    for (let i = 0; i < 125; i++) this.wind[i]! += (this.target[i]! - this.wind[i]!) * ease;
    this.drifts.sync(this.surfaces, w, h);
    super.step(dt, boost, w, h);
    const motion = (dt * this.tune.speed) / 100;
    this.drifts.step(motion, this.pointer, this.stepTime);
    // Wind lifts loose snow off the tops in little flurries.
    const windPx = (this.tune.wind / 100) * WIND_PX;
    const strip = Math.max(0, Math.abs(windPx) - 40) / 100;
    if (strip > 0) {
      for (const c of this.drifts.caps.values()) {
        if (Math.random() > strip * dt * 3) continue;
        const i = Math.floor(Math.random() * c.heights.length);
        if (c.heights[i]! < 0.8) continue;
        const x = c.left + (i + 0.5) * COLUMN;
        this.drifts.blast(x, c.top - c.heights[i]!, 6, 0.8, true, windPx * 2, 0);
      }
    }
    const ground = this.drifts.ground;
    this.clumps = this.clumps.filter((k) => {
      k.vy += 420 * motion;
      k.x += k.vx * motion;
      k.y += k.vy * motion;
      // Clumps that reach the bottom join the drift.
      if (ground && k.vy > 0 && k.y >= h - this.drifts.groundAt(k.x)) {
        this.drifts.deposit(ground, k.x, k.r * 1.5, 60 * this.sizeK);
        return false;
      }
      return k.y < h + 10;
    });
  }

  protected override stir(p: Flake, dt: number) {
    const { sx, sy, scale } = project(p, this.w, this.h);
    const f = this.near(sx, sy, 100);
    if (!f) return true;
    p.vx += ((f.nx * 500 + this.pointer.vx) * f.k * dt) / scale;
    p.vy += ((f.ny * 500 + this.pointer.vy) * f.k * dt) / scale;
    return true;
  }

  override touch(t: Touch, dt: number) {
    // Fire melts it to steam; water melts it more slowly; wind blows it about, the void pulls it in.
    // Cold does nothing to snow.
    if (t.kind === "ice") return 0;
    const heat = t.kind === "fire" ? 1 : t.kind === "water" ? 0.35 : 0;
    const out = t.kind === "void" ? -1.6 : 1;
    let steam = 0;
    compact(this.items, (p) => {
      const { sx, sy, scale } = project(p, this.w, this.h);
      const k = reachOf(t, sx, sy);
      if (k <= 0) return true;
      if (heat > 0) {
        if (Math.random() > dt * 10 * k * heat) return true;
        steam += 0.15 * heat;
        return false;
      }
      const d = Math.hypot(sx - t.x, sy - t.y) || 1;
      const f = (k * t.strength * dt) / scale;
      p.vx += (((sx - t.x) / d) * 700 * out + t.vx * 1.2) * f;
      p.vy += (((sy - t.y) / d) * 700 * out + t.vy * 1.2) * f;
      return true;
    });
    const amount = (heat > 0 ? 70 * heat : 45) * t.strength * dt;
    const taken =
      t.kind === "void" ? 0 : this.drifts.blast(t.x, t.y, t.reach, amount, heat === 0, t.vx, t.vy);
    if (heat > 0) {
      steam += taken * 0.25 * heat;
      this.clumps = this.clumps.filter((c) => reachOf(t, c.x, c.y) <= 0);
    }
    return t.kind === "fire" ? steam : 0;
  }

  private windAt(p: Flake, w: number, h: number) {
    const Z = Math.max(w, h);
    const cell = (v: number, size: number) => clamp(Math.floor((v / size) * 5), 0, 4);
    return this.wind[cell(p.x, w) + cell(p.y, h) * 5 + cell(p.z, Z) * 25]!;
  }

  protected update(p: Flake, dt: number, w: number, h: number) {
    const before = project(p, w, h).sy;
    const speed2 = p.vx * p.vx + p.vy * p.vy;
    const drag = DRAG * speed2 * p.size;
    p.vx += (this.windAt(p, w, h) * WIND - drag * p.vx) * dt;
    p.vy += (GRAVITY - drag * p.vy) * dt;
    p.x += (p.vx + Math.sin(this.clock * 1.3 + p.phase) * 7) * dt;
    p.y += p.vy * dt;
    const { sx, sy, scale } = project(p, w, h);
    // Flakes near the glass plane (neither tiny and far nor big and out of focus) land on the UI.
    const r = p.size * scale * 1.1;
    if (r > 0.9 && r < 5) {
      const amount = r * r * 0.35;
      const most = 60 * this.sizeK;
      const cap = this.drifts.capAt(sx, before, sy);
      if (cap && Math.random() < 0.7) {
        this.drifts.deposit(cap, sx, amount, most);
        return false;
      }
      const ground = this.drifts.ground;
      if (ground && sy >= h - this.drifts.groundAt(sx)) {
        this.drifts.deposit(ground, sx, amount, most);
        return false;
      }
    }
    return sy < h + 30 && sx > -SAFE && sx < w + SAFE;
  }

  override draw(g: CanvasRenderingContext2D, w: number, h: number) {
    const Z = Math.max(w, h);
    for (const p of this.items) {
      const { sx, sy, scale } = project(p, w, h);
      const r = p.size * scale * 1.1;
      const depth = (p.z - Z_CLIP) / (Z - Z_CLIP);
      g.globalAlpha = (0.3 + 0.6 * depth) * smooth(-24, 40, sy);
      g.drawImage(r > 4 ? this.soft : this.sharp, sx - r * 2, sy - r * 2, r * 4, r * 4);
    }
    g.globalAlpha = 0.9;
    this.drifts.draw(g);
    g.globalAlpha = 0.9;
    for (const k of this.clumps)
      g.drawImage(this.sharp, k.x - k.r * 2, k.y - k.r * 2, k.r * 4, k.r * 4);
  }

  protected paint() {}
}

function project(p: Flake, w: number, h: number) {
  const P = Math.max(w, h) / 2;
  const scale = P / p.z;
  return { sx: scale * (p.x - w / 2) + w / 2, sy: scale * (p.y - h / 2) + h / 2, scale };
}

// ---------------------------------------------------------------------------------------------
// Fire: a low bed of flames along the bottom edge of the window, with embers rising out of it
// and its light flickering up the glass. A flame is many short-lived puffs of hot gas, added
// together ("lighter"): each is born white-yellow and cools to orange and deep red as it rises and
// shrinks, so the base of the fire is brightest and the tips go dark. Colour comes from the
// blackbody curve (Tanner Helland's fit to the Planck locus), as in the hero's flame LUT.

export function blackbody(kelvin: number): RGB {
  const t = kelvin / 100;
  const r = t <= 66 ? 255 : 329.7 * Math.pow(t - 60, -0.1332);
  const g = t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * Math.pow(t - 60, -0.0755);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
  return [r, g, b].map((v) => Math.round(clamp(v, 0, 255))) as RGB;
}

type Ember = {
  /** A puff of the flame bed, or a spark flying up out of it. */
  flame: boolean;
  /** Smoke (1) or steam (2) off flames that were put out: drawn over, not added on. */
  puff?: 1 | 2;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  phase: number;
};

const SHADES = 32;
/** The fire along the bottom, in columns, each put out (wet) or burning on its own. */
const COLS = 96;
/** Rows of the mask that cuts the put-out flames down from the top. */
const MASK_ROWS = 24;

// The fire is real fire. Water (and cold) puts it out where it reaches the flames: they sink to a
// glow, a billow of steam and smoke goes up, and it keeps smoking. It fights back: a put-out stretch
// dries from beneath and creeps back in from the flames beside it, and when it catches it flares up.
// Fire and wind bring it back sooner. In its event it spreads to the window: whatever its flames
// reach catches, and embers carried up set light to things higher up (PowerEngine.ignite).

class FireSim extends Sim<Ember> {
  protected override constant = true;
  override readonly wantsSurfaces = true;
  /** How put out each column is: 0 burning, 1 out. */
  private wet = new Float32Array(COLS);
  /** Smoke still to come off each column just put out (the billow after). */
  private owed = new Float32Array(COLS);
  /** Any column put out (else the mask is skipped). */
  private doused = false;
  private boost = 0;
  private igniteIn = 0;
  private mask: HTMLCanvasElement | null = null;
  private maskData: ImageData | null = null;
  private buf: HTMLCanvasElement | null = null;
  private smokeSprite = glow([58, 54, 50], 64, 0.05);
  private steamSprite = glow([222, 228, 236], 64, 0.04);
  /** The flames themselves, a shader strip along the bottom; puffs stand in without WebGL2. */
  protected override layer = tryLayer(LAYERS.fire);
  private sprites = Array.from({ length: SHADES }, (_, i) =>
    glow(blackbody(800 + (i / (SHADES - 1)) * 2400), 64, 0.22),
  );

  /** How tall the fire burns at x: a few tongues that wander along the edge. */
  private reach(x: number, w: number) {
    const u = x / Math.max(w, 1);
    const t = this.clock;
    const wave =
      0.55 +
      0.25 * Math.sin(u * 9.0 + t * 0.7) +
      0.15 * Math.sin(u * 23.0 - t * 1.3 + 1.7) +
      0.1 * Math.sin(u * 51.0 + t * 2.1);
    return clamp(wave, 0.2, 1.1);
  }

  protected rate(boost: number) {
    // With the shader only sparks are particles; otherwise puffs build the bed and sparks are a share.
    return this.layer ? 3 + 16 * boost : 160 + 420 * boost;
  }

  protected spawn(w: number, h: number, boost: number): Ember {
    // Flames burn over separate sources a few dozen px apart, so the puffs stack into tongues.
    const spacing = 46 * this.sizeK;
    const source = Math.floor(rand(-1, w / spacing + 1));
    const x = (source + 0.5 + (hash(source) - 0.5) * 0.6) * spacing + gaussian() * 5 * this.sizeK;
    const spark = this.layer !== null || Math.random() < 0.006 + 0.01 * boost;
    if (spark) {
      return {
        flame: false,
        x: this.layer ? rand(0, w) : x,
        y: h - rand(6, 40 + 200 * boost) * this.sizeK,
        vx: rand(-15, 15),
        vy: -this.vary(70, 160) * (1 + boost * 0.5),
        age: 0,
        life: rand(3, 7),
        size: this.vary(1.4, 3) * this.sizeK,
        phase: rand(0, TAU),
      };
    }
    const tall = this.reach(x, w) * (1 + boost * 1.6) * Math.max(0.08, 1 - this.wetAt(x));
    return {
      flame: true,
      x,
      y: h + rand(0, 14),
      vx: rand(-6, 6),
      vy: -this.vary(70, 120) * tall,
      age: 0,
      life: this.vary(0.5, 0.95) * (0.8 + 0.4 * tall),
      size: this.vary(26, 44) * this.sizeK * (0.7 + 0.5 * tall),
      phase: source * 1.7,
    };
  }

  override touch(t: Touch, dt: number) {
    if (t.kind === "fire") {
      // Fire brings it back at once.
      this.kindle(t, dt, 3);
      return 0;
    }
    if (t.kind === "wind" || t.kind === "void") {
      // Air fans the embers back to life.
      if (t.kind === "wind") this.kindle(t, dt, 0.6);
      return super.touch(t, dt);
    }
    // Water and cold put sparks out with a hiss, and the flames where they reach them.
    let steam = 0;
    compact(this.items, (p) => {
      if (p.puff) return true;
      const k = reachOf(t, p.x, p.y);
      if (k <= 0 || Math.random() > dt * 10 * k) return true;
      steam += 0.2;
      return false;
    });
    return steam + this.douse(t, dt, t.kind === "water" ? 1.7 : 1.1);
  }

  private col(x: number) {
    return clamp(Math.floor((x / Math.max(this.w, 1)) * COLS), 0, COLS - 1);
  }

  private colX(i: number) {
    return ((i + 0.5) / COLS) * this.w;
  }

  private wetAt(x: number) {
    return this.wet[this.col(x)] ?? 0;
  }

  /** About how high the flames reach above the bottom edge (px). */
  private top() {
    return (70 + 330 * this.boost) * this.sizeK * Math.min(this.tune.amount / 100, 1.8) * 1.2;
  }

  /** The columns a touch reaches, each with how hard (1 under it, 0 at its reach), if it gets down
   *  to the flames at all. */
  private *columns(t: Touch) {
    const bed = this.h - this.top();
    if (t.y + t.reach < bed) return;
    // Lower in the fire it hits harder.
    const depth = clamp((t.y + t.reach - bed) / Math.max(this.top(), 1));
    const span = t.reach + 20;
    for (let i = this.col(t.x - span); i <= this.col(t.x + span); i++) {
      const k = 1 - Math.abs(this.colX(i) - t.x) / span;
      if (k > 0) yield { i, k: k * (0.4 + 0.6 * depth) };
    }
  }

  /** Puts the flames out where water or cold reaches them; returns the steam it gives off. */
  private douse(t: Touch, dt: number, rate: number) {
    let out = 0;
    for (const { i, k } of this.columns(t)) {
      const add = Math.min(1 - this.wet[i]!, dt * rate * k * Math.min(1.5, t.strength));
      if (add <= 0) continue;
      this.wet[i]! += add;
      this.owed[i]! += add * 3;
      out += add;
    }
    if (out > 0) this.doused = true;
    return Math.min(1, out * 3);
  }

  /** Brings put-out flames back (fire, or air fanning the embers). */
  private kindle(t: Touch, dt: number, rate: number) {
    if (!this.doused) return;
    for (const { i, k } of this.columns(t)) {
      const was = this.wet[i]!;
      if (was <= 0) continue;
      const now = Math.max(0, was - dt * rate * k * Math.min(2, t.strength));
      this.wet[i] = now;
      if (was > 0.35 && now <= 0.35) this.flare(i);
    }
  }

  /** A put-out stretch catching again: it flares up, throwing sparks. */
  private flare(i: number) {
    const h = this.h;
    const x = this.colX(i);
    for (let n = 0; n < 14; n++) {
      this.items.push({
        flame: true,
        x: x + gaussian() * 10 * this.sizeK,
        y: h + rand(0, 10),
        vx: rand(-6, 6),
        vy: -this.vary(160, 260),
        age: 0,
        life: this.vary(0.6, 1.1),
        size: this.vary(30, 50) * this.sizeK,
        phase: i * 1.7,
      });
    }
    for (let n = 0; n < 10; n++) {
      this.items.push({
        flame: false,
        x: x + rand(-14, 14),
        y: h - rand(10, 60),
        vx: rand(-60, 60),
        vy: -this.vary(200, 380),
        age: 0,
        life: rand(1.5, 3.5),
        size: this.vary(1.6, 3) * this.sizeK,
        phase: rand(0, TAU),
      });
    }
  }

  /** Smoke (or, just put out, steam) rising off column i. */
  private puffAt(i: number, steam: boolean): Ember {
    const span = this.w / COLS;
    return {
      flame: false,
      puff: steam ? 2 : 1,
      x: this.colX(i) + rand(-span, span),
      y: this.h - rand(0, 40),
      vx: rand(-10, 10),
      vy: -rand(35, 75),
      age: 0,
      life: rand(2.2, 3.6),
      size: rand(18, 30) * this.sizeK,
      phase: rand(0, TAU),
    };
  }

  override step(dt: number, boost: number, w: number, h: number) {
    this.boost = boost;
    super.step(dt, boost, w, h);
    if (this.doused) this.recover(dt, boost);
    if (boost > 0.15) this.spread(dt, boost);
  }

  /** It fights back: each put-out column dries from beneath, faster beside flames still burning and
   *  much faster in its event, and smokes until it catches. */
  private recover(dt: number, boost: number) {
    const wet = this.wet;
    const before = Float32Array.from(wet);
    let smoke = 0;
    for (const p of this.items) if (p.puff) smoke++;
    let any = false;
    for (let i = 0; i < COLS; i++) {
      const v = before[i]!;
      const owed = this.owed[i]!;
      if (v <= 0 && owed <= 0) continue;
      const beside = ((before[i - 1] ?? 1) < 0.3 ? 1 : 0) + ((before[i + 1] ?? 1) < 0.3 ? 1 : 0);
      const after = Math.max(0, v - dt * (0.05 + 0.11 * beside) * (1 + 4 * boost));
      if (v > 0.35 && after <= 0.35) this.flare(i);
      wet[i] = after;
      // A billow just after it goes out (steam first), then a thin smolder until it catches.
      const rate = owed * 2 + (after > 0.2 ? 1.2 * after : 0);
      for (let n = Math.floor(rate * dt + Math.random()); n > 0 && smoke < 320; n--, smoke++)
        this.items.push(this.puffAt(i, owed > 0.6 && Math.random() < 0.5));
      this.owed[i] = Math.max(0, owed - dt * (owed * 2 + 0.2));
      if (after > 0 || this.owed[i]! > 0) any = true;
    }
    this.doused = any;
  }

  /** In its event the fire is real: whatever its flames reach catches, and embers carried up set light
   *  to things higher up. */
  private spread(dt: number, boost: number) {
    this.igniteIn -= dt;
    if (this.igniteIn > 0 || !this.surfaces.length) return;
    this.igniteIn = 0.25;
    const top = this.top();
    for (const s of this.surfaces) {
      const x = (s.left + s.right) / 2;
      const reach = top * (1 - this.wetAt(x));
      if (s.bottom >= this.h - reach) igniteUI(x, s.bottom - 3, 12, 0.6 * boost);
    }
    if (Math.random() < 0.9 * boost) {
      const s = this.surfaces[Math.floor(Math.random() * this.surfaces.length)]!;
      igniteUI(rand(s.left, s.right), rand(s.top, s.bottom), 10, 1.3 * boost);
    }
  }

  /** The flame layer with the put-out columns cut down from the top: a COLS x MASK_ROWS mask, stretched
   *  smooth over it and taken out. */
  private masked(src: HTMLCanvasElement, strip: number) {
    const bw = src.width;
    const bh = src.height;
    if (!this.buf) this.buf = document.createElement("canvas");
    if (this.buf.width !== bw || this.buf.height !== bh) {
      this.buf.width = bw;
      this.buf.height = bh;
    }
    const b = this.buf.getContext("2d");
    if (!b) return src;
    if (!this.mask) {
      this.mask = document.createElement("canvas");
      this.mask.width = COLS;
      this.mask.height = MASK_ROWS;
    }
    const m = this.mask.getContext("2d");
    if (!m) return src;
    this.maskData ??= m.createImageData(COLS, MASK_ROWS);
    const d = this.maskData.data;
    const top = this.top();
    for (let i = 0; i < COLS; i++) {
      const v = this.wet[i]!;
      // How high the flames still reach here: down to the coals when it is fully out.
      const left = (1 - v) ** 1.5 * top * 1.8 + 8;
      for (let r = 0; r < MASK_ROWS; r++) {
        const above = (1 - (r + 0.5) / MASK_ROWS) * strip;
        const cut = v <= 0.01 ? 0 : Math.max(smooth(left - 30, left + 30, above), v * 0.55);
        d[(r * COLS + i) * 4 + 3] = Math.round(255 * Math.min(0.96, cut));
      }
    }
    m.putImageData(this.maskData, 0, 0);
    b.globalCompositeOperation = "copy";
    b.drawImage(src, 0, 0);
    b.globalCompositeOperation = "destination-out";
    b.imageSmoothingEnabled = true;
    b.drawImage(this.mask, 0, 0, bw, bh);
    b.globalCompositeOperation = "source-over";
    return this.buf;
  }

  protected update(p: Ember, dt: number) {
    p.age += dt;
    if (p.puff) {
      // Rising slowly, swaying, spreading as it cools.
      p.vy = p.vy * (1 - 0.3 * dt) - 8 * dt;
      p.vx += Math.sin(p.age * 1.7 + p.phase) * 14 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.size *= 1 + 0.45 * dt;
      return p.age < p.life && p.y > -120;
    }
    if (p.flame) {
      // Hot gas speeds up as it rises and is pulled together into tongues.
      p.vy -= 90 * dt;
      // The whole tongue sways together, more at the tip.
      p.vx =
        Math.sin(this.clock * 3.1 + p.phase) * 26 * (p.age / p.life) +
        Math.sin(this.clock * 7.7 + p.phase * 2.3) * 9;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      return p.age < p.life;
    }
    const heat = 1 - p.age / p.life;
    p.vy += -14 * heat * dt;
    p.vy *= 1 - 0.22 * dt;
    p.vx += (Math.sin(p.age * 2.3 + p.phase) * 60 + Math.sin(p.age * 5.1 + p.phase * 2) * 28) * dt;
    p.vx *= 1 - 0.8 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    return p.age < p.life && p.y > -20;
  }

  protected override stir(p: Ember, dt: number) {
    if (!p.flame) return super.stir(p, dt);
    const f = this.near(p.x, p.y, 110);
    if (f) p.x += (f.nx * 220 + this.pointer.vx * 0.4) * f.k * dt;
    return true;
  }

  override draw(g: CanvasRenderingContext2D, w: number, h: number, boost: number) {
    // The fire's light on the glass: warm, low, and never quite steady.
    const t = this.clock;
    const flicker = 0.82 + 0.1 * Math.sin(t * 7.3) + 0.08 * Math.sin(t * 17.1 + 1.3);
    let out = 0;
    if (this.doused) for (const v of this.wet) out += v;
    const amount = Math.min(1.5, this.tune.amount / 100) * (1 - 0.85 * (out / COLS));
    const reach = 220 + 260 * boost;
    const light = g.createLinearGradient(0, h, 0, h - reach);
    light.addColorStop(0, `rgba(255,120,40,${(0.16 + 0.14 * boost) * flicker * amount})`);
    light.addColorStop(0.35, `rgba(255,90,30,${(0.05 + 0.06 * boost) * flicker * amount})`);
    light.addColorStop(1, "rgba(255,80,20,0)");
    g.globalAlpha = 1;
    g.fillStyle = light;
    g.fillRect(0, h - reach, w, reach);
    g.globalCompositeOperation = "lighter";
    if (this.layer) {
      const strip = Math.min(h, 480);
      this.layer.render(w, strip, 0.6, {
        time: this.clock,
        intensity: boost,
        accent: this.accent01,
        pointer: this.layerPointer(h - strip),
        tune: this.layerTune(),
      });
      const flames = this.doused ? this.masked(this.layer.canvas, strip) : this.layer.canvas;
      g.drawImage(flames, 0, h - strip, w, strip);
    }
    super.draw(g, w, h, boost);
    g.globalCompositeOperation = "source-over";
    // Smoke and steam over it all, soft.
    for (const p of this.items) {
      if (!p.puff) continue;
      const u = p.age / p.life;
      g.globalAlpha = (p.puff === 2 ? 0.2 : 0.34) * Math.sin(Math.PI * u);
      const sprite = p.puff === 2 ? this.steamSprite : this.smokeSprite;
      g.drawImage(sprite, p.x - p.size, p.y - p.size, p.size * 2, p.size * 2);
    }
    g.globalAlpha = 1;
  }

  protected paint(g: CanvasRenderingContext2D, p: Ember) {
    if (p.puff) return;
    const heat = clamp(1 - p.age / p.life);
    if (p.flame) {
      // Born hot and small-ish, swelling then shrinking as it cools.
      const grow = smooth(0, 0.2, p.age / p.life);
      const r = p.size * (0.55 + 0.45 * grow) * (0.35 + 0.65 * heat);
      g.globalAlpha = 0.2 * Math.pow(heat, 0.6) * grow;
      const shade = Math.round(clamp(Math.pow(heat, 1.8)) * (SHADES - 1));
      // Tall and narrow: gas pulled upward.
      g.drawImage(this.sprites[shade]!, p.x - r * 0.7, p.y - r * 1.8, r * 1.4, r * 3);
      return;
    }
    const flicker = 0.78 + 0.22 * Math.sin(p.age * 31 + p.phase);
    g.globalAlpha = Math.min(1, 1.1 * Math.pow(heat, 0.9)) * smooth(0, 0.25, p.age) * flicker;
    const speed = Math.hypot(p.vx, p.vy);
    const r = p.size * 4;
    g.save();
    g.translate(p.x, p.y);
    g.rotate(Math.atan2(p.vy, p.vx));
    g.scale(1 + speed / 110, 1);
    g.drawImage(this.sprites[Math.round(heat * (SHADES - 1))]!, -r, -r, r * 2, r * 2);
    g.restore();
  }
}

// ---------------------------------------------------------------------------------------------
// Fireflies: a small swarm drifting over the window all the time, each flashing on its own clock
// (a short bright flash, then dark, as real fireflies do) and climbing a little while it flashes,
// leaving a brief streak of light. Their clocks are coupled (Kuramoto): calm, the pull is weak and
// they flash at random; in an event it grows strong and the swarm falls into step and flashes
// together in waves, like the synchronous fireflies of the Smokies. Now and then one settles on a
// button or an icon and keeps blinking there, lighting the edge it sits on. A slow cursor draws
// them in to circle it; a quick one scatters them with a startled flare and lifts any resting.

type Fly = {
  x: number;
  y: number;
  heading: number;
  turn: number;
  /** Phase of its flash clock (radians) and its own natural rate (rad/s). */
  phase: number;
  rate: number;
  fade: number;
  leaving: boolean;
  /** Flares when the cursor startles it, then calms. */
  startle: number;
  /** Seconds until it wants to settle somewhere. */
  restless: number;
  /** Where it is heading to settle, then sitting: a point on a surface's top edge. */
  perch: { x: number; y: number } | null;
  /** Seconds left sitting; 0 while flying. */
  sitting: number;
  /** Recent positions and how lit it was there, newest last. */
  trail: number[];
};

/** Brightness of a flash at this phase: a quick swell and fall, then dark. */
const flash = (phase: number) => {
  const u = (phase % TAU) / TAU;
  return u < 0.16 ? Math.sin((Math.PI * u) / 0.16) ** 2 : 0;
};

class FirefliesSim extends Sim<Fly> {
  override readonly wantsSurfaces = true;
  protected override constant = true;
  private light = glow(this.accent, 64, 0.06);
  private core = glow([255, 255, 230], 16, 0.3);

  protected rate() {
    return 0;
  }

  protected spawn(w: number, h: number): Fly {
    return {
      x: rand(0.05, 0.95) * w,
      y: rand(0.15, 0.95) * h,
      heading: rand(0, TAU),
      turn: 0,
      phase: rand(0, TAU),
      rate: TAU / this.vary(2.8, 4.6),
      fade: 0,
      leaving: false,
      startle: 0,
      restless: rand(4, 18),
      perch: null,
      sitting: 0,
      trail: [],
    };
  }

  override step(dt: number, boost: number, w: number, h: number) {
    const want = Math.round((7 + 22 * boost) * this.amountK);
    const staying = this.items.filter((p) => !p.leaving);
    if (staying.length < want && Math.random() < dt * (2 + 8 * boost)) this.spawnOne(w, h);
    if (staying.length > want && Math.random() < dt * 2) staying[0]!.leaving = true;
    // The coupling: each clock is pulled toward the swarm's mean phase, hard in an event.
    const motion = (dt * this.tune.speed) / 100;
    let sx = 0;
    let sy = 0;
    for (const p of this.items) {
      sx += Math.cos(p.phase);
      sy += Math.sin(p.phase);
    }
    const n = Math.max(1, this.items.length);
    const order = Math.hypot(sx, sy) / n;
    const mean = Math.atan2(sy, sx);
    const pull = 0.06 + 1.6 * boost;
    const common = TAU / 3.4;
    for (const p of this.items) {
      const own = p.rate + (common - p.rate) * boost * 0.7;
      p.phase += (own + pull * order * Math.sin(mean - p.phase)) * motion;
      if (p.phase > TAU * 64) p.phase -= TAU * 64;
    }
    super.step(dt, boost, w, h);
  }

  /** A surface wide enough to sit on, still on screen. */
  private pickPerch() {
    const wide = this.surfaces.filter((s) => s.width >= 30 && s.top > 40);
    if (!wide.length) return null;
    const s = wide[Math.floor(Math.random() * wide.length)]!;
    return { x: rand(s.left + 8, s.right - 8), y: s.top - 2 };
  }

  private stillThere(perch: { x: number; y: number }) {
    return this.surfaces.some(
      (s) => perch.x >= s.left && perch.x <= s.right && Math.abs(s.top - 2 - perch.y) < 3,
    );
  }

  protected update(p: Fly, dt: number, w: number, h: number) {
    p.fade = clamp(p.fade + (p.leaving ? -0.5 : 0.5) * dt);
    const lit = flash(p.phase);
    p.trail.push(p.x, p.y, lit);
    if (p.trail.length > 14 * 3) p.trail.splice(0, 3);
    if (p.sitting > 0) {
      p.sitting -= dt;
      if (p.sitting <= 0 || !p.perch || !this.stillThere(p.perch)) this.takeOff(p);
      return !p.leaving || p.fade > 0;
    }
    p.restless -= dt;
    if (p.restless <= 0 && !p.perch && !p.leaving && Math.random() < 0.6)
      p.perch = this.pickPerch();
    if (p.restless <= 0 && !p.perch) p.restless = rand(5, 15);
    p.turn += gaussian() * dt * 2.2;
    p.turn *= 1 - dt * 0.8;
    let steer = 0;
    if (p.perch) {
      const d = Math.hypot(p.perch.x - p.x, p.perch.y - p.y);
      if (d < 5) {
        p.x = p.perch.x;
        p.y = p.perch.y;
        p.sitting = rand(5, 14);
        return true;
      }
      steer = Math.sin(Math.atan2(p.perch.y - p.y, p.perch.x - p.x) - p.heading) * 3;
    } else {
      // Steer back in when near an edge.
      const home = Math.atan2(h * 0.55 - p.y, w / 2 - p.x);
      const edge = Math.max(
        smooth(w * 0.4, w * 0.5, Math.abs(p.x - w / 2)),
        smooth(h * 0.4, h * 0.5, Math.abs(p.y - h / 2)),
      );
      steer = Math.sin(home - p.heading) * edge * 2;
    }
    p.heading += (p.turn + steer) * dt;
    const speed = p.perch ? 30 : 18;
    p.x += Math.cos(p.heading) * speed * dt;
    // It climbs as it flashes (the J of a Photinus flash), and sinks slowly when dark.
    p.y += (Math.sin(p.heading) * 11 + 2 - 34 * lit) * dt;
    return !p.leaving || p.fade > 0;
  }

  protected override windCarries(p: Fly) {
    return p.sitting <= 0;
  }

  /** Any power near them sends them off, flaring. */
  override touch(t: Touch, dt: number) {
    for (const p of this.items) {
      const k = reachOf({ ...t, reach: t.reach * 1.6 }, p.x, p.y);
      if (k <= 0) continue;
      if (p.sitting > 0) this.takeOff(p);
      p.perch = null;
      const d = Math.hypot(p.x - t.x, p.y - t.y) || 1;
      const nx = (p.x - t.x) / d;
      const ny = (p.y - t.y) / d;
      p.x += nx * 240 * k * dt;
      p.y += ny * 240 * k * dt;
      p.heading = Math.atan2(ny, nx);
      p.startle = Math.min(1, p.startle + 4 * k * dt);
    }
    return 0;
  }

  private takeOff(p: Fly) {
    p.sitting = 0;
    p.perch = null;
    p.restless = rand(8, 22);
    p.heading = -Math.PI / 2 + rand(-0.8, 0.8);
  }

  protected override stir(p: Fly, dt: number) {
    p.startle = Math.max(0, p.startle - dt * 0.8);
    const c = this.pointer;
    const since = this.stepTime - c.seen;
    const speed = Math.hypot(c.vx, c.vy);
    const d = Math.hypot(p.x - c.x, p.y - c.y);
    if (since < 350 && speed > 420 && d < 120) {
      // Scattered: a startled flare, and away.
      const f = this.near(p.x, p.y, 120);
      if (!f) return true;
      if (p.sitting > 0) this.takeOff(p);
      p.perch = null;
      p.x += f.nx * f.k * 260 * dt;
      p.y += f.ny * f.k * 260 * dt;
      p.heading = Math.atan2(f.ny, f.nx);
      p.startle = Math.min(1, p.startle + f.k * 4 * dt);
      return true;
    }
    // Curious: a slow cursor that has been near lately draws them in to circle it.
    if (since < 2500 && d < 260 && d > 1 && p.sitting <= 0 && !p.perch) {
      const towards = Math.atan2(c.y - p.y, c.x - p.x);
      const around = towards + (d < 70 ? Math.PI / 2 : 0.4);
      p.heading += Math.sin(around - p.heading) * 2.4 * dt * (1 - d / 260);
    }
    return true;
  }

  override draw(g: CanvasRenderingContext2D, w: number, h: number, boost: number) {
    g.globalCompositeOperation = "lighter";
    super.draw(g, w, h, boost);
    g.globalCompositeOperation = "source-over";
  }

  protected paint(g: CanvasRenderingContext2D, p: Fly) {
    const k = this.sizeK;
    const t = p.trail;
    // A brief streak where it flashed.
    for (let i = 0; i + 2 < t.length - 3; i += 3) {
      const a = t[i + 2]! * (i / t.length) * p.fade;
      if (a < 0.02) continue;
      g.globalAlpha = 0.5 * a;
      g.drawImage(this.core, t[i]! - 2.5 * k, t[i + 1]! - 2.5 * k, 5 * k, 5 * k);
    }
    const light = p.fade * Math.max(0.12 + 0.88 * flash(p.phase), p.startle);
    if (p.sitting > 0) {
      // Sitting on an edge, its light spreads along the surface under it.
      g.globalAlpha = 0.55 * light;
      g.drawImage(this.light, p.x - 40 * k, p.y - 6 * k, 80 * k, 16 * k);
    }
    g.globalAlpha = Math.min(1, 1.1 * light);
    g.drawImage(this.light, p.x - 40 * k, p.y - 40 * k, 80 * k, 80 * k);
    g.globalAlpha = Math.min(1, 0.12 + light);
    const r = (light > 0.1 ? 4 : 1.6) * k;
    g.drawImage(this.core, p.x - r, p.y - r, r * 2, r * 2);
  }
}

// ---------------------------------------------------------------------------------------------
// Sakura: petals tumbling in on the wind, all the time. The flip is a scale on one axis, which is
// how a thin petal turning in 3D reads from a distance; its far side is a shade darker. Petals come
// to rest on buttons and icons and gather along the bottom of the window; every so often a gust
// sweeps across, carrying the flying ones and lifting some that were resting. The cursor is a
// breeze: petals near it are blown along and spun, and resting ones are lifted off.

type Petal = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  spin: number;
  flip: number;
  flipSpeed: number;
  size: number;
  phase: number;
  age: number;
  /** The drift it settles back to after a gust. */
  vx0: number;
  vy0: number;
  /** Seconds left lying on a button, an icon or the bottom edge; 0 while flying. */
  rest: number;
  /** Lying along the bottom edge: it fades away when its time is up. */
  ground: boolean;
  /** 0 whole; 0..1 burning (curling, charring, glowing at the edge); 1..2 ash crumbling away. */
  burn: number;
};

function petal(top: RGB, base: RGB) {
  return sprite(64, (g, s) => {
    const c = s / 2;
    const fill = g.createLinearGradient(0, s * 0.1, 0, s * 0.92);
    fill.addColorStop(0, rgba(top, 1));
    fill.addColorStop(1, rgba(base, 1));
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(c, s * 0.92);
    g.bezierCurveTo(c - s * 0.42, s * 0.62, c - s * 0.36, s * 0.12, c - s * 0.09, s * 0.1);
    g.lineTo(c, s * 0.2);
    g.lineTo(c + s * 0.09, s * 0.1);
    g.bezierCurveTo(c + s * 0.36, s * 0.12, c + s * 0.42, s * 0.62, c, s * 0.92);
    g.fill();
    g.strokeStyle = rgba(base, 0.5);
    g.lineWidth = s * 0.02;
    g.beginPath();
    g.moveTo(c, s * 0.88);
    g.lineTo(c, s * 0.35);
    g.stroke();
  });
}

class SakuraSim extends Sim<Petal> {
  override readonly wantsSurfaces = true;
  private front = petal([255, 222, 233], [244, 160, 190]);
  private back = petal([232, 180, 200], [214, 128, 160]);
  private charred = petal([74, 44, 34], [28, 18, 14]);
  private ash = petal([156, 150, 146], [104, 100, 98]);
  private ember = glow([255, 138, 48], 32, 0.2);
  /** A gust across the window: seconds to the next, its age and length, and its strength now. */
  private nextGust = rand(4, 10);
  private gustAge = -1;
  private gustLength = 3;
  private gustPower = 0;
  private gust = 0;

  protected rate(boost: number) {
    return 0.9 + 7 * boost;
  }

  override step(dt: number, boost: number, w: number, h: number) {
    if (this.gustAge < 0) {
      this.nextGust -= dt;
      if (this.nextGust <= 0) {
        this.gustAge = 0;
        this.gustLength = rand(2.5, 5);
        this.gustPower = rand(70, 160) * (1 + boost) * (Math.random() < 0.8 ? 1 : -1);
      }
    } else {
      this.gustAge += dt;
      if (this.gustAge >= this.gustLength) {
        this.gustAge = -1;
        this.nextGust = rand(8, 22);
      }
    }
    const u = this.gustAge < 0 ? 1 : this.gustAge / this.gustLength;
    this.gust = this.gustPower * Math.sin(Math.PI * clamp(u)) ** 2;
    super.step(dt, boost, w, h);
    // Fire spreads from a burning petal to the ones touching it.
    const burning = this.items.filter((p) => p.burn > 0 && p.burn < 1);
    if (!burning.length) return;
    for (const p of this.items) {
      if (p.burn !== 0) continue;
      for (const b of burning) {
        if (Math.abs(b.x - p.x) < 18 && Math.abs(b.y - p.y) < 18 && Math.random() < dt * 4) {
          p.burn = 0.001;
          break;
        }
      }
    }
  }

  protected override windCarries(p: Petal) {
    return p.rest <= 0;
  }

  override touch(t: Touch, dt: number) {
    let steam = 0;
    for (const p of this.items) {
      const k = reachOf(t, p.x, p.y);
      if (k <= 0) continue;
      if (t.kind === "fire") {
        if (p.burn === 0 && Math.random() < dt * 12 * k * t.strength) p.burn = 0.001;
      } else if (t.kind === "water" || t.kind === "ice") {
        // Doused or frozen: it goes out, charred, and drops; cold also stills a petal in the air.
        if (p.burn > 0 && p.burn < 1) {
          p.burn = 1;
          steam += 0.4;
        }
        if (t.kind === "ice") still(p, k * t.strength, dt);
      } else if (t.kind === "void") {
        if (p.rest > 0) {
          p.rest = 0;
          p.ground = false;
        }
        // Swallowed: gone, the same way burnt-out ash goes.
        if (!pull(p, t, k, dt)) p.burn = 2;
      } else {
        if (p.rest > 0) {
          p.rest = 0;
          p.ground = false;
          p.y -= 3;
        }
        blow(p, t, k, dt);
        p.spin += (p.spin < 0 ? -1 : 1) * k * 8 * dt;
        p.flipSpeed = Math.min(9, p.flipSpeed + k * 8 * dt);
      }
    }
    return steam;
  }

  protected spawn(w: number): Petal {
    const vx = this.vary(18, 40);
    const vy = this.vary(34, 58);
    return {
      vx0: vx,
      vy0: vy,
      rest: 0,
      ground: false,
      x: rand(-0.25 * w, w),
      y: -16,
      vx,
      vy,
      rot: rand(0, TAU),
      spin: rand(-1.2, 1.2),
      flip: rand(0, TAU),
      flipSpeed: rand(1.5, 3.5),
      size: this.vary(14, 22) * this.sizeK,
      phase: rand(0, TAU),
      age: 0,
      burn: 0,
    };
  }

  protected update(p: Petal, dt: number, w: number, h: number) {
    p.age += dt;
    if (p.burn > 0) {
      p.burn += dt * (p.burn < 1 ? 0.75 : 0.45);
      if (p.burn >= 2) return false;
      if (p.burn >= 1) {
        // Ash: light and grey, drifting down and crumbling away.
        p.rest = 0;
        p.ground = false;
        p.rot += p.spin * dt * 0.3;
        p.x += (p.vx * 0.3 + Math.sin(p.age * 2 + p.phase) * 14 + this.gust * 0.3) * dt;
        p.y += 45 * dt;
        return p.y < h + 20;
      }
      // The hot air over a burning petal holds it up a little.
      if (p.rest <= 0) p.vy -= 40 * dt;
    }
    if (p.rest > 0) {
      // Lying still: it stays until its time is up, its button goes, or a gust lifts it.
      p.rest -= dt;
      if (!p.ground && !this.onSurface(p.x, p.y + 3)) p.rest = 0;
      // The wind worries a lying petal: it trembles, slides along in fits, and lifts off in a gust.
      const air = this.gust + (this.tune.wind / 100) * WIND_PX;
      const k = clamp(Math.abs(air) / 120);
      p.rot += Math.sin(p.age * 9 + p.phase) * 1.4 * k * dt;
      p.x += air * 0.18 * k * clamp(Math.sin(p.age * 1.7 + p.phase) * 1.5 - 0.2) * dt;
      const lift = Math.abs(air);
      if (lift > 50 && Math.random() < dt * 0.6 * (lift / 100)) {
        p.rest = 0;
        p.ground = false;
        p.vx = air * 0.8;
        p.vy = -rand(20, 70);
        p.spin = rand(-3, 3);
      }
      return !(p.ground && p.rest <= 0);
    }
    p.rot += p.spin * dt;
    p.flip += p.flipSpeed * dt;
    p.vx += (p.vx0 - p.vx) * Math.min(1, dt * 0.8);
    p.vy += (p.vy0 - p.vy) * Math.min(1, dt * 0.8);
    p.spin *= 1 - Math.min(1, dt * 0.3);
    // A flat petal catches air and drifts; an edge-on one drops.
    const flat = Math.abs(Math.cos(p.flip));
    const y0 = p.y;
    p.x += (p.vx + Math.sin(p.age * 1.1 + p.phase) * 26 + this.gust * (0.5 + 0.7 * flat)) * dt;
    p.y += (p.vy * (1.25 - 0.5 * flat) - Math.abs(this.gust) * 0.12 * flat) * dt;
    const top = this.topEdge(p.x, y0, p.y);
    if (top && Math.random() < 0.6) {
      p.y = top.top - 2;
      p.rest = rand(6, 20);
    } else if (p.y >= h - 3 && p.vy > 0) {
      p.y = h - rand(1.5, 4);
      p.rest = rand(15, 35);
      p.ground = true;
    }
    return p.y < h + 20 && p.x < w + 20 && p.x > -0.3 * w;
  }

  protected override stir(p: Petal, dt: number) {
    const f = this.near(p.x, p.y, 70);
    if (!f) return true;
    if (p.rest > 0) {
      p.rest = 0;
      p.ground = false;
      p.y -= 3;
    }
    p.vx += (f.nx * 600 + this.pointer.vx * 1.2) * f.k * dt;
    p.vy += (f.ny * 400 + this.pointer.vy * 0.8) * f.k * dt;
    p.spin += (p.spin < 0 ? -1 : 1) * f.k * 6 * dt;
    p.flipSpeed = Math.min(8, p.flipSpeed + f.k * 6 * dt);
    return true;
  }

  protected paint(g: CanvasRenderingContext2D, p: Petal) {
    const turn = Math.cos(p.flip);
    const b = p.burn;
    const seen = 0.85 * smooth(0, 0.6, p.age) * (p.ground ? clamp(p.rest / 1.5) : 1);
    // A burning petal curls and shrinks.
    const size = p.size * (b > 0 ? 1 - 0.3 * Math.min(1, b) : 1);
    const half = size / 2;
    g.save();
    g.translate(p.x, p.y);
    g.rotate(p.rot);
    // Lying on a surface it is seen at a low angle: flattened.
    g.scale(1, p.rest > 0 ? 0.4 : Math.max(0.08, Math.abs(turn)));
    if (b >= 1) {
      g.globalAlpha = 0.75 * (2 - b);
      g.drawImage(this.ash, -half, -half, size, size);
    } else {
      g.globalAlpha = seen * (1 - b);
      g.drawImage(turn >= 0 ? this.front : this.back, -half, -half, size, size);
      if (b > 0) {
        g.globalAlpha = seen * b;
        g.drawImage(this.charred, -half, -half, size, size);
      }
    }
    g.restore();
    if (b > 0 && b < 1) {
      g.globalCompositeOperation = "lighter";
      g.globalAlpha = Math.sin(Math.PI * b) * 0.9;
      const r = size * 0.9;
      g.drawImage(this.ember, p.x - r, p.y - r, r * 2, r * 2);
      g.globalCompositeOperation = "source-over";
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Ocean: the window is under water. Light comes down from the surface in slow rays with caustics
// rippling near the top (a shader strip, renderer.ts), and bubbles rise all the time from a few
// vents along the bottom, wobbling more the bigger they are. Bubbles that touch merge (volume is
// kept), collect under the bottom edge of a button or an icon, slide along it and escape round the
// end, and burst with a small ring at the top. The cursor moves the water: bubbles are carried
// along by it and flow round it rather than popping.

type Bubble = {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  phase: number;
  age: number;
  /** Caught under a surface: the side it slides out by (-1, 1), or 0 while free. */
  under: number;
  /** The bottom edge it is caught under. */
  ceiling: number;
  /** Seconds since it reached the surface and burst; -1 while whole. */
  burst: number;
  gone: boolean;
};

class OceanSim extends Sim<Bubble> {
  override readonly wantsSurfaces = true;
  protected override constant = true;
  protected override cap = 500;
  protected override layer = tryLayer(LAYERS.ocean);
  private vents = Array.from({ length: 5 }, () => ({ x: Math.random(), drift: rand(-0.01, 0.01) }));
  private bubble = sprite(64, (g, s) => {
    const c = s / 2;
    const r = c * 0.94;
    const shell = g.createRadialGradient(c, c, 0, c, c, r);
    shell.addColorStop(0, "rgba(255,255,255,0.03)");
    shell.addColorStop(0.72, rgba(this.accent, 0.1));
    shell.addColorStop(0.9, "rgba(225,250,255,0.6)");
    shell.addColorStop(1, "rgba(225,250,255,0)");
    g.fillStyle = shell;
    g.fillRect(0, 0, s, s);
    const hx = c - r * 0.38;
    const hy = c - r * 0.38;
    const spec = g.createRadialGradient(hx, hy, 0, hx, hy, r * 0.32);
    spec.addColorStop(0, "rgba(255,255,255,0.95)");
    spec.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = spec;
    g.fillRect(0, 0, s, s);
  });

  protected rate(boost: number) {
    return 4 + 22 * boost;
  }

  protected spawn(w: number, h: number): Bubble {
    // Most come up in streams from the vents, some from anywhere.
    const vent = this.vents[Math.floor(Math.random() * this.vents.length)]!;
    const x = Math.random() < 0.7 ? vent.x * w + gaussian() * 6 : rand(0, w);
    const r = this.vary(1.6, 3.6) * (Math.random() < 0.18 ? 2.2 : 1) * this.sizeK;
    return {
      x,
      y: h + r,
      r,
      vx: 0,
      vy: 0,
      phase: rand(0, TAU),
      age: 0,
      under: 0,
      ceiling: 0,
      burst: -1,
      gone: false,
    };
  }

  /** A surface whose bottom edge a rising bubble at x crosses between y0 and y1 (y1 < y0). */
  private bottomEdge(x: number, y0: number, y1: number) {
    for (const s of this.surfaces) {
      if (x > s.left + 2 && x < s.right - 2 && y0 > s.bottom && y1 <= s.bottom) return s;
    }
    return null;
  }

  protected update(p: Bubble, dt: number) {
    p.age += dt;
    if (p.burst >= 0) {
      p.burst += dt;
      return p.burst < 0.35;
    }
    const s = this.sizeK;
    if (p.under) {
      // Pressed up under an edge: it slides along to the nearer end and escapes round it.
      p.y = p.ceiling + p.r;
      p.vx += (p.under * 40 - p.vx) * Math.min(1, 3 * dt);
      p.x += p.vx * dt;
      if (
        !this.surfaces.some(
          (q) => p.x > q.left && p.x < q.right && Math.abs(q.bottom - p.ceiling) < 1,
        )
      ) {
        p.under = 0;
        p.vy = 10;
      }
      return true;
    }
    // Rises at a speed that grows with size, wobbling side to side more the bigger it is.
    const rise = (28 + 10 * (p.r / s)) * Math.sqrt(s);
    p.vy += (rise - p.vy) * Math.min(1, 2 * dt);
    p.vx *= 1 - Math.min(1, 1.5 * dt);
    p.r *= 1 + 0.02 * dt;
    const y0 = p.y;
    p.y -= p.vy * dt;
    p.x += (Math.sin(p.age * (2.2 + 4 / p.r) + p.phase) * p.r * 5 + p.vx) * dt;
    const edge = this.bottomEdge(p.x, y0, p.y);
    if (edge && Math.random() < 0.8) {
      p.under = p.x - edge.left < edge.right - p.x ? -1 : 1;
      p.ceiling = edge.bottom;
      p.y = edge.bottom + p.r;
      p.vx = 0;
    }
    if (p.y - p.r <= 0) {
      p.burst = 0;
      p.y = p.r * 0.5;
    }
    return true;
  }

  protected override stir(p: Bubble, dt: number) {
    if (p.burst >= 0) return true;
    const f = this.near(p.x, p.y, p.r + 50);
    if (!f) return true;
    // The water moves with the cursor and parts around it.
    const c = this.pointer;
    p.vx += (c.vx * 2 + f.nx * 260) * f.k * dt;
    p.vy += (-c.vy * 2 - f.ny * 260) * f.k * dt;
    p.x += f.nx * 40 * f.k * dt;
    if (p.under && f.k > 0.3) p.under = 0;
    return true;
  }

  /** Bubbles that touch become one. */
  private merge() {
    const cell = Math.max(24, 30 * this.sizeK);
    const grid = new Map<number, Bubble[]>();
    for (const p of this.items) {
      if (p.burst >= 0) continue;
      const cx = Math.floor(p.x / cell);
      const cy = Math.floor(p.y / cell);
      for (let oy = -1; oy <= 1 && !p.gone; oy++) {
        for (let ox = -1; ox <= 1 && !p.gone; ox++) {
          for (const q of grid.get((cx + ox) * 4096 + cy + oy) ?? []) {
            if (q.gone || p.gone) continue;
            if (Math.hypot(p.x - q.x, p.y - q.y) > (p.r + q.r) * 0.85) continue;
            const [keep, lose] = p.r >= q.r ? [p, q] : [q, p];
            const v1 = keep.r ** 3;
            const v2 = lose.r ** 3;
            const k = v2 / (v1 + v2);
            keep.x += (lose.x - keep.x) * k;
            if (!keep.under) keep.y += (lose.y - keep.y) * k;
            keep.r = Math.min(Math.cbrt(v1 + v2), 14 * this.sizeK);
            lose.gone = true;
          }
        }
      }
      if (p.gone) continue;
      const key = cx * 4096 + cy;
      const list = grid.get(key);
      if (list) list.push(p);
      else grid.set(key, [p]);
    }
    compact(this.items, (p) => !p.gone);
  }

  override step(dt: number, boost: number, w: number, h: number) {
    for (const v of this.vents) {
      v.x += v.drift * dt;
      if (v.x < 0.03 || v.x > 0.97) v.drift = -v.drift;
    }
    super.step(dt, boost, w, h);
    this.merge();
  }

  override draw(g: CanvasRenderingContext2D, w: number, h: number, boost: number) {
    if (this.layer) {
      const strip = Math.min(h, 640);
      this.layer.render(w, strip, 0.5, {
        time: this.clock,
        intensity: boost,
        accent: this.accent01,
        pointer: this.layerPointer(0),
        tune: this.layerTune(),
      });
      g.globalAlpha = 1;
      g.globalCompositeOperation = "lighter";
      g.drawImage(this.layer.canvas, 0, 0, w, strip);
      g.globalCompositeOperation = "source-over";
    }
    super.draw(g, w, h, boost);
  }

  protected paint(g: CanvasRenderingContext2D, p: Bubble) {
    if (p.burst >= 0) {
      // A ring spreading where it broke the surface.
      const u = p.burst / 0.35;
      g.globalAlpha = 0.5 * (1 - u);
      g.strokeStyle = "rgb(225,250,255)";
      g.lineWidth = 1;
      g.beginPath();
      g.ellipse(p.x, p.y, p.r * (1 + 3 * u), p.r * (0.4 + 1.2 * u), 0, 0, TAU);
      g.stroke();
      return;
    }
    const wobble = 1 + Math.sin(p.age * 9 + p.phase) * 0.06 * Math.min(2, p.r / (3 * this.sizeK));
    // Pressed under an edge it flattens a little.
    const squash = p.under ? 0.82 : 1;
    g.globalAlpha = 0.8 * smooth(0, 0.3, p.age);
    const rx = (p.r * wobble) / squash;
    const ry = (p.r / wobble) * squash;
    g.drawImage(this.bubble, p.x - rx, p.y - ry, rx * 2, ry * 2);
  }
}

// ---------------------------------------------------------------------------------------------
// Storm: the rain windshield in a gale. Rain hits the glass harder and the wind drives running drops
// sideways across it, while sheets of slanted rain lash past behind; the slant swings with the gusts.
// Lightning: calm, a distant flicker lights the clouds now and then; in an event, bolts fork down
// behind the glass (a midpoint-displaced channel with branches, two or three return strokes), the
// whole window lights up, and every drop and streak of rain catches the flash. The cursor moves the
// water on the glass as in Rain.

type Streak = {
  vx: number;
  x: number;
  y: number;
  len: number;
  speed: number;
  alpha: number;
  depth: number;
};
type Bolt = { paths: { pts: number[]; width: number }[]; age: number; strokes: number[] };

/** A jagged channel from (x0, y0) to (x1, y1), as a flat [x, y, x, y, …] list. */
function channel(x0: number, y0: number, x1: number, y1: number, rough: number) {
  let pts = [x0, y0, x1, y1];
  for (let level = 0; level < 7; level++) {
    const next: number[] = [];
    for (let i = 0; i + 2 < pts.length; i += 2) {
      const ax = pts[i]!;
      const ay = pts[i + 1]!;
      const bx = pts[i + 2]!;
      const by = pts[i + 3]!;
      const len = Math.hypot(bx - ax, by - ay);
      const off = gaussian() * len * rough;
      next.push(
        ax,
        ay,
        (ax + bx) / 2 + ((by - ay) / len) * off,
        (ay + by) / 2 - ((bx - ax) / len) * off,
      );
    }
    next.push(pts[pts.length - 2]!, pts[pts.length - 1]!);
    pts = next;
  }
  return pts;
}

class StormSim extends RainSim {
  private streaks: Streak[] = [];
  private gusts: (Touch & { age: number })[] = [];

  override touch(t: Touch, dt: number) {
    if (t.kind === "wind" && (t.vx || t.vy)) {
      // Sample sustained wind at tenths of a second, so a fast display doesn't
      // displace all four travelling gusts before any can leave the cursor.
      const last = this.gusts.at(-1);
      if (
        !last ||
        last.age >= 0.095 ||
        Math.hypot(last.x - t.x, last.y - t.y) > t.reach * 0.5 ||
        last.vx * t.vx + last.vy * t.vy < 0
      ) {
        if (this.gusts.length === 4) this.gusts.shift();
        this.gusts.push({ ...t, age: 0 });
      }
    }
    return super.touch(t, dt);
  }
  private bolts: Bolt[] = [];
  private flashLight = 0;
  /** Where the last light came from, across the window (0..1). */
  private flashAt = 0.5;
  private nextFlicker = rand(6, 16);
  private glint = glow([235, 240, 255], 32, 0.25);

  protected override rate(boost: number) {
    return 10 + 40 * boost;
  }

  private bolt(w: number, h: number) {
    const x0 = rand(0.1, 0.9) * w;
    const x1 = x0 + rand(-0.25, 0.25) * w;
    const y1 = rand(0.5, 0.95) * h;
    const main = channel(x0, -20, x1, y1, 0.2);
    const paths = [{ pts: main, width: 1 }];
    const forks = Math.floor(rand(2, 5));
    for (let i = 0; i < forks; i++) {
      const at = Math.floor(rand(0.1, 0.7) * (main.length / 2)) * 2;
      const sx = main[at]!;
      const sy = main[at + 1]!;
      const angle = Math.atan2(y1 - sy, x1 - sx) + (Math.random() < 0.5 ? -1 : 1) * rand(0.4, 1);
      const len = (y1 + 20) * rand(0.15, 0.4);
      paths.push({
        pts: channel(sx, sy, sx + Math.cos(angle) * len, sy + Math.sin(angle) * len, 0.24),
        width: 0.45,
      });
    }
    // Return strokes: the channel flares two or three times within a fraction of a second.
    const strokes = [0];
    for (let i = Math.floor(rand(1, 3.5)); i > 0; i--)
      strokes.push(strokes.at(-1)! + rand(0.05, 0.12));
    this.bolts.push({ paths, age: 0, strokes });
    this.flashAt = x1 / w;
  }

  /** Light of a bolt at its age: each stroke a sharp spike that dies in ~60 ms. */
  private boltLight(b: Bolt) {
    let v = 0;
    for (const s of b.strokes) if (b.age >= s) v = Math.max(v, Math.exp(-(b.age - s) * 28));
    return v;
  }

  override step(dt: number, boost: number, w: number, h: number) {
    // The wind on the glass swings with the gusts.
    const dir = this.tune.wind < -15 ? -1 : 1;
    const t = this.clock;
    const gust = 0.5 + 0.3 * Math.sin(t * 0.31) + 0.2 * Math.sin(t * 1.13 + 1.7);
    this.slant = dir * (0.12 + 0.3 * gust + 0.2 * boost);
    super.step(dt, boost, w, h);
    const motion = (dt * this.tune.speed) / 100;
    // Rain behind the glass.
    const n = Math.floor((30 + 150 * boost) * this.amountK * dt + Math.random());
    for (let i = 0; i < n && this.streaks.length < 700; i++) {
      const depth = rand(0.2, 1);
      const len = this.vary(18, 46) * this.sizeK * (0.5 + 0.5 * depth);
      const speed = this.vary(900, 1400) * (0.6 + 0.4 * depth);
      this.streaks.push({
        x: rand(-0.4 * w, 1.4 * w),
        y: -len,
        len,
        speed,
        vx: speed * this.slant * 1.6,
        alpha: rand(0.4, 1) * (0.06 + 0.07 * boost) * (0.5 + 0.5 * depth),
        depth,
      });
    }
    const lean = this.slant * 1.6;
    compact(this.gusts, (g) => {
      g.age += dt;
      g.x += 0.5 * g.vx * dt;
      g.y += 0.5 * g.vy * dt;
      return g.age < 0.4;
    });
    this.streaks = this.streaks.filter((s) => {
      let ux = 0;
      for (const g of this.gusts)
        ux += g.vx * g.strength * reachOf(g, s.x, s.y) * (1 - g.age / 0.4);
      s.vx += (s.speed * lean + ux - s.vx) * (1 - Math.exp(-dt / (0.15 + 0.45 * s.depth)));
      s.y += s.speed * motion;
      s.x += s.vx * motion;
      return s.y - s.len < h;
    });
    // Lightning.
    this.flashLight *= Math.exp(-dt * 7);
    this.nextFlicker -= dt;
    if (this.nextFlicker <= 0) {
      this.nextFlicker = rand(8, 26) / (1 + 3 * boost);
      this.flashLight = Math.max(this.flashLight, rand(0.25, 0.5));
      this.flashAt = rand(0, 1);
    }
    if (boost > 0.25 && Math.random() < dt * 0.35 * boost && this.bolts.length < 2) this.bolt(w, h);
    for (const b of this.bolts) {
      b.age += dt;
      this.flashLight = Math.max(this.flashLight, this.boltLight(b));
    }
    this.bolts = this.bolts.filter((b) => b.age < b.strokes.at(-1)! + 0.25);
  }

  override busy() {
    return true;
  }

  override draw(g: CanvasRenderingContext2D, w: number, h: number, boost: number) {
    const f = this.flashLight;
    if (f > 0.01) {
      // The clouds light up from where the flash is.
      const cx = this.flashAt * w;
      const sky = g.createRadialGradient(cx, -h * 0.15, 0, cx, -h * 0.15, h * 1.3);
      sky.addColorStop(0, `rgba(215,222,255,${0.22 * f})`);
      sky.addColorStop(0.5, `rgba(190,200,245,${0.08 * f})`);
      sky.addColorStop(1, "rgba(190,200,245,0)");
      g.globalAlpha = 1;
      g.fillStyle = sky;
      g.fillRect(0, 0, w, h);
    }
    // Rain behind the glass, brighter as it catches the flash.
    g.strokeStyle = "rgb(200,210,240)";
    g.lineCap = "round";
    for (const s of this.streaks) {
      const lean = s.vx / s.speed;
      g.globalAlpha = Math.min(1, (s.alpha * (1 + 5 * f)) / Math.sqrt(1 + lean * lean));
      g.lineWidth = (0.6 + 0.8 * s.depth) * this.sizeK;
      g.beginPath();
      g.moveTo(s.x, s.y);
      g.lineTo(s.x - s.len * lean, s.y - s.len);
      g.stroke();
    }
    g.globalCompositeOperation = "lighter";
    for (const b of this.bolts) {
      const v = this.boltLight(b);
      if (v < 0.02) continue;
      for (const path of b.paths) {
        for (const [width, alpha, color] of [
          [16, 0.07, "rgb(170,180,255)"],
          [5, 0.28, "rgb(205,212,255)"],
          [1.6, 0.95, "rgb(255,255,255)"],
        ] as const) {
          g.globalAlpha = alpha * v;
          g.strokeStyle = color;
          g.lineWidth = width * path.width * this.sizeK;
          g.lineJoin = "round";
          g.beginPath();
          g.moveTo(path.pts[0]!, path.pts[1]!);
          for (let i = 2; i < path.pts.length; i += 2) g.lineTo(path.pts[i]!, path.pts[i + 1]!);
          g.stroke();
        }
      }
    }
    g.globalCompositeOperation = "source-over";
    super.draw(g, w, h, boost);
    if (f > 0.05) {
      // Every drop on the glass catches the flash.
      g.globalCompositeOperation = "lighter";
      for (const p of this.items) {
        if (p.r < 1.2) continue;
        g.globalAlpha = Math.min(1, 0.7 * f);
        const r = p.r * 1.3;
        g.drawImage(this.glint, p.x - r, p.y - r, r * 2, r * 2);
      }
      g.globalCompositeOperation = "source-over";
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Night sky: the window looks through to a dark sky between the buttons. Faint stars of different
// colour temperatures twinkle (scintillation: a quick flicker on a slow swell). Shooting stars cross
// it every few seconds: bright ones leave a glowing train that lingers and drifts in the upper winds,
// and the odd fireball flares and breaks up at the end. An event is a meteor shower: every meteor
// streams out of one radiant above the window, short near it and long far from it, as in a real
// shower. Now and then a satellite glides slowly across and fades as it enters Earth's shadow. The
// cursor traces constellations: stars near it brighten and join their nearest neighbours with faint
// lines that fade after it moves on. Stars and meteors pass behind the buttons and icons.

type Meteor = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  len: number;
  age: number;
  life: number;
  /** 0..1, how bright; a fireball is over 1. */
  bright: number;
  color: RGB;
  /** Distance since it last dropped a train point. */
  laid: number;
  spark: boolean;
};

type Star = {
  x: number;
  y: number;
  r: number;
  color: string;
  alpha: number;
  rate: number;
  phase: number;
  /** How lit by the cursor (fades after it leaves). */
  lit: number;
  near: [number, number];
};

type Glow = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
};
type Satellite = { x: number; y: number; vx: number; vy: number; age: number; shadow: number };

class NightSkySim extends Sim<Meteor> {
  override readonly wantsSurfaces = true;
  override idleFps = 30;
  protected override constant = true;
  private head = glow([255, 244, 220], 32, 0.2);
  private haze = glow([200, 255, 220], 48, 0.05);
  private stars: Star[] = [];
  private starsFor = "";
  private train: Glow[] = [];
  private radiant: { x: number; y: number } | null = null;
  private satellite: Satellite | null = null;
  private nextSatellite = rand(25, 70);

  protected rate(boost: number) {
    return 1 / 9 + 2.2 * boost;
  }

  private makeStars(w: number, h: number) {
    const count = Math.round(
      clamp((w * h) / 6500, 40, 320) * clamp(this.tune.amount / 100, 0.3, 2),
    );
    this.stars = Array.from({ length: count }, () => {
      const [r, g, b] = blackbody(rand(3200, 11000));
      const big = Math.random() < 0.06;
      return {
        x: rand(0, w),
        y: rand(0, h),
        r: (big ? rand(1.3, 1.9) : rand(0.5, 1.1)) * this.sizeK,
        color: `rgb(${r},${g},${b})`,
        alpha: big ? rand(0.7, 1) : rand(0.28, 0.7),
        rate: rand(1.5, 5),
        phase: rand(0, TAU),
        lit: 0,
        near: [0, 0] as [number, number],
      };
    });
    // Each star's two nearest neighbours, for the constellation lines.
    this.stars.forEach((s, i) => {
      let a = -1;
      let b = -1;
      let da = Infinity;
      let db = Infinity;
      this.stars.forEach((o, j) => {
        if (j === i) return;
        const d = (o.x - s.x) ** 2 + (o.y - s.y) ** 2;
        if (d < da) {
          b = a;
          db = da;
          a = j;
          da = d;
        } else if (d < db) {
          b = j;
          db = d;
        }
      });
      s.near = [a, b];
    });
  }

  protected spawn(w: number, h: number, boost: number): Meteor {
    const fireball = Math.random() < 0.07;
    const bright = fireball ? rand(1.3, 1.8) : Math.random() ** 1.6;
    const color: RGB = fireball
      ? Math.random() < 0.5
        ? [150, 255, 180]
        : [255, 196, 140]
      : [255, 248, 232];
    let x = rand(0.05, 0.95) * w;
    let y = rand(0, 0.55) * h;
    let angle: number;
    let len: number;
    const speed = this.vary(650, 1100);
    if (this.radiant && Math.random() < 0.85 * Math.min(1, boost * 2)) {
      // A shower meteor: it flies straight out of the radiant.
      const R = this.radiant;
      angle = Math.atan2(y - R.y, x - R.x);
      const far = Math.hypot(x - R.x, y - R.y);
      len = Math.min(260, far * 0.3) * this.sizeK;
      x += Math.cos(angle) * 20;
      y += Math.sin(angle) * 20;
    } else {
      angle = rand(0.3, 0.75) + (Math.random() < 0.5 ? 0 : Math.PI - 1.05);
      len = this.vary(90, 220) * this.sizeK;
    }
    return {
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      len: len * (0.6 + 0.4 * Math.min(bright, 1)),
      age: 0,
      life: rand(0.45, 1.1) * (fireball ? 1.4 : 1),
      bright,
      color,
      laid: 0,
      spark: false,
    };
  }

  override step(dt: number, boost: number, w: number, h: number) {
    const key = `${Math.round(w)}x${Math.round(h)}:${this.tune.amount}:${this.tune.size}`;
    if (key !== this.starsFor) {
      this.starsFor = key;
      this.makeStars(w, h);
    }
    if (boost > 0.05 && !this.radiant)
      this.radiant = { x: rand(0.15, 0.85) * w, y: -rand(0.1, 0.4) * h };
    if (boost <= 0) this.radiant = null;
    super.step(dt, boost, w, h);
    const motion = (dt * this.tune.speed) / 100;
    this.train = this.train.filter((q) => {
      q.age += motion;
      q.x += q.vx * motion;
      q.y += q.vy * motion;
      q.size += 3 * motion;
      return q.age < q.life;
    });
    // A satellite now and then.
    this.nextSatellite -= dt;
    if (this.nextSatellite <= 0 && !this.satellite) {
      this.nextSatellite = rand(40, 100);
      const left = Math.random() < 0.5;
      const speed = rand(22, 40);
      const angle = rand(-0.35, 0.35);
      this.satellite = {
        x: left ? -10 : w + 10,
        y: rand(0.05, 0.6) * h,
        vx: Math.cos(angle) * speed * (left ? 1 : -1),
        vy: Math.sin(angle) * speed,
        age: 0,
        shadow: rand(10, 30),
      };
    }
    const sat = this.satellite;
    if (sat) {
      sat.age += motion;
      sat.x += sat.vx * motion;
      sat.y += sat.vy * motion;
      if (sat.age > sat.shadow + 3 || sat.x < -20 || sat.x > w + 20) this.satellite = null;
    }
    // The cursor lights the stars near it.
    const c = this.pointer;
    const fresh = this.stepTime - c.seen < 1200;
    for (const s of this.stars) {
      const d = Math.hypot(s.x - c.x, s.y - c.y);
      const target = fresh ? smooth(150, 40, d) : 0;
      s.lit += (target - s.lit) * Math.min(1, (target > s.lit ? 6 : 0.7) * dt);
    }
  }

  /** The sky is far beyond the glass: powers do not reach it. */
  override touch() {
    return 0;
  }

  /** A meteor is far above the glass: the cursor does not touch it. */
  protected override stir() {
    return true;
  }

  protected update(p: Meteor, dt: number) {
    p.age += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    const u = p.age / p.life;
    // Bright ones leave a glowing train behind them.
    p.laid += Math.hypot(p.vx, p.vy) * dt;
    if (p.bright > 0.55 && p.laid > 4 && this.train.length < 900) {
      p.laid = 0;
      this.train.push({
        x: p.x,
        y: p.y,
        vx: rand(-4, 6),
        vy: rand(-3, 2),
        age: 0,
        life: rand(1.2, 2.6) * p.bright,
        size: 9 * this.sizeK,
      });
    }
    // A fireball breaks up at the end.
    if (p.bright > 1 && u > 0.82 && !p.spark) {
      p.spark = true;
      for (let i = 0; i < 5; i++) {
        this.born.push({
          ...p,
          vx: p.vx * rand(0.7, 1) + rand(-60, 60),
          vy: p.vy * rand(0.7, 1) + rand(-60, 60),
          len: p.len * 0.15,
          age: 0,
          life: rand(0.15, 0.35),
          bright: 0.5,
          spark: true,
        });
      }
    }
    return p.age < p.life;
  }

  override draw(g: CanvasRenderingContext2D, w: number, h: number, boost: number) {
    const t = this.clock;
    // Constellation lines first, under the stars.
    g.lineWidth = 0.8;
    g.strokeStyle = "rgb(200,215,255)";
    for (const s of this.stars) {
      if (s.lit < 0.03) continue;
      for (const j of s.near) {
        const o = this.stars[j];
        if (!o || o.lit < 0.03) continue;
        g.globalAlpha = 0.35 * Math.min(s.lit, o.lit);
        g.beginPath();
        g.moveTo(s.x, s.y);
        g.lineTo(o.x, o.y);
        g.stroke();
      }
    }
    for (const s of this.stars) {
      const twinkle =
        0.7 + 0.2 * Math.sin(t * 0.7 + s.phase) + 0.15 * Math.sin(t * s.rate * 4.3 + s.phase * 3);
      g.globalAlpha = clamp(s.alpha * twinkle + 0.6 * s.lit);
      g.fillStyle = s.color;
      const r = s.r * (1 + 0.6 * s.lit);
      g.beginPath();
      g.arc(s.x, s.y, r, 0, TAU);
      g.fill();
      if (s.r > 1.2 || s.lit > 0.3) {
        g.globalAlpha = 0.25 * (s.alpha + s.lit);
        g.drawImage(this.head, s.x - r * 4, s.y - r * 4, r * 8, r * 8);
      }
    }
    g.globalCompositeOperation = "lighter";
    for (const q of this.train) {
      const a = Math.sin(Math.PI * Math.min(1, q.age / q.life + 0.15)) * 0.12;
      g.globalAlpha = a;
      g.drawImage(this.haze, q.x - q.size, q.y - q.size, q.size * 2, q.size * 2);
    }
    g.globalCompositeOperation = "source-over";
    const sat = this.satellite;
    if (sat) {
      g.globalAlpha = 0.7 * smooth(0, 2, sat.age) * smooth(sat.shadow + 3, sat.shadow, sat.age);
      g.fillStyle = "rgb(255,250,240)";
      g.beginPath();
      g.arc(sat.x, sat.y, 1.2 * this.sizeK, 0, TAU);
      g.fill();
    }
    super.draw(g, w, h, boost);
    // The sky is behind the UI: buttons and icons cover it.
    g.globalCompositeOperation = "destination-out";
    g.globalAlpha = 0.92;
    g.fillStyle = "#000";
    for (const s of this.surfaces) g.fillRect(s.left, s.top, s.width, s.height);
    g.globalCompositeOperation = "source-over";
  }

  protected paint(g: CanvasRenderingContext2D, p: Meteor) {
    const u = p.age / p.life;
    // A meteor brightens as it burns deeper, peaks late, then goes out; a fireball flares at the end.
    let a = Math.sin(Math.PI * u ** 0.75) * Math.min(1, 0.6 + 0.4 * p.bright);
    if (p.bright > 1 && u > 0.75) a *= 1 + 1.5 * Math.sin(((u - 0.75) / 0.25) * Math.PI);
    const speed = Math.hypot(p.vx, p.vy);
    const len = p.len * smooth(0, 0.3, u);
    const tx = p.x - (p.vx / speed) * len;
    const ty = p.y - (p.vy / speed) * len;
    const tail = g.createLinearGradient(p.x, p.y, tx, ty);
    tail.addColorStop(0, rgba(p.color, Math.min(1, 0.9 * a)));
    tail.addColorStop(0.3, rgba(this.accent, 0.3 * Math.min(1, a)));
    tail.addColorStop(1, "rgba(255,255,255,0)");
    g.globalAlpha = 1;
    g.strokeStyle = tail;
    g.lineWidth = (p.bright > 1 ? 2.8 : 1.8) * this.sizeK;
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(p.x, p.y);
    g.lineTo(tx, ty);
    g.stroke();
    g.globalAlpha = Math.min(1, a);
    const r = (p.bright > 1 ? 11 : 6.5) * this.sizeK * Math.min(1.6, a);
    g.drawImage(this.head, p.x - r, p.y - r, r * 2, r * 2);
  }
}

// ---------------------------------------------------------------------------------------------
// Desert: wind across sand, all the time. Fine dust rides the wind through the window in streaks,
// and coarser grains move the way real sand does, by saltation: lifted off a pile, they fly in low
// ballistic arcs downwind, land, and either stay or bounce on and splash others loose. Sand settles
// on the tops of buttons and icons and in a drift along the bottom of the window, at its angle of
// repose; gusts strip grains off the piles and carry them on, so the piles creep downwind. An event
// is a dust storm: the wind rises, a warm haze closes in from the windward side and clouds of dust
// roll through. The cursor is a hand through the sand: it scatters the piles and drags the dust.

type Grain = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
  /** A coarse grain in saltation (gravity, landing, bouncing); otherwise fine dust on the wind. */
  hop: boolean;
  bounces: number;
};

type Puff = { x: number; y: number; r: number; vx: number; alpha: number; age: number };

const SAND: RGB = [232, 196, 146];
/** Three shades of grain, light to dark, so falling sand reads as sand and not as dust. */
const GRAINS = ["rgb(242,214,168)", "rgb(214,174,120)", "rgb(170,128,82)"];

/** Speckle of single grains laid over a sand pile. */
function sandGrain() {
  return sprite(48, (g, s) => {
    const tones = ["rgba(255,238,206,0.55)", "rgba(150,108,66,0.5)", "rgba(196,156,104,0.45)"];
    for (let i = 0; i < 300; i++) {
      g.fillStyle = tones[i % 3]!;
      g.fillRect(Math.floor(Math.random() * s), Math.floor(Math.random() * s), 1, 1);
    }
  });
}

class DesertSim extends Sim<Grain> {
  override readonly wantsSurfaces = true;
  protected override constant = true;
  protected override cap = 1300;
  private drifts = new Drifts(
    {
      // About 33°, sand's angle of repose, over a 4 px column.
      slope: 2.4,
      groundSlope: 2.6,
      melt: 0.05,
      groundMelt: 0.03,
      top: "rgba(240,212,164,0.97)",
      base: "rgba(190,144,92,0.95)",
      // Sand runs off an edge in a thin trickle, grain by grain.
      spillAt: 0.35,
      grain: sandGrain(),
    },
    (x, y, amount, side) => {
      for (let i = clamp(Math.round(amount / 0.3), 1, 24); i > 0; i--) {
        this.loose(
          x + side * rand(0, 3),
          y + rand(-1, 1),
          side ? side * rand(8, 45) : rand(-30, 30),
          side ? rand(-10, 25) : -rand(20, 90),
        );
      }
    },
    (x, y, vx, vy) => this.loose(x, y, vx * 1.4, Math.min(vy, -rand(60, 160))),
  );
  private puffs: Puff[] = [];
  private dust = glow([214, 170, 118], 64, 0.02);
  private gustAge = 0;
  private gustLength = 0;
  private gustPower = 0;
  private nextGust = rand(2, 6);
  private gust = 0;

  private get dir() {
    return this.tune.wind < -15 ? -1 : 1;
  }

  /** Wind along `dir`, px/s: a breeze that gusts, a gale in an event. */
  private windSpeed(boost: number) {
    const set = 40 + 1.2 * Math.abs(this.tune.wind);
    return (set + 180 * boost + this.gust) * (0.85 + 0.15 * Math.sin(this.clock * 0.4));
  }

  /** The desert does its own wind (windSpeed), with the setting in it. */
  protected override windCarries() {
    return false;
  }

  /** A coarse grain set flying at (x, y). */
  private loose(x: number, y: number, vx: number, vy: number) {
    if (this.items.length + this.born.length >= this.cap) return;
    this.born.push({
      x,
      y: y - 1,
      vx,
      vy,
      size: this.vary(1.1, 2) * this.sizeK,
      alpha: rand(0.55, 0.85),
      phase: rand(0, TAU),
      hop: true,
      bounces: 0,
    });
  }

  protected rate(boost: number) {
    return 14 + 110 * boost;
  }

  protected spawn(w: number, h: number, boost: number): Grain {
    const wind = this.windSpeed(boost) * this.dir;
    if (Math.random() < 0.5) {
      // Coarse sand blown in over the top or from the windward side, landing in arcs.
      const top = Math.random() < 0.6;
      return {
        x: top ? rand(-0.2, 1) * w : this.dir > 0 ? -10 : w + 10,
        y: top ? -5 : rand(0.1, 0.8) * h,
        vx: wind * rand(0.4, 0.9),
        vy: rand(0, 50),
        size: this.vary(1.1, 2) * this.sizeK,
        alpha: rand(0.55, 0.85),
        phase: rand(0, TAU),
        hop: true,
        bounces: 0,
      };
    }
    // Fine dust blows in from the windward side.
    return {
      x: this.dir > 0 ? rand(-30, 0) : w + rand(0, 30),
      y: rand(0, h),
      vx: wind * rand(0.7, 1.2),
      vy: rand(-12, 12),
      size: this.vary(0.6, 1.4) * this.sizeK,
      alpha: rand(0.16, 0.38),
      phase: rand(0, TAU),
      hop: false,
      bounces: 0,
    };
  }

  override step(dt: number, boost: number, w: number, h: number) {
    // Gusts: a swell and fall every few seconds.
    this.nextGust -= dt;
    if (this.nextGust <= 0) {
      this.nextGust = rand(4, 12) / (1 + boost);
      this.gustAge = 0;
      this.gustLength = rand(2, 5);
      this.gustPower = rand(80, 220) * (1 + boost);
    }
    this.gustAge += dt;
    const u = this.gustAge / Math.max(this.gustLength, 0.01);
    this.gust = u < 1 ? this.gustPower * Math.sin(Math.PI * u) ** 2 : 0;
    this.drifts.sync(this.surfaces, w, h);
    const motion = (dt * this.tune.speed) / 100;
    const wind = this.windSpeed(boost);
    // Wind strong enough strips grains off the piles: they fly on downwind.
    const strip = Math.max(0, wind - 140) / 160;
    const piles = [...this.drifts.caps.values()];
    if (this.drifts.ground) piles.push(this.drifts.ground);
    for (const c of piles) {
      if (Math.random() > strip * dt * (c === this.drifts.ground ? 2 : 0.6) * this.amountK)
        continue;
      const i = Math.floor(Math.random() * c.heights.length);
      if (c.heights[i]! < 0.6) continue;
      const x = c.left + (i + 0.5) * COLUMN;
      const got = this.drifts.take(c, x, 0.8 * this.sizeK);
      if (got > 0)
        this.loose(x, c.top - c.heights[i]!, this.dir * wind * rand(0.2, 0.5), -rand(70, 170));
    }
    super.step(dt, boost, w, h);
    this.drifts.step(motion, this.pointer, this.stepTime);
    // Dust clouds in a storm.
    if (boost > 0.15 && Math.random() < dt * 1.4 * boost && this.puffs.length < 24) {
      this.puffs.push({
        x: this.dir > 0 ? -300 : w + 300,
        y: rand(0.1, 1) * h,
        r: rand(180, 420) * this.sizeK,
        vx: this.dir * wind * rand(0.5, 0.8),
        alpha: rand(0.1, 0.2),
        age: 0,
      });
    }
    this.puffs = this.puffs.filter((f) => {
      f.age += motion;
      f.x += f.vx * motion;
      f.r += 12 * motion;
      return f.vx > 0 ? f.x - f.r < w : f.x + f.r > 0;
    });
  }

  override touch(t: Touch, dt: number) {
    if (t.kind === "water" || t.kind === "ice") return 0;
    if (t.kind === "wind")
      this.drifts.blast(t.x, t.y, t.reach, 30 * t.strength * dt, true, t.vx, t.vy);
    return super.touch(t, dt);
  }

  protected update(p: Grain, dt: number, w: number, h: number, boost: number) {
    const wind = this.windSpeed(boost) * this.dir;
    const before = p.y;
    if (p.hop) {
      // Saltation: dragged toward the wind speed, pulled down, landing in a low arc.
      p.vx += (wind - p.vx) * 1.6 * dt;
      p.vy += 380 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.vy > 0) {
        const ground = this.drifts.ground;
        const cap = this.drifts.capAt(p.x, before, p.y);
        const onGround = ground && p.y >= h - this.drifts.groundAt(p.x);
        const pile = cap ?? (onGround ? ground : null);
        if (pile) {
          if (Math.random() < 0.4 + 0.15 * p.bounces) {
            this.drifts.deposit(pile, p.x, 3 * p.size, (pile === ground ? 44 : 34) * this.sizeK);
            return false;
          }
          // It bounces on, and the impact splashes another grain loose.
          p.bounces++;
          p.y = before;
          p.vy = -Math.abs(p.vy) * rand(0.35, 0.6);
          if (Math.random() < 0.3 && this.drifts.take(pile, p.x, 0.6 * this.sizeK) > 0)
            this.loose(p.x, p.y, p.vx * 0.5, -rand(60, 140));
        }
      }
      return p.y < h + 10 && p.x > -40 && p.x < w + 40;
    }
    // Fine dust: carried with the wind, eddying, and settling slowly where it meets a pile.
    p.vx += (wind * (0.8 + 0.3 * Math.sin(this.clock * 1.7 + p.phase)) - p.vx) * 1.2 * dt;
    p.vy += (Math.sin(p.x * 0.012 + p.phase + this.clock) * 26 - p.vy * 0.6 + 6) * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    const cap = this.drifts.capAt(p.x, before, p.y);
    if (cap && Math.random() < 0.25) {
      this.drifts.deposit(cap, p.x, 0.35 * p.size, 26 * this.sizeK);
      return false;
    }
    return p.y < h + 10 && (p.vx > 0 ? p.x < w + 20 : p.x > -20);
  }

  override draw(g: CanvasRenderingContext2D, w: number, h: number, boost: number) {
    if (boost > 0) {
      // A warm haze closing in from the windward side.
      const from = this.dir > 0 ? 0 : w;
      const haze = g.createLinearGradient(from, 0, w - from, 0);
      haze.addColorStop(0, `rgba(214,164,104,${0.11 * boost})`);
      haze.addColorStop(1, `rgba(214,164,104,${0.035 * boost})`);
      g.globalAlpha = 1;
      g.fillStyle = haze;
      g.fillRect(0, 0, w, h);
    }
    for (const f of this.puffs) {
      g.globalAlpha = f.alpha * Math.min(1, boost * 1.5) * smooth(0, 1.5, f.age);
      g.drawImage(this.dust, f.x - f.r, f.y - f.r * 0.6, f.r * 2, f.r * 1.2);
    }
    g.lineCap = "round";
    g.strokeStyle = rgba(SAND, 1);
    super.draw(g, w, h, boost);
    g.globalAlpha = 1;
    this.drifts.draw(g);
    // Grains in the air, a shade at a time.
    GRAINS.forEach((tone, i) => {
      g.fillStyle = tone;
      for (const p of this.items) {
        if (!p.hop || Math.floor(p.phase) % 3 !== i) continue;
        g.globalAlpha = p.alpha;
        g.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      }
    });
  }

  protected paint(g: CanvasRenderingContext2D, p: Grain) {
    if (p.hop) return;
    g.globalAlpha = p.alpha;
    g.lineWidth = p.size;
    g.beginPath();
    g.moveTo(p.x, p.y);
    g.lineTo(p.x - p.vx * 0.02, p.y - p.vy * 0.02);
    g.stroke();
  }
}

// ---------------------------------------------------------------------------------------------
// Aurora: faint rays hanging from the top edge of the window, slowly shifting; brighter in an event.
// Green over a violet fringe at the very top, as in the hero (oxygen green, nitrogen violet).

class AuroraSim extends Sim<never> {
  override idleFps = 30;
  protected override constant = true;
  /** The curtains as a shader strip along the top; the columns below stand in without WebGL2. */
  protected override layer = tryLayer(LAYERS.aurora);

  override touch() {
    return 0;
  }
  private ray = sprite(64, (g, s) => {
    const down = g.createLinearGradient(0, 0, 0, s);
    down.addColorStop(0, "rgba(176,120,255,0.7)");
    down.addColorStop(0.14, rgba(this.accent, 1));
    down.addColorStop(0.5, rgba(this.accent, 0.35));
    down.addColorStop(1, rgba(this.accent, 0));
    g.fillStyle = down;
    g.fillRect(0, 0, s, s);
    const across = g.createLinearGradient(0, 0, s, 0);
    across.addColorStop(0, "rgba(0,0,0,0)");
    across.addColorStop(0.5, "rgba(0,0,0,1)");
    across.addColorStop(1, "rgba(0,0,0,0)");
    g.globalCompositeOperation = "destination-in";
    g.fillStyle = across;
    g.fillRect(0, 0, s, s);
  });

  protected rate() {
    return 0;
  }
  protected spawn(): never {
    throw new Error("aurora has no particles");
  }
  protected update() {
    return false;
  }
  protected paint() {}

  override draw(g: CanvasRenderingContext2D, w: number, h: number, boost: number) {
    if (this.layer) {
      const strip = Math.min(h, 400);
      this.layer.render(w, strip, 0.5, {
        time: this.clock,
        intensity: boost,
        accent: this.accent01,
        pointer: this.layerPointer(0),
        tune: this.layerTune(),
      });
      g.globalAlpha = 1;
      g.globalCompositeOperation = "lighter";
      g.drawImage(this.layer.canvas, 0, 0, w, strip);
      g.globalCompositeOperation = "source-over";
      return;
    }
    const t = this.clock;
    const columns = 72;
    const step = w / columns;
    // The curtain gathers and brightens under a moving cursor, then lets go over a second or so.
    const c = this.pointer;
    const stirred = clamp(1 - (this.stepTime - c.seen) / 1500) * smooth(320, 0, c.y);
    g.globalCompositeOperation = "lighter";
    for (let i = 0; i <= columns; i++) {
      const flicker = 0.5 + 0.5 * Math.sin(t * 0.5 + i * 0.35 + Math.sin(t * 0.13 + i * 0.15) * 2);
      const lit = 1 + 2.5 * stirred * Math.exp(-(((i * step - c.x) / 120) ** 2));
      const drop =
        (60 + 70 * (0.5 + 0.5 * Math.sin(t * 0.21 + i * 0.22)) + 140 * boost) *
        this.sizeK *
        (1 + 0.6 * (lit - 1));
      g.globalAlpha = Math.min(1, (0.08 + 0.12 * boost) * flicker * this.amountK * lit);
      g.drawImage(this.ray, i * step - step * 2, 0, step * 4, drop);
    }
    g.globalCompositeOperation = "source-over";
  }
}

const SIMS: Record<ThemeId, new (accent: RGB) => Sim> = {
  rain: RainSim,
  fire: FireSim,
  snow: SnowSim,
  aurora: AuroraSim,
  fireflies: FirefliesSim,
  sakura: SakuraSim,
  ocean: OceanSim,
  storm: StormSim,
  "night-sky": NightSkySim,
  desert: DesertSim,
};

/** The ambient layer for a theme. `accent` is 0..1 RGB, as accentOf gives it. */
export function ambientFor(theme: ThemeId, accent: [number, number, number]): Sim {
  return new SIMS[theme](accent.map((v) => Math.round(v * 255)) as RGB);
}
