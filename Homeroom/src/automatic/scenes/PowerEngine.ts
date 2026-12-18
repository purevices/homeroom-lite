import { blackbody, glow } from "./particles";
import type { Combo } from "../audio/recipes";
import { powerSound, type FireScene } from "../audio/sounds";
import { CELL, Scorch } from "./burn";
import { drawBolts, strike, type Bolt } from "./bolt";
import {
  affinity,
  windThreshold,
  POWER_UI,
  setRisen,
  touchScene,
  type PowerKind,
  type Touch,
  type TouchKind,
} from "./powers";
import type { ThemeId } from "../themes";

// The powers played on the window (picked from the right-click wheel, Powers.tsx; drawn by
// PowerLayer.tsx). Every button and icon under them carries its own small simulation (burn.ts) of
// heat, fuel, water, ice and cold, so the powers act on each other the way the real things would.
//
// Fire: a pilot flame rides the cursor; hold and it throws a stream of flame the way the cursor moves.
// Flames rise on their own heat and sway in a moving flow of air, and heat whatever they pass over:
// it browns, catches, and a ragged front eats across it, leaving char and ash, passing to anything
// touching it.
// Water: hold to spray. Every drop flies, falls and lands; where it lands it wets and cools. Wet things
// cannot burn and cannot get hotter than boiling, so water puts fire out in a burst of steam. Drops
// splash, and some stay as beads that slide down and drip off the edge.
// Ice: hold to blow cold. Frost crystals and cold mist pour out; where the cold lands fire goes out at
// once and frost grows in branching fronds, freezing any water there solid. Heat melts it back.
// Wind: hold to blow. It bends flames and smoke, blows flames out and stops a fire spreading, dries
// water and pushes beads along.
// Lightning: click or hold to strike the nearest things. A bolt lights what it hits (or shatters ice
// off it); on anything wet it jumps on to everything wet nearby.
// Void: hold to open a small black hole that pulls everything in, the theme's particles too, and
// starves fire of air.
// Rewind: hold over marks to wind them back: char, frost and water undo themselves.
// Each power also reaches into the theme's own layer (particles.ts Sim.touch).
//
// Charge: a held press starts weak and grows over CHARGE seconds (a ring fills round the cursor); let
// go when it is full and the power bursts. Alt-fire (a right-click tap, Powers.tsx): a shot the way the
// power is aimed that goes off on the first thing it hits (fireball, water bomb, ice lance, gust, small
// void), a strike from the sky for lightning, a pulse for rewind. Alt held: the power rests and clicks
// go to the app.
//
// Aim: the directional powers (fire, water, ice, wind, lightning) point the way the cursor last moved
// and keep pointing that way when it stops, so a sweep left keeps spraying left. A small mark by the
// cursor shows which way.

const SURFACES =
  'button, input, textarea, a[href], [data-glass-host], [role="radio"], [role="switch"], [role="slider"]';

/** What the layer draws. */
export const Kind = {
  Flame: 0,
  Smoke: 1,
  Spark: 2,
  Steam: 3,
  Drop: 4,
  Air: 5,
  Ash: 6,
  Splash: 7,
  Bead: 8,
  Mist: 9,
  Fog: 10,
  Frost: 11,
  Shard: 12,
  Zap: 13,
  Dust: 14,
  Swirl: 15,
  Glint: 16,
  Mote: 17,
  Ripple: 18,
  Burst: 19,
  Return: 20,
  Hang: 21,
} as const;
export type Kind = (typeof Kind)[keyof typeof Kind];

export type Bit = {
  kind: Kind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  seed: number;
  /** Turning, rad/s: wind curls, crystals and shards spin. */
  turn: number;
  /** Where it has been (x, y pairs), for streamlines. */
  trail: number[] | null;
  /** Water's dirt from washing char off, 0..1. */
  dirt: number;
  orbit?: "water" | "ice" | "dust" | "spray" | "pearl";
  plate?: HTMLElement;
  rain?: number;
  locked?: boolean;
};

type New = Omit<Bit, "age" | "seed" | "turn" | "trail" | "dirt"> & {
  turn?: number;
  trail?: boolean;
  dirt?: number;
};

/** Alt-fire on its way: where, how fast, how strong, and the element it started over (not hit). */
type Shot = {
  power: PowerKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  t: number;
  m: number;
  skip: HTMLElement | null;
  /** Against a shot from alt-fire: how hard it lands. */
  size: number;
  /** Wind-borne fire has a short flight and ignites only what it hits. */
  cinderLife?: number;
};

/** A column of fire wound up by the wind: its foot, how strong (0 up), and how far it has turned. */
type Whirl = {
  x: number;
  y: number;
  k: number;
  spin: number;
  age: number;
  seed: number;
  eject: number;
  eaten?: { x: number; y: number };
};

/** Charge crawling over something a bolt hit: from where, for how long, s. */
type Crawl = { box: DOMRect; x: number; y: number; t: number; life: number };

/** An expanding ring: a charged burst or a shot going off. */
type Ring = {
  x: number;
  y: number;
  t: number;
  life: number;
  r: number;
  hue: [number, number, number];
  width: number;
};

type Orb = {
  x: number;
  y: number;
  base: number;
  vx: number;
  t: number;
  life: number;
  seed: number;
  m: number;
  pop: boolean;
  light: number;
};
type Strike = { t: number; x: number; y: number; el: HTMLElement; bolt: Bolt; queued?: boolean };
type Cloud = {
  x: number;
  y: number;
  r: number;
  mass: number;
  storm?: { age: number; next: number; arcs: number; duration: number; targets: Hit[]; m: number };
};
type Light = {
  x: number;
  y: number;
  t: number;
  life: number;
  r: number;
  strength: number;
  warm: boolean;
};
const waterBit = (k: Kind) =>
  k === Kind.Drop || k === Kind.Splash || k === Kind.Mist || k === Kind.Bead;
type Hit = { el: HTMLElement; box: DOMRect };

/** A drop running down the screen (off an edge or an icicle) rather than thrown at it: it lands on
 *  the first thing it falls onto. Kept in Bit.turn, which drops do not otherwise use. */
export const RUNS = 1;
const HANGS = 24;
const NECK = 0.12;
const SWELL = 0.22;
const G_DRIP = 7000;

type Contact = {
  surface: Burn;
  box: DOMRect;
  sliding: boolean;
  speed: number;
  shed: number;
  wobble: number;
  dx: number;
  dy: number;
};
type Pendant = { surface: Burn; offset: number; limit: number; arrive: number; recoil: number };

export type Burn = {
  attached: number;
  shape: HTMLElement;
  el: HTMLElement;
  box: DOMRect;
  radius: number;
  /** Its heat, fuel, water, ice and marks (burn.ts). */
  s: Scorch;
  /** Its own inline filter, kept so the darkening can be laid over it and taken off again. */
  filter: string;
  /** The filter last written to the element, so it is only touched when it changes. */
  shown: string;
};

/** The cursor's speed is measured over this long, ms: long enough to smooth out whole-pixel steps. */
const LOOK = 40;
const CAP = 3000;
/** How long waking a power takes, s. */
const RISE = 0.9;
/** Each power's own light, for waking it and its awakened cursor. */
const HUE: Record<PowerKind, [number, number, number]> = {
  fire: [255, 170, 80],
  water: [120, 190, 255],
  ice: [200, 235, 255],
  wind: [230, 240, 250],
  lightning: [170, 190, 255],
  void: [255, 214, 160],
  rewind: [255, 240, 215],
};
/** At most this many bolts on the window at once (sparks make way first). */
const MAX_BOLTS = 48;
/** Leave room for the charged burst: its flames carry heat to the surface too. */
const MAX_FLAMES = 600;
/** Past this many elements alight, a strike only scorches. */
const MAX_BURNING = 12;
/** Marks a flame thrown by hand (its `turn`): hotter than one rising off something already burning. */
export const THROWN = 1;
/** Marks a flame that only carries heat up off something burning: the graphics card draws the real one. */
export const UNSEEN = 2;
/** Let go while moving faster than this (px/s) and the power is thrown that way. */
const FLICK = 900;
/** This much burning (cells) near a held wind draws up into a whirl instead of blowing out. */
const WHIRL_FIRE = 10;
/** How many elements may redraw their ice in one frame. */
const ICE_PER_FRAME = 3;
/** How long each awakening act runs, s. */
const ULT_TIME: Record<PowerKind, number> = {
  fire: 1.2,
  water: 2.2,
  ice: 1.6,
  wind: 2.4,
  lightning: 2.8,
  void: 2.8,
  rewind: 2.6,
};
/** How far awakened fire's nova reaches, px. */
const FIRE_REACH = 380;
/** Held this long (s) the power is fully charged: it starts at 0.55 of its strength and ends at 1.45,
 *  and let go then it bursts. */
const CHARGE = 1.1;
/** Shorter than this a press is a tap: no ring. */
const TAP = 0.16;
/** Alt-fire: how fast a shot flies (px/s), how long before it goes off by itself (s), how many at once. */
const SHOT_SPEED = 950;
const SHOT_LIFE = 0.55;
const MAX_SHOTS = 6;
const MAX_RINGS = 24;
/** How much a shot going off does, against a fully charged burst (1). */
const SHOT_BLAST = 1.2;
/** The fire theme's own fire can keep this many elements alight in its event. */
const MAX_BURNING_EVENT = 20;
/** The void feeds until FEED, then collapses and goes off at BANG, s. */
const FEED = 1.7;
const BANG = 1.9;
/** How long one element takes to fall into the void, s. */
const FALL = 0.55;
/** The styles an act takes over on an element (and gives back). */
const TAKEN = ["translate", "scale", "rotate", "opacity", "visibility", "transition"] as const;
/** Marks what the void swallowed, so nothing inside it is picked up either. */
const GONE = "data-power-gone";
const rgb = ([r, g, b]: [number, number, number], a = 1) => `rgba(${r},${g},${b},${a})`;
const BEADS = 140;
const SHADES = 24;
const TAU = Math.PI * 2;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));

/** Fixed value noise in local glass coordinates. About one knot in twenty catches
 *  even quite large beads. A smooth interpolation gives the slope for lateral drift. */
function pinKnot(i: number, j: number) {
  let h = Math.imul(i + 31, 0x1f1f1f1f) ^ Math.imul(j + 71, 0x7feb352d);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  const u = ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  return u > 0.95 ? 0.9 + 2 * (u - 0.95) : 0.5 * u;
}
function pinAt(x: number, y: number) {
  const i = Math.floor(x / 24),
    j = Math.floor(y / 24);
  const u = x / 24 - i,
    v = y / 24 - j;
  const fy = v * v * (3 - 2 * v);
  const l = pinKnot(i, j) * (1 - fy) + pinKnot(i, j + 1) * fy;
  const r = pinKnot(i + 1, j) * (1 - fy) + pinKnot(i + 1, j + 1) * fy;
  return { pin: l + (r - l) * u * u * (3 - 2 * u), slope: ((r - l) * 6 * u * (1 - u)) / 24 };
}

/** An element's corner radius in px (0 for a square one; 10 if it cannot be read). */
function radiusOf(el: HTMLElement) {
  const r = parseFloat(getComputedStyle(el).borderTopLeftRadius);
  return Number.isFinite(r) ? r : 10;
}

/** Measure the words and icons only when making a new grid, including after a resize. */
function scorchFor(el: HTMLElement, box: DOMRect, picture: boolean, radius: number) {
  const s = new Scorch(box.width, box.height, picture, radius);
  if (picture) return s;
  const protect = (r: DOMRect) => {
    if (r.width && r.height)
      s.keepClear(r.left - box.left, r.top - box.top, r.right - box.left, r.bottom - box.top);
  };
  const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (text.nextNode()) {
    range.selectNodeContents(text.currentNode);
    for (const rect of range.getClientRects()) protect(rect);
  }
  for (const icon of el.querySelectorAll("svg")) protect(icon.getBoundingClientRect());
  return s;
}

function sharedEdge(box: DOMRect, other: DOMRect) {
  const gap = Math.max(
    other.left - box.right,
    box.left - other.right,
    other.top - box.bottom,
    box.top - other.bottom,
  );
  if (gap > 18) return null;
  const right = other.left >= box.right - 1;
  const left = other.right <= box.left + 1;
  const below = other.top >= box.bottom - 1;
  const across = right || left;
  const lo = across ? Math.max(box.top, other.top) : Math.max(box.left, other.left);
  const hi = across ? Math.min(box.bottom, other.bottom) : Math.min(box.right, other.right);
  if (hi - lo < CELL * 3) return null;
  const near = right
    ? box.right - CELL
    : left
      ? box.left + CELL
      : below
        ? box.bottom - CELL
        : box.top + CELL;
  const far = right
    ? other.left + CELL
    : left
      ? other.right - CELL
      : below
        ? other.top + CELL
        : other.bottom - CELL;

  return { across, below, lo, hi, near, far };
}

export class PowerEngine {
  power: PowerKind | null = null;
  pointer = { x: -1e5, y: -1e5, vx: 0, vy: 0, at: 0, down: false };
  /** Where the pointer has been in the last LOOK ms: time, x, y. */
  private path: number[] = [];
  /** Where it was at the last step: what it throws is spread along the way from there. */
  private from = { x: -1e5, y: -1e5 };
  bits: Bit[] = [];
  bolts: Bolt[] = [];
  burns = new Map<HTMLElement, Burn>();
  /** Per mark, how alight and how cracked it was last frame: for the sound of fire going out. */
  private heard = new WeakMap<object, [number, number]>();
  boxes: (Hit & { radius: number })[] = [];
  private scanned = -1e9;
  /** Elements by 80 px square, to find the one under a point quickly. */
  private buckets = new Map<number, number[]>();
  private beads = new Map<Bit, Contact>();
  private hangs = new Map<Bit, Pendant>();
  /** Lightning: time since the last strike, and the wait for the next. */
  private charge = 0;
  private wait = 0;
  private wasDown = false;
  /** A strike can light nearby surfaces for a moment. */
  flash = 0;
  /** How open the void is, 0..1. */
  open = 0;
  time = 0;
  /** The way the cursor last moved (unit vector), kept when it stops. */
  private heading: [number, number] | null = null;
  /** The window's theme: each power is stronger in the weather that suits it. */
  theme: ThemeId = "rain";
  /** Awakened: twice as strong, with its own cursor. */
  awake = false;
  /** Waking up, 0..1, or -1 when it is not. */
  rise = -1;
  /** Time since it woke, s (for the flash frames and the shockwave). */
  woke = 1e3;
  /** How strong the power is now: its theme, times two when awakened. */
  might = 1;
  /** Strikes on their way: each lands when its leader gets there. */
  private landing: {
    might: number;
    t: number;
    x: number;
    y: number;
    hit: { el: HTMLElement; box: DOMRect } | null;
    bolt: Bolt;
    first: boolean;
    force: number;
  }[] = [];
  /** The act the power puts on as it wakes, how far into it (s), and where. */
  ult: PowerKind | null = null;
  ultT = 0;
  ultAt = { x: 0, y: 0 };
  /** Elements the act has reached already. */
  private reached = new Set<HTMLElement>();
  /** What the void is swallowing: each element, its centre, when it starts to go, how it spins, and
   *  its fall (run by the browser, so the page is not restyled every frame). */
  private swallow: {
    el: HTMLElement;
    x: number;
    y: number;
    at: number;
    spin: number;
    fall: Animation | null;
  }[] = [];
  private banged = false;
  /** Inline styles the acts took over, to give back exactly. */
  private styled = new Map<HTMLElement, Record<string, string>>();
  /** Swallowed by the void: hidden until Rewind wakes or the powers go off. */
  private gone = new Set<HTMLElement>();
  /** The impact frame: time since, and where it hit. */
  private hitT = 1e3;
  private hitAt = { x: 0, y: 0 };
  private nextBolt = 0;
  floodY = 0;
  ringR = 0;
  /** Awakened water's stream: how far it reaches now, px. */
  jet = 0;
  w = 0;
  h = 0;
  /** Less motion asked for (followed live): no flashes, no impact frames, no shaking. */
  private motion =
    typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  calm = this.motion?.matches ?? false;
  private onMotion = (e: MediaQueryListEvent) => {
    this.calm = e.matches;
  };
  /** When the window last flashed (s), to keep to three flashes in any second. */
  private flashes: number[] = [];
  /** Flames in the air, counted as they move, for the cap. */
  private flameCount = 0;
  /** Elements alight now. */
  private burningCount = 0;
  /** The power last frame, to end what belonged to it when it changes. */
  private lastPower: PowerKind | null = null;
  /** The wind act's shaking, run by the browser (no style writes per frame). */
  private shakes: Animation[] = [];
  /** 0.4..1, set by the layer from how long frames take: fewer bits on a slow machine. */
  quality = 1;
  /** Alt held: clicks go to the app under the powers, and the power rests. */
  paused = false;
  /** How long the button has been held, s: holding charges the power up. */
  private heldT = 0;
  private pressedAt: number | null = null;
  private releases: {
    power: PowerKind;
    x: number;
    y: number;
    vx: number;
    vy: number;
    held: number;
    played: boolean;
    might: number;
  }[] = [];
  rings: Ring[] = [];
  shots: Shot[] = [];
  /** Drawn on the graphics card (PowerPaint.ts), so what only dresses the sprites is left out. */
  gpu = false;
  /** Where the pointer was before the last step, for drawing what it fed along the way. */
  was = { x: -1e5, y: -1e5 };
  whirl: Whirl | null = null;
  private crawls: Crawl[] = [];
  /** Where held lightning is fastened, until when, and the wait before its arc jumps again. */
  private leash: {
    x: number;
    y: number;
    el: HTMLElement | null;
    until: number;
    wait: number;
  } | null = null;
  /** When and where lightning last landed. */
  private struck = { t: -1e3, x: 0, y: 0 };
  /** The void: how much fire it is eating, and how much charge, 0 up. */
  fed = 0;
  current = 0;
  private arcIn = 0;
  private lastArc: HTMLElement | null = null;
  /** Wind full of snow off what it blows over, 0..1. */
  private blizzard = 0;
  readonly combos: Partial<Record<Combo, number>> = {};
  readonly drift = { x: 0, y: 0 };
  private traces = {
    gust: { t: -1e3, x: 0, y: 0, dx: 0, dy: 0 },
    strikes: [] as Strike[],
    clouds: [] as Cloud[],
  };
  private cooldown = new WeakMap<object, Partial<Record<Combo, number>>>();
  orbs: Orb[] = [];
  lights: Light[] = [];
  private replay: { strike: Strike; at: number } | null = null;
  private recallAt = 0;
  private returning: { el: HTMLElement; t: number } | null = null;
  private lost = new Map<HTMLElement, { x: number; y: number }>();
  private stripping = new WeakMap<HTMLElement, number>();
  private collapseAt = Infinity;
  private infernoUntil = -Infinity;
  private staticCharge = 0;
  private dischargeIn = 0;
  drenched = 0;
  rimed = 0;
  spun = 0;

  /** Surface work happens even in calm mode. The return value is the visual
   * particle budget for either renderer. A zero skips all airborne effects. */
  private combo(
    name: Combo,
    x: number,
    source: object = this,
    delay = 0,
    apply?: (still: boolean) => void,
  ) {
    if (!this.power) return 0;
    const times = this.cooldown.get(source) ?? {};
    if (this.time < (times[name] ?? -Infinity)) return 0;
    times[name] = this.time + delay;
    this.cooldown.set(source, times);
    this.combos[name] = (this.combos[name] ?? 0) + 1;
    apply?.(this.calm);
    if (this.calm) return 0;
    // A small core is below the broad-light threshold. Surrounding light
    // ramps slowly. Cloud and collapse pulses are budgeted at their onset.
    if (name === "ball" && !this.lightOnce(Math.PI * 28 ** 2, 0.35)) return 0;
    if (!this.paused) powerSound.combo(name, x, this.awake || name === "collapse");
    return this.quality * (this.gpu ? 1 : 0.82);
  }

  private gust(x: number, y: number, dx: number, dy: number, dt = 0) {
    if (!this.power) return;
    this.traces.gust = { t: this.time, x, y, dx, dy };
    const k = 1 - Math.exp(-3 * dt),
      speed = 180 * Math.sqrt(this.might);
    this.drift.x += dt ? (dx * speed - this.drift.x) * k : dx * 120;
    this.drift.y += dt ? (dy * speed - this.drift.y) * k : dy * 120;
  }

  private cloudAdd(x: number, y: number, mass: number) {
    if (!this.power || mass <= 0) return;
    const clouds = this.traces.clouds;
    let d = 90,
      near: Cloud | undefined;
    for (const cloud of clouds) {
      const distance = Math.hypot(x - cloud.x, y - cloud.y);
      if (distance < d) {
        d = distance;
        near = cloud;
      }
    }
    if (!near) {
      if (clouds.length >= 8) {
        const index = clouds.findIndex((c) => !c.storm);
        if (index < 0) return;
        clouds.splice(index, 1);
      }
      near = { x, y, r: 40, mass: 0 };
      clouds.push(near);
    }
    const k = mass / (mass + near.mass);
    near.x += (x - near.x) * k;
    near.y += (y - near.y) * k;
    near.mass = Math.min(4, near.mass + mass);
    near.r = 40 + 40 * Math.min(3, near.mass);
  }

  private traceStep(dt: number) {
    if (!this.blowing || !this.pointer.down) {
      const k = Math.exp(-dt / 1.2);
      this.drift.x *= k;
      this.drift.y *= k;
    }
    const { clouds, strikes } = this.traces;
    while (strikes.length && this.time - strikes[0]!.t > 8) strikes.shift();
    for (let i = clouds.length - 1; i >= 0; i--) {
      const c = clouds[i]!;
      c.x += (dt * this.drift.x) / 1.5;
      c.y += dt * (this.drift.y / 1.5 - 25);
      c.mass *= Math.exp(-dt / 4);
      c.r = 40 + 40 * Math.min(3, c.mass);
      if (c.storm) this.stormStep(c, dt);
      if (c.mass < 0.05 && !c.storm) clouds.splice(i, 1);
    }
    if (this.lights.length)
      this.lights = this.lights.filter((l) => (l.t += dt) < l.life && !this.calm);
  }

  constructor() {
    this.motion?.addEventListener("change", this.onMotion);
  }

  private flames = Array.from({ length: SHADES }, (_, i) =>
    glow(blackbody(900 + (i / (SHADES - 1)) * 2600), 64, 0.25),
  );
  private smoke = glow([46, 40, 36], 64, 0.05);
  private steam = glow([232, 238, 244], 64, 0.04);
  private spark = glow([255, 196, 112], 16, 0.3);
  private haze = glow([196, 222, 250], 64, 0.05);
  private fog = glow([226, 242, 255], 64, 0.05);
  private electric = glow([150, 176, 255], 64, 0.15);
  private zap = glow([200, 216, 255], 16, 0.3);
  private warm = glow([255, 206, 150], 64, 0.3);
  private mote = glow([255, 242, 220], 16, 0.3);

  /** Switching with the button held starts the next stream immediately. A finished
   * tap or bolt still belongs to the power that fired it, even between frames. */
  selectPower(power: PowerKind | null, now: number) {
    if (this.power === power) return;
    this.power = power;
    this.leash = null;
    this.returning = null;
    this.staticCharge = this.dischargeIn = this.drenched = this.rimed = this.spun = 0;
    this.blizzard = this.fed = this.current = this.arcIn = 0;
    this.lastArc = null;
    if (!power || power === "rewind") {
      this.whirl = null;
      this.orbs = [];
      this.collapseAt = Infinity;
      this.infernoUntil = -Infinity;
      this.shots = this.shots.filter((s) => !s.cinderLife);
    }
    if (!power) {
      this.cancelPress();
      this.landing = [];
      this.struck.t = -1e3;
      this.replay = null;
      this.recallAt = 0;
      this.traces.gust = { t: -1e3, x: 0, y: 0, dx: 0, dy: 0 };
      this.stripping = new WeakMap();
      this.collapseAt = Infinity;
      this.infernoUntil = -Infinity;
      this.traces.strikes.length = this.traces.clouds.length = this.lights.length = 0;
      this.drift.x = this.drift.y = 0;
      this.cooldown = new WeakMap();
      this.crawls = [];
      this.bolts = [];
    } else if (this.pointer.down) {
      this.wasDown = false;
      this.heldT = 0;
      this.pressedAt = now;
    }
  }

  /** Interrupted input must not count as letting go of a fully charged press. */
  cancelPress() {
    this.returning = null;
    this.pointer.down = this.wasDown = false;
    this.heldT = 0;
    this.pressedAt = null;
    this.releases.length = 0;
  }

  beginPress(x: number, y: number, t: number) {
    this.track(x, y, t);
    this.pressedAt = t;
    this.pointer.down = true;
  }

  /** A complete click can arrive between frames. Remember exactly where and how
   * the hand let go, before another move or a slow frame changes the velocity. */
  endPress(x: number, y: number, t: number) {
    if (!this.pointer.down || this.pressedAt === null || !this.power) return;
    this.track(x, y, t);
    this.clock(t);
    const { vx, vy } = this.pointer;
    const might = this.wasDown
      ? this.might
      : affinity(this.power, this.theme) * (this.awake ? 2 : 1);
    this.releases.push({
      power: this.power,
      x,
      y,
      vx,
      vy,
      held: Math.max(0, t - this.pressedAt) / 1000,
      played: this.wasDown,
      might,
    });
    this.returning = null;
    this.pressedAt = null;
    this.pointer.down = this.wasDown = false;
    this.heldT = 0;
  }

  /** Wakes the power (a short charge-up at the cursor, flash frames, a shockwave) or calms it. */
  setAwake(on: boolean) {
    if (!on || !this.power) {
      if (this.power && (this.awake || this.rise >= 0)) powerSound.calm();
      this.awake = false;
      this.rise = -1;
      setRisen(false);
      return;
    }
    if (this.awake || this.rise >= 0) return;
    if (this.calm) this.wake();
    else {
      this.rise = 0;
      powerSound.rise(this.power, this.pointer.x);
    }
  }

  private wake() {
    const c = this.pointer;
    this.rise = -1;
    this.awake = true;
    this.woke = 0;
    setRisen(true);
    if (this.power && !this.paused) powerSound.awake(this.power, c.x);
    if (c.x <= -1e4 || !this.power) return;
    // The blast as it wakes: everything in the scene is thrown back from the cursor.
    touchScene(this.touch("wind", c.x, c.y, 420, 2, 0, 0), 1 / 30);
    this.begin(this.power, c.x, c.y);
    this.emit({ kind: Kind.Burst, x: c.x, y: c.y, vx: 0, vy: 0, life: 0.6, size: 150 });
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * TAU + rand(-0.05, 0.05);
      const v = rand(380, 620);
      this.emit({
        kind: Kind.Mote,
        x: c.x + Math.cos(a) * 14,
        y: c.y + Math.sin(a) * 14,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: rand(0.5, 0.9),
        size: rand(1.5, 3),
      });
    }
  }

  /** The pointer was at (x, y) at time t (ms, the page's clock). */
  track(x: number, y: number, t: number) {
    const c = this.pointer;
    const p = this.path;
    // Kept short here too: no steps run while the powers are off.
    while (p.length && t - p[0]! > LOOK) p.splice(0, 3);
    p.push(t, x, y);
    c.x = x;
    c.y = y;
    c.at = t;
  }

  /** The pointer's speed over the last LOOK ms. It falls to nothing as soon as the hand stops. */
  private clock(now: number) {
    const c = this.pointer;
    const p = this.path;
    let i = 0;
    while (i < p.length && now - p[i]! > LOOK) i += 3;
    if (i) p.splice(0, i);
    const n = p.length;
    const span = n < 6 ? 0 : (now - p[0]!) / 1000;
    c.vx = span > 0.004 ? (p[n - 2]! - p[1]!) / span : 0;
    c.vy = span > 0.004 ? (p[n - 1]! - p[2]!) / span : 0;
  }

  /** A power is on but nothing is moving except the cursor art: a slower tick will do until the
   *  cursor moves (which asks for a frame straight away). */
  quiet() {
    if (this.pointer.down || this.ult || this.rise >= 0 || this.woke < 1 || this.hitT < 1)
      return false;
    if (this.flash > 0 || this.bits.length || this.bolts.length || this.landing.length)
      return false;
    if (this.shots.length || this.rings.length) return false;
    if (this.open > 0.3) return false;
    if (this.whirl || this.orbs.length || this.replay || this.lights.length) return false;
    for (const b of this.burns.values()) if (!b.s.cold || b.s.embers > 0.05) return false;
    return true;
  }

  /** Something is moving: run every frame. */
  lively() {
    if (
      this.power ||
      this.ult ||
      this.bits.length ||
      this.bolts.length ||
      this.shots.length ||
      this.rings.length ||
      this.flash > 0 ||
      this.woke < 1 ||
      this.hitT < 1 ||
      this.whirl
    )
      return true;
    for (const b of this.burns.values()) if (!b.s.cold || b.s.embers > 0.05) return true;
    return false;
  }

  /** Only marks, water or ice left, wearing off slowly: a few frames a second will do. */
  charred() {
    return this.burns.size > 0;
  }

  /** Which way the power points: the way the cursor last moved, or `still` until it has moved. */
  aim(still: [number, number]): [number, number] {
    return this.heading ?? still;
  }

  private blowing = false;
  /** Only water caught by a gust needs a record of its motion in still air. */
  private airborne = new WeakMap<Bit, { vx: number; vy: number }>();

  private windAt(x: number, y: number): [number, number] {
    const c = this.pointer;
    let ux = 0,
      uy = 0;
    if (this.blowing) {
      const dx = x - c.x,
        dy = y - c.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < 220) {
        const k = 900 * (1 - d / 220) * (c.down ? 1 : 0.3);
        const [ax, ay] = this.aim([0, 0]);
        const spill = ((ax || ay ? 0.35 : 1) * k) / Math.max(d, 1);
        ux = dx * spill;
        uy = dy * spill;
        if (ax || ay) {
          const far = Math.sqrt(this.might);
          const along = clamp(dx * ax + dy * ay, 0, Math.min(220, 270 * Math.min(1.8, far)));
          const off = Math.hypot(dx - ax * along, dy - ay * along);
          const t = clamp(off / (70 * far) - 1);
          const jet = k * (1 - 0.65 * t * t * (3 - 2 * t));
          ux += ax * jet;
          uy += ay * jet;
        }
        const t = this.time;
        ux += 0.25 * k * Math.sin(x * 0.021 + 1.3 * t + Math.sin(y * 0.017 - 0.9 * t));
        uy += 0.25 * k * Math.cos(y * 0.019 - 1.1 * t + Math.sin(x * 0.013 + 0.7 * t));
      }
    }
    if (this.ult === "wind") {
      const t = this.ultT;
      const dx = x - (c.x > -1e4 ? c.x : this.ultAt.x);
      const dy = y - (c.x > -1e4 ? c.y : this.ultAt.y);
      const r = Math.hypot(dx, dy);
      const v =
        (600 * clamp(1 - r / 700) * clamp(t / 0.3) * clamp((2.4 - t) / 0.8)) / Math.max(30, r);
      ux -= dy * v;
      uy += dx * v;
    }
    return [ux, uy];
  }

  private carry(b: Bit, dt: number) {
    let still = this.airborne.get(b);
    if (!still && !this.blowing && this.ult !== "wind") return;
    const [ux, uy] = this.windAt(b.x, b.y);
    if (!still) {
      if (!ux && !uy) return;
      still = { vx: b.vx, vy: b.vy };
      this.airborne.set(b, still);
    } else {
      // Keep the gravitational component of the fall out of the drag term.
      if (b.kind === Kind.Mist) {
        still.vx *= 1 - 1.5 * dt;
        still.vy *= 1 - 1.5 * dt;
      } else if (b.kind === Kind.Splash) {
        still.vx *= 1 - 0.8 * dt;
        still.vy += 900 * dt;
      } else {
        still.vx *= 1 - 0.4 * dt;
        still.vy = b.turn === RUNS ? Math.min(2400, still.vy + G_DRIP * dt) : still.vy + 760 * dt;
      }
    }
    // Mist size is the footprint of the cloud, not a droplet radius.
    const tau = (b.kind === Kind.Drop ? 0.12 + 0.11 * b.size : 0.11) * (0.8 + 0.004 * b.seed);
    const inWind = ux !== 0 || uy !== 0;
    const f = 1 - Math.exp(-dt / (inWind ? tau : 0.14));
    b.vx += ((inWind ? ux : still.vx) - b.vx) * f;
    b.vy += (uy + still.vy - b.vy) * f;
    if (b.kind === Kind.Drop && b.turn === RUNS) b.vy = Math.min(2400, b.vy);
  }

  private blowBead(b: Bit, state: Contact, dt: number) {
    state.dx = state.dy = 0;
    if (!this.blowing && this.ult !== "wind") return;
    const [ux, uy] = this.windAt(b.x, b.y);
    const u = Math.hypot(ux, uy);
    if (!u) return;
    const critical = windThreshold(b.size);
    const stretch =
      b.size *
      0.06 *
      Math.min(1, u / critical) *
      (1 + 0.35 * Math.sin(TAU * 9 * this.time + b.seed));
    state.dx = (ux / u) * stretch;
    state.dy = (uy / u) * stretch;
    if (u <= critical) return;
    const slide = Math.min(160, 0.25 * (u - critical)) / u;
    b.vx += ux * slide;
    if (uy > 0 || u > 1.6 * critical) b.vy += uy * slide;
    if (b.size > 4 && u > 1.4 * critical && Math.random() < 1.5 * dt)
      this.emit({
        kind: Kind.Mist,
        x: b.x + (b.size * ux) / u,
        y: b.y + (b.size * uy) / u,
        vx: ux * 0.2,
        vy: uy * 0.2,
        life: rand(0.2, 0.45),
        size: rand(4, 8),
      });
  }

  /** Follows the cursor's motion into the heading, smoothly, ignoring the jitter of a slow hand. While
   *  the button is down it follows closely (a small drag turns it), so you aim as you hold. */
  private steer(dt: number) {
    const c = this.pointer;
    const speed = Math.hypot(c.vx, c.vy);
    if (speed < (c.down ? 60 : 80)) return;
    const nx = c.vx / speed;
    const ny = c.vy / speed;
    if (!this.heading) {
      this.heading = [nx, ny];
      return;
    }
    // Turned by angle, the short way round: easing the vector stuck when the hand doubled back, since
    // half way to the opposite direction is no direction.
    const [hx, hy] = this.heading;
    const off = Math.atan2(hx * ny - hy * nx, hx * nx + hy * ny);
    // A slow hand turns it gently: over so few pixels its direction is mostly rounding.
    const sure = clamp(speed / 240, 0.25, 1);
    const a = Math.atan2(hy, hx) + off * (1 - Math.exp(-dt * (c.down ? 42 : 22) * sure));
    this.heading = [Math.cos(a), Math.sin(a)];
  }

  private scan(now: number, h: number, w: number) {
    if (now - this.scanned < (this.power ? 400 : 2000)) return;
    this.scanned = now;
    const found: typeof this.boxes = [];
    const taken = new Set<Element>();
    for (const el of document.querySelectorAll<HTMLElement>(SURFACES)) {
      if (el.closest(`[${POWER_UI}], [${GONE}]`)) continue;
      const box = el.getBoundingClientRect();
      if (box.width < 8 || box.height < 8 || box.width > 520 || box.height > 260) continue;
      if (box.bottom < 0 || box.top > h || box.right < 0 || box.left > w) continue;
      // The outermost control takes it, not every layer inside it.
      const outer = el.parentElement?.closest(SURFACES);
      if (outer && taken.has(outer)) continue;
      taken.add(el);
      found.push({ el, box, radius: Math.min(radiusOf(el), box.width / 2, box.height / 2) });
    }
    this.boxes = found;
    this.buckets.clear();
    found.forEach(({ box }, i) => {
      for (let by = Math.floor(box.top / 80); by <= Math.floor(box.bottom / 80); by++) {
        for (let bx = Math.floor(box.left / 80); bx <= Math.floor(box.right / 80); bx++) {
          const key = by * 1000 + bx;
          const list = this.buckets.get(key);
          if (list) list.push(i);
          else this.buckets.set(key, [i]);
        }
      }
    });
    for (const [el, b] of this.burns) {
      if (!el.isConnected) {
        this.burns.delete(el);
        continue;
      }
      // Being moved by an act: keep where it was rather than measure it mid-flight.
      if (this.styled.has(el)) continue;
      b.box = b.shape.getBoundingClientRect();
      // Resized past recognition: start its marks over (its own size, so a shake or spin does not).
      if (
        Math.abs(b.shape.offsetWidth - b.s.width) > CELL * 2 ||
        Math.abs(b.shape.offsetHeight - b.s.height) > CELL * 2
      )
        b.s = scorchFor(el, b.box, b.shape !== el, b.radius);
    }
  }

  private burnOf(el: HTMLElement, box: DOMRect) {
    let b = this.burns.get(el);
    if (!b) {
      const shape = el.querySelector<HTMLElement>("[data-burn-shape],picture,img") ?? el;
      if (shape !== el) box = shape.getBoundingClientRect();
      const radius = Math.min(radiusOf(shape), box.width / 2, box.height / 2);
      b = {
        attached: 0,
        el,
        shape,
        box,
        radius,
        s: scorchFor(el, box, shape !== el, radius),
        filter: el.style.filter,
        shown: el.style.filter,
      };
      this.burns.set(el, b);
    }
    return b;
  }

  /** The element under (x, y), if any. */
  private under(x: number, y: number) {
    const list = this.buckets.get(Math.floor(y / 80) * 1000 + Math.floor(x / 80));
    if (!list) return null;
    for (const i of list) {
      const hit = this.boxes[i]!;
      const { box } = hit;
      if (x < box.left || x > box.right || y < box.top || y > box.bottom) continue;
      const r = hit.radius;
      const dx = Math.max(0, box.left + r - x, x - box.right + r);
      const dy = Math.max(0, box.top + r - y, y - box.bottom + r);
      if (dx * dx + dy * dy <= r * r) return hit;
    }
    return null;
  }

  /** Elements within reach of (x, y), with how close (1 at the point, 0 at reach). */
  private *within(x: number, y: number, reach: number) {
    for (const { el, box } of this.boxes) {
      const dx = Math.max(box.left - x, 0, x - box.right);
      const dy = Math.max(box.top - y, 0, y - box.bottom);
      const d = Math.hypot(dx, dy);
      if (d < reach) yield { el, box, k: 1 - d / reach };
    }
  }

  private emit(bit: New) {
    if (this.bits.length >= CAP * this.quality) return;
    if (bit.kind === Kind.Flame) {
      if (this.flameCount >= MAX_FLAMES * this.quality) return;
      this.flameCount++;
    }
    const b: Bit = {
      ...bit,
      age: 0,
      seed: rand(0, 100),
      turn: bit.turn ?? 0,
      trail: bit.trail ? [bit.x, bit.y] : null,
      dirt: bit.dirt ?? 0,
    };
    this.bits.push(b);
    return b;
  }

  /** Throws a bit from the cursor: somewhere along the way it came since the last step, and as far on
   *  as it would have flown since, so a fast sweep is one stream and not a clump a frame. */
  private throwBit(bit: New, dt: number) {
    const c = this.pointer;
    const f = Math.random();
    bit.x += (this.from.x - c.x) * (1 - f) - bit.vx * dt * f;
    bit.y += (this.from.y - c.y) * (1 - f) - bit.vy * dt * f;
    this.emit(bit);
  }

  private puffs(kind: Kind, x: number, y: number, amount: number) {
    if (kind === Kind.Steam) {
      this.cloudAdd(x, y, amount);
      if (!this.paused && !this.calm) powerSound.fire("steam", x, amount);
    }
    const n = Math.min(12, Math.floor(amount * 6 + Math.random()));
    for (let i = 0; i < n; i++) {
      this.emit({
        kind,
        x: x + rand(-14, 14),
        y: y + rand(-8, 8),
        vx: rand(-20, 20),
        vy: -rand(30, 80),
        life: rand(1, 2),
        size: rand(14, 26),
      });
    }
  }

  private touch(
    kind: TouchKind,
    x: number,
    y: number,
    reach: number,
    strength: number,
    vx: number,
    vy: number,
  ): Touch {
    return { kind, x, y, reach, strength, vx, vy };
  }

  step(dt: number, w: number, h: number, now: number) {
    const c = this.pointer;
    this.clock(now);
    // Not from a far corner when it has just come back to the window.
    if (c.x <= -1e4 || this.from.x <= -1e4) this.from = { x: c.x, y: c.y };
    // Held counts as here, however long the hand stays still.
    const here = (c.down || now - c.at < 4000) && c.x > -1e4;
    this.time = now / 1000;
    this.w = w;
    this.h = h;
    if (this.power !== this.lastPower) {
      // A new power (or none): what the last one was doing stops with it.
      this.lastPower = this.power;
      if (this.ult) this.endUlt(this.ult, true);
      this.jet = 0;
      this.heldT = 0;
      if (!this.power) {
        this.rise = -1;
        this.awake = false;
      } else if (this.awake) {
        // Awakened stays awakened: the new power arrives awake, with the shockwave but not the
        // whole act again (picking powers in turn must not throw the window about each time). One
        // still waking goes on waking, as the new power.
        this.woke = 0;
        if (c.x > -1e4) {
          this.emit({ kind: Kind.Burst, x: c.x, y: c.y, vx: 0, vy: 0, life: 0.5, size: 110 });
          touchScene(this.touch("wind", c.x, c.y, 260, 1.2, 0, 0), 1 / 30);
        }
      }
    }
    if (!this.power) {
      // Powers off: the window is given back as it was.
      if (this.styled.size) this.giveAllBack(true);
      this.swallow = [];
    }
    if (this.rise >= 0) {
      this.rise += dt / RISE;
      if (this.rise >= 1) this.wake();
    }
    this.woke += dt;
    this.hitT += dt;
    const pressing = c.down && this.power !== null && !this.paused;
    if (!pressing && this.wasDown && !this.paused && this.power && here) this.letGo(this.power);
    const wasCharged = this.heldT >= CHARGE;
    this.heldT = pressing
      ? this.pressedAt === null
        ? this.heldT + dt
        : Math.max(0, now - this.pressedAt) / 1000
      : 0;
    if (pressing && this.power) {
      powerSound.charge(this.power, c.x, this.charged(), this.awake);
      if (!wasCharged && this.heldT >= CHARGE) powerSound.ready(this.power, c.x);
    }
    // Held, it grows as it charges; fire and lightning hit hard from the first moment.
    const ramp =
      this.power === "fire" || this.power === "lightning"
        ? 0.85 + 0.75 * this.charged()
        : 0.55 + 0.9 * this.charged();
    this.might = affinity(this.power, this.theme) * (this.awake ? 2 : 1) * (pressing ? ramp : 1);
    for (const l of this.landing) {
      l.t -= dt;
      if (l.t > 0) continue;
      this.thunder(l.x, l.y, l.might, l.bolt.path);
      if (l.first) {
        this.flashOnce(Math.min(1.6, 0.8 + 0.3 * l.might));
        if (!this.paused) powerSound.strike(l.x);
      }
      this.impact(l.x, l.y, l.hit, l.force, l.might, l.bolt);
    }
    this.landing = this.landing.filter((l) => l.t > 0);
    if (this.power || this.burns.size) this.scan(now, h, w);
    let alight = 0;
    for (const b of this.burns.values()) if (b.s.burning > 0) alight++;
    this.burningCount = alight;
    powerSound.fireScene(this.paused || this.calm ? null : this.fireScene());
    if (this.releases.length) {
      if (this.power && !this.paused) {
        const current = this.might;
        for (const r of this.releases) {
          this.might = r.might;
          this.letGo(r.power, r, r.held, r.played);
        }
        this.might = current;
      }
      this.releases.length = 0;
    }
    this.blowing = this.power === "wind" && here && !this.paused;
    this.traceStep(dt);
    this.ultStep(dt);
    this.steer(dt);
    if (this.power && here && !this.paused) this.play(this.power, dt);
    if ((this.power !== "void" || !here || this.paused) && this.ult !== "void")
      this.open = Math.max(0, this.open - dt * 4);
    this.wasDown = pressing;
    this.shotStep(dt);
    this.whirlStep(dt);
    this.orbStep(dt);
    this.replayStep();
    this.crawlStep(dt);
    for (const r of this.rings) r.t += dt;
    if (this.rings.length) this.rings = this.rings.filter((r) => r.t < r.life);
    this.burnStep(dt);
    for (const b of this.bolts) b.age += dt;
    this.bolts = this.bolts.filter((b) => b.age < b.life);
    this.flash = Math.max(0, this.flash - dt * 9);
    this.move(dt, h, here);
    this.was = this.from;
    this.from = { x: c.x, y: c.y };
  }

  /** Let go: a moving hand throws the power that way, a full charge bursts, a tap puffs. */
  private letGo(
    power: PowerKind,
    c: Pick<PowerEngine["pointer"], "x" | "y" | "vx" | "vy"> = this.pointer,
    held = this.heldT,
    played = true,
  ) {
    const speed = Math.hypot(c.vx, c.vy);
    const charge = clamp(held / CHARGE);
    if (speed > FLICK && power !== "lightning" && power !== "rewind" && held >= TAP / 2) {
      this.shoot(power, c.x, c.y, c.vx / speed, c.vy / speed, 0.8 + 0.6 * charge);
    } else if (held >= CHARGE) this.burst(power, c.x, c.y);
    else if (power === "lightning") {
      if (!played) this.strike(new Set(), true, 1, c);
    } else if (held < TAP || !played) this.blast(power, c.x, c.y, 0.4, this.might);
  }

  private ball(hit: Hit, x: number, y: number, m: number) {
    if (this.orbs.length >= (this.awake ? 2 : 1)) return;
    const q = this.combo("ball", x, this, 1.5, (still) => {
      if (!still) return;
      const { s, box } = this.burnOf(hit.el, hit.box);
      s.heat(x - box.left, y - box.top, 14, 2 * m);
      s.sear(x - box.left, y - box.top, 14, 0.8 * m);
    });
    if (!q) return;
    const right = x === this.pointer.x ? x < this.w / 2 : x > this.pointer.x;
    this.orbs.push({
      x,
      y,
      base: y,
      vx: (right ? 1 : -1) * rand(110, 150),
      m,
      t: 0,
      life: 1.6,
      seed: rand(0, TAU),
      pop: Math.random() < 0.6,
      light: 0,
    });
  }

  private sparkSpray(x: number, y: number, n: number) {
    for (let i = Math.round(n * this.quality); i > 0; i--)
      this.emit({
        kind: Kind.Spark,
        x,
        y,
        vx: rand(-120, 120),
        vy: rand(-150, 70),
        life: rand(0.22, 0.5),
        size: rand(1, 2.4),
      });
  }

  /** What is on fire, for the sound: totals, where, the whirl and the fireballs in the air. Also
   *  listens for a fire going out in the wind and for hot ice cracking. */
  private fireScene(): FireScene | null {
    let burn = 0;
    let ember = 0;
    let sx = 0;
    const blowing = this.power === "wind" && this.pointer.down;
    const hot = this.power === "fire" || this.power === "ice";
    for (const b of this.burns.values()) {
      const s = b.s;
      const glow = s.burning + s.embers * 4;
      burn += s.burning;
      ember += s.embers;
      sx += glow * (b.box.left + b.box.width / 2);
      const was = this.heard.get(s);
      if (was) {
        const x = b.box.left + b.box.width / 2;
        if (blowing && was[0] > 0 && s.burning <= 0 && !this.whirl) powerSound.fire("snuff", x);
        if (hot && s.icy > 0 && s.cracked - was[1] > 0.002) powerSound.fire("shock", x);
        was[0] = s.burning;
        was[1] = s.cracked;
      } else this.heard.set(s, [s.burning, s.cracked]);
    }
    const shots = this.shots.filter((s) => s.power === "fire");
    const w = this.whirl;
    const inferno = this.time < this.infernoUntil;
    if (burn + ember < 0.002 && !shots.length && !w && !inferno) return null;
    const glow = burn + ember * 4;
    return {
      burn,
      ember,
      x: glow > 0 ? sx / glow : this.pointer.x,
      whirl: w ? { k: w.k, x: w.x } : null,
      inferno,
      shots: shots.map((s) => ({ key: s, x: s.x, size: Math.min(1.4, s.size) })),
    };
  }

  private orbStep(dt: number) {
    for (let i = this.orbs.length - 1; i >= 0; i--) {
      const o = this.orbs[i]!;
      const was = o.t;
      o.t += dt;
      if (this.calm || o.t >= o.life) {
        this.orbs.splice(i, 1);
        if (o.pop && !this.calm) {
          // With lightning in hand the blast below is silent: give the orb its own pop.
          if (this.power !== "fire" && !this.paused) powerSound.fire("pop", o.x);
          this.blast("fire", o.x, o.y, 0.35, o.m);
          this.sparkSpray(o.x, o.y, 10);
        }
        continue;
      }
      const lift = clamp(o.t / 0.15);
      o.x += o.vx * dt * lift;
      o.y = o.base - lift * (20 + 6 * Math.sin(o.t * 4.4 + o.seed));
      o.light =
        clamp(o.t / 0.12) *
        (o.pop ? 1 : clamp((o.life - o.t) / 0.25)) *
        (1 + 0.07 * Math.sin(o.t * 11 + o.seed) + 0.05 * Math.sin(o.t * 17));
      for (const { el, box } of this.within(o.x, o.y, 14)) {
        if (this.gone.has(el)) continue;
        const b = this.burnOf(el, box);
        const x = o.x - b.box.left,
          y = o.y - b.box.top;
        if (b.s.burning || this.burningCount < MAX_BURNING) b.s.heat(x, y, 14, dt * 2.5 * o.m);
        b.s.sear(x, y, 14, dt * 0.4 * o.m);
        if (Math.floor(o.t / 0.3) > Math.floor(was / 0.3)) this.electrify(box, o.x, o.y, 0.3);
      }
      if (Math.floor(o.t / 0.12) > Math.floor(was / 0.12)) this.sparkSpray(o.x, o.y, rand(1, 2));
    }
  }

  /** Includes every segment of a forked-looking leader's main path, even
   * when neither end is inside the steam. Never read pixels back from the GPU. */
  private thunder(x: number, y: number, m: number, path?: number[]) {
    // A leader can pierce several overlapping puffs of the same plume.
    // Keep feeding the closest channel rather than raining several times
    // through the same patch of air on every frame of a held leash.
    let closest: Cloud | undefined;
    let best = Infinity;
    for (const cloud of this.traces.clouds) {
      if (cloud.mass < 0.6) continue;
      const d = (cloud.x - x) ** 2 + (cloud.y - y) ** 2;
      if (d >= best) continue;
      let crosses = d < (cloud.r + 40) ** 2;
      if (path)
        for (let i = 2; !crosses && i < path.length; i += 2) {
          const ax = path[i - 2]!,
            ay = path[i - 1]!,
            dx = path[i]! - ax,
            dy = path[i + 1]! - ay;
          const u = clamp(((cloud.x - ax) * dx + (cloud.y - ay) * dy) / (dx * dx + dy * dy || 1));
          crosses = (ax + u * dx - cloud.x) ** 2 + (ay + u * dy - cloud.y) ** 2 < cloud.r ** 2;
        }
      if (crosses) {
        best = d;
        closest = cloud;
      }
    }
    if (!closest || closest.storm) return;
    const c = closest;
    if (
      this.traces.clouds.some(
        (other) => other.storm && Math.hypot(other.x - c.x, other.y - c.y) < Math.max(c.r, other.r),
      )
    )
      return;
    const targets = [...this.within(c.x, c.y + 200, c.r)].filter((h) => !this.gone.has(h.el));
    const duration = this.awake ? 2 : 1.2;
    const q = this.combo("thunder", c.x, c, duration + 0.6, (still) => {
      if (still) {
        for (const h of targets) this.rainOn(h, c, m, true);
        c.mass *= 0.4;
      }
    });
    if (!q) return;
    c.storm = {
      age: 0,
      next: 0,
      arcs: this.awake ? 9 : Math.floor(rand(4, 8)),
      duration,
      targets,
      m,
    };
    this.localLight(c.x, c.y, c.r * 1.3, 0.5, 0.58);
  }

  private rainOn(h: Hit, c: Cloud, m: number, still: boolean) {
    if (!h.el.isConnected || this.gone.has(h.el)) return;
    const { s, box } = this.burnOf(h.el, h.box);
    const x = clamp(c.x - box.left, 4, box.width - 4),
      y = clamp(c.y + 200 - box.top, 4, box.height - 4);
    this.electrify(box, x + box.left, y + box.top, still ? 0.6 : 1.2);
    s.fracture(x, y, 14, 0.3);
    if (still) s.soak(x, y, 32, 0.3);
    else if (s.conductive) this.chain(h.el, x + box.left, y + box.top, m, 0.5);
  }

  private stormStep(c: Cloud, dt: number) {
    const s = c.storm!;
    const was = s.age;
    s.age += dt;
    if (this.calm) {
      for (const h of s.targets) this.rainOn(h, c, s.m, true);
    } else {
      for (let i = Math.ceil(was / 0.07); i < s.targets.length && i * 0.07 < s.age; i++)
        this.rainOn(s.targets[i]!, c, s.m, false);
      if (s.arcs && s.age >= s.next) {
        const a = rand(0, TAU),
          r = rand(15, Math.min(55, c.r * 0.52)),
          u = rand(-0.32, 0.32) * c.r;
        const dx = Math.cos(a),
          dy = Math.sin(a);
        this.addBolt(
          strike(
            c.x - dx * r - dy * u,
            c.y - dy * r + dx * u,
            c.x + dx * r - dy * u,
            c.y + dy * r + dx * u,
            1,
            0.5,
            0.12,
          ),
        );
        s.arcs--;
        s.next += rand(0.09, 0.2);
      }
      if (s.age > 0.2) {
        const rate = (this.awake ? 110 : 75) * this.quality;
        for (let i = Math.floor(s.age * rate) - Math.floor(was * rate); i > 0; i--) {
          const f = rand(-0.86, 0.86);
          const y = c.y + c.r * 0.38 * Math.sqrt(1 - f * f);
          const target = s.targets[Math.floor(Math.random() * s.targets.length)]?.box;
          const depth = target
            ? clamp(target.top + rand(0.15, 0.75) * target.height - y, 26, 320)
            : rand(100, 245);
          this.emit({
            kind: Kind.Drop,
            x: c.x + f * c.r,
            y,
            vx: rand(-22, 22) + this.drift.x * 0.4,
            vy: rand(75, 170),
            size: rand(1, 2.2),
            life: 0.9,
            rain: y + depth,
          });
        }
      }
      if (s.age < s.duration + 0.2) return;
    }
    c.mass *= 0.4;
    delete c.storm;
  }

  private localLight(
    x: number,
    y: number,
    r: number,
    strength: number,
    life: number,
    warm = false,
  ) {
    if (!this.lightOnce(Math.PI * r * r, strength)) strength = 0.075;
    if (!this.calm) this.lights.push({ x, y, t: 0, life, r, strength, warm });
  }

  private drawReactions(g: CanvasRenderingContext2D) {
    g.save();
    g.globalCompositeOperation = "lighter";
    g.globalCompositeOperation = "source-over";
    g.lineCap = "round";
    for (const b of this.bits) {
      if (b.orbit === "dust" || b.orbit === "ice") {
        g.globalAlpha = (b.x < this.pointer.x ? 0.7 : 0.28) * clamp((b.life - b.age) * 3);
        g.lineWidth = b.size * 0.76;
        g.strokeStyle = b.orbit === "dust" ? "rgb(216,197,165)" : "rgb(181,213,242)";
        g.beginPath();
        g.moveTo(b.x, b.y);
        g.lineTo(b.x - b.vx * 0.025, b.y - b.vy * 0.025);
        g.stroke();
        continue;
      }
      if (b.orbit !== "water" || !b.trail) continue;
      g.strokeStyle = "rgb(172,208,232)";
      const t = b.trail;
      g.lineWidth = clamp(
        2.5 * Math.sqrt(Math.hypot(b.x - this.pointer.x, b.y - this.pointer.y) / 160),
        0.5,
        3,
      );
      g.globalAlpha = 0.27;
      g.beginPath();
      g.moveTo(t[0]!, t[1]!);
      for (let i = 2; i < t.length; i += 2) g.lineTo(t[i]!, t[i + 1]!);
      g.stroke();
    }
    g.globalCompositeOperation = "lighter";
    for (const l of this.lights) {
      const { x, y, r } = l;
      g.globalAlpha = Math.min(0.25, l.strength * clamp(l.t / 0.08) * (1 - l.t / l.life));
      g.drawImage(l.warm ? this.warm : this.electric, x - r, y - r, 2 * r, 2 * r);
    }
    for (const o of this.orbs) {
      g.globalAlpha = clamp(o.light);
      g.drawImage(this.flames[SHADES - 1]!, o.x - 28, o.y - 28, 56, 56);
      g.globalAlpha = 0.36 * o.light;
      g.drawImage(this.warm, o.x - 72, o.y - 72, 144, 144);
    }
    g.restore();
  }

  /** The fire whirl: follows the cursor, lights what its foot passes over, and dies down without wind
   *  or anything to burn. */
  private whirlStep(dt: number) {
    const w = this.whirl;
    const c = this.pointer;
    if (this.power === "void" && c.down && this.time >= this.collapseAt) {
      this.collapseAt = Infinity;
      this.infernoUntil = this.time + 2;
      const core = 7 + 15 * this.open;
      if (!this.calm) {
        this.localLight(c.x, c.y, core * 4, 0.34, 0.48, true);
        this.ring(c.x, c.y, core * 4, 0.6, [255, 195, 118], 3);
        for (let j = 0; j < 4 && this.shots.length < MAX_SHOTS; j++) {
          const a = (j * Math.PI) / 2 + this.time;
          this.shots.push({
            power: "fire",
            x: c.x,
            y: c.y,
            vx: 490 * Math.cos(a),
            vy: 490 * Math.sin(a),
            t: 0,
            m: this.might,
            size: 0.55,
            cinderLife: 0.35 * Math.sqrt(this.might),
            skip: this.under(c.x, c.y)?.el ?? null,
          });
        }
      }
    }
    if (this.power === "void" && this.time < this.infernoUntil) this.fed = 1.8;
    if (!w) return;
    if (w.eaten) {
      if (this.power === "void" && c.down) {
        w.eaten.x = c.x;
        w.eaten.y = c.y;
      }
      const dx = w.eaten.x - w.x,
        dy = w.eaten.y - w.y;
      w.x += dx * (1 - Math.exp(-3 * dt));
      w.y += dy * (1 - Math.exp(-3 * dt));
      w.spin += dt * 10;
      this.fed = Math.min(1.8, this.fed + w.k * 0.9 * dt);
      w.k -= 1.2 * dt;
      if (w.k < 0.1 || this.calm) {
        this.whirl = null;
        this.collapseAt = this.time + 0.22;
        return;
      }
      for (
        let i = Math.floor(dt * (this.gpu ? 10 : 90) * this.quality + Math.random());
        i > 0;
        i--
      ) {
        const up = rand(0.25, 1) * 230 * w.k;
        this.emit({
          kind: Math.random() < 0.45 ? Kind.Spark : Kind.Flame,
          x: w.x + dx * 0.3 + rand(-18, 18),
          y: w.y - up,
          vx: dx * 3 + rand(-90, 90),
          vy: (dy + up) * 2,
          life: 0.52,
          size: rand(3, 10),
        });
      }
      return;
    }
    w.age += dt;
    const blown = this.power === "wind" && c.down && !this.paused && c.x > -1e4;
    let fuel = 0;
    for (const { el } of this.within(w.x, w.y, 130)) fuel += this.burns.get(el)?.s.burning ?? 0;
    const target = blown && (fuel > 4 || w.age < 2.5) ? Math.min(1.35, Math.sqrt(this.might)) : 0;
    w.k += (target - w.k) * (1 - Math.exp(-dt * (target ? 2.2 : 1.6)));
    w.spin += dt * (4 + 4 * w.k);
    if (blown) {
      const pull = 1 - Math.exp(-dt * 5);
      w.x += (c.x - w.x) * pull;
      w.y += (c.y + 70 - w.y) * pull;
    }
    if (!target && w.k < 0.03) {
      this.whirl = null;
      return;
    }
    if (target) {
      const foot = 46 * w.k;
      for (const { el, box, k } of this.within(w.x, w.y, foot)) {
        if (this.burningCount >= MAX_BURNING && !this.burns.get(el)?.s.burning) continue;
        this.burnOf(el, box).s.heat(w.x - box.left, w.y - box.top, foot, dt * 3.5 * k * w.k);
      }
      // Tangential pairs peel off the rotating column. Share the projectile
      // budget with hand-fired shots, but never evict one to make room.
      w.eject -= dt;
      if (w.eject <= 0) {
        w.eject += 0.34 / Math.max(0.75, w.k);
        const angle = 0.75 * Math.sin(w.spin);
        const far = Math.sqrt(this.might);
        for (const side of [-1, 1]) {
          if (this.shots.length >= MAX_SHOTS) break;
          const x = w.x + side * 14 * w.k,
            y = w.y - 70 - side * 16 * w.k;
          this.shots.push({
            power: "fire",
            x,
            y,
            t: 0,
            size: 0.55,
            m: this.might,
            vx: side * Math.cos(angle) * 490,
            vy: side * Math.sin(angle) * 490,
            skip: this.under(x, y)?.el ?? null,
            cinderLife: 0.35 * far,
          });
        }
      }
    }
    const count = (rate: number) => Math.floor(rate * dt + Math.random());
    for (let i = count(70 * w.k); i > 0; i--) {
      const a = rand(0, TAU);
      const up = rand(0, 220) * w.k;
      this.emit({
        kind: Kind.Spark,
        x: w.x + Math.cos(a) * (18 + up * 0.2),
        y: w.y - up,
        vx: -Math.sin(a) * rand(160, 320),
        vy: -rand(180, 420),
        life: rand(0.5, 1.1),
        size: rand(1.5, 3),
      });
    }
    if (!this.gpu)
      for (let i = count(260 * w.k); i > 0; i--) {
        const up = rand(0, 260) * w.k;
        const a = w.spin * 2 + up * 0.05 + rand(-0.6, 0.6);
        this.emit({
          kind: Kind.Flame,
          x: w.x + Math.cos(a) * (12 + up * 0.22),
          y: w.y - up,
          vx: -Math.sin(a) * 260,
          vy: -rand(120, 260),
          life: rand(0.25, 0.5),
          size: rand(12, 22),
        });
      }
    if (target) touchScene(this.touch("fire", w.x, w.y - 90 * w.k, 120 * w.k, 1, 0, -300), dt);
  }

  /** What a bolt hit stays charged for a moment: small arcs crawl over it, longest where it is wet. */
  private crawlStep(dt: number) {
    if (!this.crawls.length) return;
    this.crawls = this.crawls.filter((q) => (q.t += dt) < q.life);
    if (this.calm) return;
    for (const q of this.crawls) {
      const left = 1 - q.t / q.life;
      if (Math.random() > dt * 26 * left) continue;
      const { box } = q;
      const reach = 20 + 130 * (q.t / q.life);
      // Along the surface, or along its edge, where charge gathers.
      const x0 = clamp(q.x + rand(-reach, reach), box.left + 2, box.right - 2);
      const edge = Math.random() < 0.2;
      const y0 = edge
        ? Math.random() < 0.5
          ? box.top + 1
          : box.bottom - 1
        : clamp(q.y + rand(-reach, reach), box.top + 2, box.bottom - 2);
      const x1 = clamp(x0 + rand(10, 80) * (Math.random() < 0.5 ? -1 : 1), box.left, box.right);
      const y1 = edge ? y0 : clamp(y0 + rand(-46, 46), box.top, box.bottom);
      if (Math.hypot(x1 - x0, y1 - y0) < 8) continue;
      this.addBolt(strike(x0, y0, x1, y1, (0.1 + 0.3 * left) * rand(0.4, 1.2), 0.6, 0.09));
    }
  }

  /** Moves every bit on: its own motion, then what the power at the cursor does to it. */
  private move(dt: number, h: number, here: boolean) {
    const c = this.pointer;
    const wind = this.power === "wind" && here;
    const pulling = this.open > 0.05;
    const reach = 80 + 220 * this.open;
    const back = this.power === "rewind" && here && c.down;
    const [ax, ay] = this.aim([0, 0]);
    const time = this.time;
    const keep = (b: Bit): boolean => {
      b.age += dt;
      if (b.orbit === "pearl" && (!pulling || this.calm || b.age >= b.life)) return false;
      if (b.age >= b.life && b.kind !== Kind.Bead && b.kind !== Kind.Hang) {
        this.end(b);
        return false;
      }
      if (pulling && (b.orbit || (this.drenched > 0.3 && waterBit(b.kind))) && !this.calm) {
        const dx = c.x - b.x,
          dy = c.y - b.y,
          d = Math.hypot(dx, dy);
        if (d < reach) {
          if (!b.orbit && d < 160) {
            const contact = this.beads.get(b);
            if (contact) this.detach(b, contact.surface);
            b.kind = Kind.Drop;
            b.turn = 0;
            b.orbit = "water";
            b.trail = [b.x, b.y];
            b.size = Math.min(2.2, b.size);
            b.life = Math.max(b.life, b.age + 0.9);
          }
          if (b.orbit && b.orbit !== "spray") return this.orbit(b, dx, dy, d, dt);
        }
        if (b.orbit === "pearl") return false;
      }
      if (b.orbit === "water") {
        delete b.orbit;
        b.trail = null;
      }
      if (b.locked && b.age >= 0.5) {
        b.kind = Kind.Shard;
        b.locked = false;
      }
      switch (b.kind) {
        case Kind.Flame: {
          // Buoyant, slowed by the air, and pushed about by a moving flow so flames lick and sway.
          const u = b.age / b.life;
          b.vy -= 420 * dt;
          b.vx *= 1 - Math.min(1, 1.6 * dt);
          b.vy *= 1 - Math.min(1, 1.2 * dt);
          const flow =
            Math.sin(b.y * 0.045 + time * 3.1 + b.seed) +
            0.6 * Math.sin(b.y * 0.11 - time * 5.3 + b.x * 0.02);
          b.vx += flow * 240 * dt;
          b.size *= 1 + 0.9 * dt;
          // It heats whatever it is passing over.
          const hit = this.under(b.x, b.y);
          if (hit) {
            const burn = this.burnOf(hit.el, hit.box);
            const thrown = b.turn === THROWN;
            burn.s.heat(
              b.x - hit.box.left,
              b.y - hit.box.top,
              thrown ? 10 : 7,
              dt * (thrown ? 6 : 3.2) * (1 - u),
            );
          }
          break;
        }
        case Kind.Ash:
          // A flake of ash: carried up a little by the heat, then fluttering down.
          b.vy += (40 - b.vy) * Math.min(1, 1.5 * dt);
          b.vx += Math.sin(time * 4 + b.seed) * 60 * dt;
          b.vx *= 1 - Math.min(1, 1.2 * dt);
          break;
        case Kind.Smoke:
        case Kind.Steam:
          b.vy -= 50 * dt;
          b.vx *= 1 - Math.min(1, 0.8 * dt);
          b.x += Math.sin(b.age * 3 + b.seed) * 14 * dt;
          b.size *= 1 + 1.1 * dt;
          break;
        case Kind.Mist:
          b.vx *= 1 - Math.min(1, 1.5 * dt);
          b.vy *= 1 - Math.min(1, 1.5 * dt);
          b.size *= 1 + 0.8 * dt;
          break;
        case Kind.Fog:
          // Cold air is heavy: it slows and sinks, spreading as it goes.
          b.vx *= 1 - Math.min(1, 1.6 * dt);
          b.vy = b.vy * (1 - Math.min(1, 1.6 * dt)) + 50 * dt;
          b.size *= 1 + 0.7 * dt;
          break;
        case Kind.Spark:
          b.vy += 160 * dt;
          b.vx *= 1 - Math.min(1, 0.6 * dt);
          break;
        case Kind.Zap:
          b.vy += 300 * dt;
          b.vx *= 1 - Math.min(1, 1.5 * dt);
          break;
        case Kind.Drop:
          b.vy = b.turn === RUNS ? Math.min(2400, b.vy + G_DRIP * dt) : b.vy + 760 * dt;
          b.vx *= 1 - Math.min(1, 0.4 * dt);
          if (b.y > h + 20) return false;
          break;
        case Kind.Splash:
        case Kind.Shard:
          b.vy += (b.plate ? 760 : 900) * dt;
          b.vx *= 1 - Math.min(1, 0.8 * dt);
          if (b.y > h) return false;
          break;
        case Kind.Frost:
          // Crystals slow fast in the air and settle, twinkling as they turn.
          b.vx *= 1 - Math.min(1, 2.4 * dt);
          b.vy = b.vy * (1 - Math.min(1, 2.4 * dt)) + 30 * dt;
          break;
        case Kind.Dust:
          b.vx *= 1 - Math.min(1, 0.9 * dt);
          b.vy = b.vy * (1 - Math.min(1, 0.9 * dt)) + 20 * dt;
          break;
        case Kind.Air: {
          // Curling streamlines: the air turns as it slows.
          b.vx *= 1 - Math.min(1, 1.4 * dt);
          b.vy *= 1 - Math.min(1, 1.4 * dt);
          const a = b.turn * dt;
          const vx = b.vx * Math.cos(a) - b.vy * Math.sin(a);
          b.vy = b.vx * Math.sin(a) + b.vy * Math.cos(a);
          b.vx = vx;
          break;
        }
        case Kind.Bead:
          return this.bead(b, dt);
        case Kind.Hang:
          return this.hang(b, dt);
        case Kind.Mote:
          if (back) {
            // Drawn back into the cursor, turning the wrong way round, as if time ran backwards.
            const dx = c.x - b.x;
            const dy = c.y - b.y;
            const d = Math.hypot(dx, dy) || 1;
            if (d < 8) return false;
            b.vx += ((dx / d) * 900 + (dy / d) * 500) * dt;
            b.vy += ((dy / d) * 900 - (dx / d) * 500) * dt;
          }
          b.vx *= 1 - Math.min(1, 2 * dt);
          b.vy *= 1 - Math.min(1, 2 * dt);
          break;
        case Kind.Return:
          // Returned matter unfurls in the opposite direction to infall.
          if (b.turn) {
            const a = dt * b.turn * (1 - b.age / b.life);
            const vx = b.vx * Math.cos(a) - b.vy * Math.sin(a);
            b.vy = b.vx * Math.sin(a) + b.vy * Math.cos(a);
            b.vx = vx;
          }
          break;
        case Kind.Glint:
        case Kind.Ripple:
        case Kind.Burst:
          return true;
      }
      if (
        !this.gpu &&
        (b.kind === Kind.Smoke ||
          b.kind === Kind.Steam ||
          b.kind === Kind.Fog ||
          b.kind === Kind.Mist)
      ) {
        b.vx += 0.6 * dt * this.drift.x;
        b.vy += 0.6 * dt * this.drift.y;
      }
      if (b.kind === Kind.Drop || b.kind === Kind.Mist || b.kind === Kind.Splash) this.carry(b, dt);
      else if (wind && b.kind !== Kind.Air) {
        const d = Math.hypot(b.x - c.x, b.y - c.y);
        if (d < 220) {
          const k = (1 - d / 220) * (c.down ? 1 : 0.3);
          const nx = d > 1 ? (b.x - c.x) / d : 0;
          const ny = d > 1 ? (b.y - c.y) / d : -1;
          b.vx += (nx * 900 + ax * 700) * k * dt;
          b.vy += (ny * 900 + ay * 700) * k * dt;
          // A flame in a strong wind is blown out.
          if (b.kind === Kind.Flame) {
            b.age += dt * 3.5 * k;
            // Remove it this frame. A negative (1 - age / life) has no fractional-power shade.
            if (b.age >= b.life) return false;
          }
        }
      }
      if (pulling) {
        const dx = c.x - b.x;
        const dy = c.y - b.y;
        const d = Math.hypot(dx, dy) || 1;
        if (d < reach) {
          // Pulled in, swirling round on the way, and swallowed at the middle.
          if (d < 8 + 8 * this.open) return false;
          const k = (1 - d / reach) ** 0.6 * this.open;
          b.vx += ((dx / d) * 1900 - (dy / d) * 1100) * k * dt;
          b.vy += ((dy / d) * 1900 + (dx / d) * 1100) * k * dt;
          b.vx *= 1 - Math.min(1, 1.2 * k * dt);
          b.vy *= 1 - Math.min(1, 1.2 * k * dt);
        }
      }
      if (b.plate) {
        const hit = this.under(b.x, b.y);
        if (hit && hit.el !== b.plate && !this.gone.has(hit.el)) {
          this.landPlate(hit, b.x, b.y);
          return false;
        }
      }
      if (b.rain !== undefined && b.kind === Kind.Drop && b.y >= b.rain) {
        this.land(b);
        return false;
      }
      if (b.kind === Kind.Drop && b.turn === RUNS) {
        // Traverse the whole path before drawing, including the first and last sample.
        const steps = Math.max(1, Math.ceil((Math.hypot(b.vx, b.vy) * dt) / 12));
        for (let j = 0; j <= steps; j++) {
          if (j) {
            b.x += (b.vx * dt) / steps;
            b.y += (b.vy * dt) / steps;
          }
          if (b.y > h + 20) return false;
          if (this.under(b.x, b.y)) {
            this.land(b);
            return false;
          }
        }
        return true;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.trail) {
        b.trail.push(b.x, b.y);
        if (b.trail.length > (this.quality < 0.7 ? 8 : 16)) b.trail.splice(0, 2);
      }
      return true;
    };
    // In place, and keeping what the moving bits give off as they go (steam, splashes, beads): those
    // are added at the end while the loop runs, and move from the next frame.
    const bits = this.bits;
    const len = bits.length;
    let n = 0;
    let flames = 0;
    for (let i = 0; i < len; i++) {
      const b = bits[i]!;
      if (keep(b)) {
        bits[n++] = b;
        if (b.kind === Kind.Flame) flames++;
      }
    }
    for (let i = len; i < bits.length; i++) {
      const b = bits[i]!;
      bits[n++] = b;
      if (b.kind === Kind.Flame) flames++;
    }
    bits.length = n;
    this.flameCount = flames;
    this.mergeBeads();
  }

  /** Keep contact with the same surface through a scan, even while the control moves. */
  private attach(b: Bit, surface: Burn) {
    surface.attached++;
    this.beads.set(b, {
      surface,
      box: surface.box,
      sliding: false,
      shed: rand(6, 10),
      wobble: 0,
      speed: 0,
      dx: 0,
      dy: 0,
    });
  }

  private addBead(surface: Burn, x: number, y: number, size: number, dirt: number) {
    if (this.beads.size >= BEADS) return false;
    const b = this.emit({ kind: Kind.Bead, x, y, vx: 0, vy: 0, life: rand(25, 45), size, dirt });
    if (!b) return false;
    this.attach(b, surface);
    return true;
  }

  private detach(b: Bit, surface: Burn) {
    surface.attached--;
    this.beads.delete(b);
    this.hangs.delete(b);
  }

  /** Pool incoming water on the lip of this control only. The fluid still on the face
   *  moves into the pendant over the first few tenths of a second. */
  private gather(surface: Burn, x: number, dirt: number, bead?: Bit) {
    const { box, radius } = surface;
    x = clamp(x, box.left + radius, box.right - radius);
    let near: Bit | undefined;
    let distance = 6;
    for (const [other, h] of this.hangs) {
      const d = Math.abs(other.x - x);
      if (h.surface === surface && d <= distance) {
        near = other;
        distance = d;
      }
    }
    if (near) {
      this.feed(near, bead?.size ?? 1.9, dirt);
      if (bead) this.detach(bead, surface);
      return false;
    }
    if (this.hangs.size >= HANGS) return !!bead;
    const b =
      bead ??
      this.emit({
        kind: Kind.Hang,
        x,
        y: box.bottom,
        vx: 0,
        vy: 0,
        life: rand(25, 45),
        size: rand(1.6, 2.2),
        dirt,
      });
    if (!b) return false;
    if (bead) this.beads.delete(bead);
    else surface.attached++;
    b.kind = Kind.Hang;
    b.turn = b.age = b.vy = 0;
    b.x = x;
    b.y = box.bottom;
    this.hangs.set(b, {
      surface,
      offset: x - box.left,
      limit: rand(4.2, 5),
      arrive: rand(0.1, 0.2),
      recoil: 0,
    });
    return true;
  }

  private feed(b: Bit, r: number, dirt: number) {
    const v = b.size ** 3,
      add = r ** 3;
    b.dirt = (b.dirt * v + dirt * add) / (v + add);
    b.size = Math.cbrt(v + add);
    const contact = this.beads.get(b);
    if (contact) contact.wobble = 0.12;
  }

  private hang(b: Bit, dt: number) {
    const h = this.hangs.get(b)!;
    const { surface, arrive, limit } = h;
    const { box, radius } = surface;
    b.x = box.left + clamp(h.offset, radius, box.width - radius);
    const lip = box.bottom;
    if (!this.evaporate(b, surface, dt)) return false;
    b.vx *= Math.exp(-dt * 5);
    const r = b.size;
    if (b.turn === 0) {
      b.y = lip;
      if (b.age >= arrive) {
        b.age = 0;
        b.turn = 1;
      }
    } else if (b.turn === 1) {
      const omega = TAU * 11;
      const pull =
        b.age < 0.25 ? h.recoil * Math.exp(-0.4 * omega * b.age) * Math.sin(omega * b.age) : 0;
      b.y = lip + 0.6 * r * (h.recoil ? 1 : clamp(b.age / SWELL)) - pull;
      if (r >= limit && b.age >= SWELL) {
        b.turn = 2;
        b.age = 0;
      }
    } else {
      b.y = lip + r * (0.6 + 0.6 * clamp(b.age / NECK) ** 2);
      if (b.age >= NECK) {
        const size = r * Math.cbrt(0.85);
        const vy = rand(60, 120);
        const vx = b.vx + 0.3 * this.windAt(b.x, b.y)[0];
        const drop = this.emit({
          kind: Kind.Drop,
          turn: RUNS,
          x: b.x,
          y: b.y,
          vx,
          vy,
          life: 3,
          size,
          dirt: b.dirt,
        });
        if (!drop) return true;
        if (Math.random() < 0.5)
          this.emit({
            kind: Kind.Drop,
            turn: RUNS,
            x: b.x,
            y: Math.max(lip + 0.2, b.y - rand(3, 5)),
            vx,
            vy: vy * 0.8,
            life: 3,
            size: rand(0.2, 0.35) * size,
            dirt: b.dirt,
          });
        b.size = r * Math.cbrt(0.15);
        b.turn = 1;
        b.age = 0;
        b.y = lip + 0.6 * b.size;
        h.recoil = 0.35 * r;
      }
    }
    return true;
  }

  /** Exposure and the brief oscillation after separation are identical on both renderers. */
  dropShape(b: Bit) {
    const running = b.turn === RUNS;
    const r = running ? b.size : 0.5 + 0.42 * b.size;
    const speed = Math.hypot(b.vx, b.vy);
    const exposure = speed * 0.014;
    const wobble =
      running && b.age < 0.25 ? 0.12 * r * Math.sin(TAU * 14 * b.age) * Math.exp(-6 * b.age) : 0;
    const time = 0.014 + wobble / Math.max(1, speed);
    const fade =
      running || this.airborne.has(b) ? clamp((2 * r) / Math.max(0.01, exposure), 0.35, 1) : 1;
    return { r, speed, time, fade };
  }

  /** Shared geometry for the full resolution lenses and the canvas fallback. Leave
   *  room for a narrowing thread by retracting the broad upper end as the neck forms. */
  pendant(b: Bit) {
    const h = this.hangs.get(b)!;
    const lip = h.surface.box.bottom;
    const swell = b.turn === 0 ? 0 : b.turn === 1 && !h.recoil ? clamp(b.age / SWELL) : 1;
    const r = b.size * (0.8 + 0.2 * swell);
    const neck = b.turn === 2 ? clamp(b.age / NECK) : 0;
    const half = 0.4 * b.size * (1 - swell);
    const foot = h.recoil && b.turn === 1 ? 0 : clamp((b.size - 1.4) / 3) * (0.45 + neck * 0.3);
    return {
      lip,
      r,
      half,
      foot,
      tail: lip + (b.y - lip) * neck,
      neck: 0.45 * r * (1 - neck) ** (2 / 3),
    };
  }

  private evaporate(b: Bit, surface: Burn, dt: number) {
    const c = this.pointer;
    let rate = 0.04;
    if (this.blowing) {
      const reach = (c.down ? 240 : 60) * Math.sqrt(this.might);
      rate += 0.4 * clamp(1 - Math.hypot(b.x - c.x, b.y - c.y) / reach) * (c.down ? 1 : 0.3);
    }
    // Life is a drying time. A large drop still has to lose its last fraction visibly.
    b.size -= dt * (rate + (b.age > b.life ? 0.8 : 0));
    if (b.size > 0 && this.burns.get(surface.el) === surface) return true;
    this.detach(b, surface);
    return false;
  }

  private slide(b: Bit, state: Contact, lx: number, ly: number, dt: number) {
    const { s } = state.surface;
    const { pin, slope } = pinAt(lx, ly);
    const wet = s.wetAt(lx, ly);
    const rc = 3.4 * Math.sqrt(1 + 1.2 * pin * (1 - 0.6 * wet));
    if (b.size > rc) state.sliding = true;
    else if (b.size < 0.85 * rc) state.sliding = false;
    const target = state.sliding ? clamp(90 * ((b.size / rc) ** 2 - 1), 0, 260) : 0;
    state.speed += (target - state.speed) * Math.min(1, dt / 0.04);
    if (state.speed < 0.01) state.speed = 0;
    b.vy = state.speed;
    b.vx = clamp(-4 * slope, -0.08, 0.08) * state.speed;
    state.wobble = Math.max(0, state.wobble - dt);
    this.blowBead(b, state, dt);
    if (!b.vx && !b.vy) return;
    s.soak(lx, ly, 0.6 * b.size + 1, dt * 0.4);
    if (b.vy > 156) {
      state.shed -= Math.hypot(b.vx, b.vy) * dt;
      if (state.shed <= 0) {
        state.shed += rand(6, 10);
        const pearl = b.size * 0.25;
        const y = b.y - 1.25 * b.size;
        if (
          y <= state.surface.box.top + pearl ||
          !this.addBead(state.surface, b.x, y, pearl, b.dirt)
        )
          s.soak(lx, ly, b.size, pearl ** 3 * 0.04);
        b.size = Math.cbrt(b.size ** 3 - pearl ** 3);
      }
    }
  }

  beadTail(b: Bit): [number, number] {
    if (b.orbit === "pearl") return [0, 0];
    const { wobble, dx, dy } = this.beads.get(b)!;
    const pulse = (0.18 * b.size * Math.sin((TAU * wobble) / 0.12) * wobble) / 0.12;
    return [dx + b.vx * 0.021, dy + 0.15 * b.size + b.vy * 0.021 + pulse];
  }

  private candidates: Bit[] = [];
  private mergeBeads() {
    if (this.beads.size < 2) return;
    const list = this.candidates;
    for (const b of this.beads.keys()) list.push(b);
    let merged = false;
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!;
      if (!a.size) continue;
      const state = this.beads.get(a)!;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j]!;
        const dx = b.x - a.x;
        const reach = 0.9 * (a.size + b.size);
        if (!b.size || Math.abs(dx) >= reach) continue;
        const dy = b.y - a.y;
        if (dx * dx + dy * dy >= reach * reach) continue;
        const other = this.beads.get(b)!;
        if (state.surface !== other.surface) continue;
        const weight = b.size ** 3 / (a.size ** 3 + b.size ** 3);
        this.feed(a, b.size, b.dirt);
        a.x += dx * weight;
        a.y += dy * weight + 0.15 * a.size;
        state.speed += (other.speed - state.speed) * weight;
        a.age = Math.min(a.age, b.age);
        this.detach(b, other.surface);
        b.size = 0;
        merged = true;
      }
    }
    list.length = 0;
    if (merged) this.bits = this.bits.filter((b) => b.kind !== Kind.Bead || b.size > 0);
  }

  private bead(b: Bit, dt: number) {
    const state = this.beads.get(b)!;
    const { surface } = state;
    const { box, s, radius } = surface;
    b.x += box.left - state.box.left;
    b.y += box.top - state.box.top;
    state.box = box;
    if (!this.evaporate(b, surface, dt)) return false;
    const lx = b.x - box.left,
      ly = b.y - box.top;
    const heat = s.heatAt(lx, ly);
    if (heat > 0.18) {
      b.size -= 8 * dt * heat;
      if (b.size <= 0) {
        this.detach(b, surface);
        return false;
      }
      if (Math.random() < dt * 6) this.puffs(Kind.Steam, b.x, b.y - 6, 0.17);
    }
    this.slide(b, state, lx, ly, dt);
    const r = Math.min(b.size, box.width / 2, box.height / 2);
    const x = b.x + b.vx * dt;
    b.y = Math.max(box.top + r, b.y + b.vy * dt);
    if (
      (x < box.left + r && state.dx < 0 && b.vx < 0) ||
      (x > box.right - r && state.dx > 0 && b.vx > 0)
    ) {
      this.detach(b, surface);
      b.x = x < box.left + r ? box.left - 0.1 : box.right + 0.1;
      b.kind = Kind.Drop;
      b.turn = RUNS;
      b.age = 0;
      b.life = 3;
      return true;
    }
    b.x = clamp(x, box.left + r, box.right - r);
    if (b.x !== x) b.vx = 0;
    // Follow the inset arc towards its bottom tangent. At the top, simply clamp to it.
    const inner = Math.max(0, radius - r);
    const cx = clamp(b.x, box.left + radius, box.right - radius);
    const dx = b.x - cx;
    if (dx && inner > 0) {
      const height = Math.sqrt(Math.max(0, inner * inner - dx * dx));
      b.y = Math.max(b.y, box.top + radius - height);
      const cy = box.bottom - radius;
      if (b.y >= cy + height) {
        const angle = Math.max(
          0,
          Math.atan2(Math.abs(dx), height) - (Math.max(0, b.vy) * dt) / inner,
        );
        b.x = cx + Math.sign(dx) * inner * Math.sin(angle);
        b.y = cy + inner * Math.cos(angle);
      }
    }
    if (b.y + r >= box.bottom - 1 && b.x >= box.left + radius && b.x <= box.right - radius) {
      b.y = box.bottom - r;
      return this.gather(surface, b.x, b.dirt, b);
    }
    return true;
  }

  /** A bit's end: drops and crystals land on what is under them. */
  private end(b: Bit) {
    if (b.kind === Kind.Drop && b.turn !== RUNS && !b.orbit) this.land(b);
    else if (b.kind === Kind.Frost) {
      const hit = this.under(b.x, b.y);
      if (!hit) return;
      const s = this.burnOf(hit.el, hit.box).s;
      const lx = b.x - hit.box.left;
      const ly = b.y - hit.box.top;
      // A crystal landing leaves a little powder snow, and its cold.
      s.dust(lx, ly, 7, 0.15);
      const steam = s.freeze(lx, ly, 9, 0.24);
      if (steam > 0.06) this.puffs(Kind.Steam, b.x, b.y - 8, steam);
    }
  }

  /** A drop landing: it splashes, wets and cools the spot (boiling off on anything hot), and now and
   *  then stays as a bead or sends a ring out. */
  private land(b: Bit) {
    const hit = this.under(b.x, b.y);
    const running = b.turn === RUNS;
    const speed = clamp(0.12 * Math.hypot(b.vx, b.vy), 80, 260);
    const drift = running ? 0.3 * this.windAt(b.x, b.y)[0] : 0;
    for (let i = running ? 2 + Math.floor(Math.random() * 3) : hit ? 3 : 2; i > 0; i--) {
      const angle = running ? rand(TAU / 12, TAU / 6) * (i % 2 ? 1 : -1) : 0;
      this.emit({
        kind: Kind.Splash,
        x: b.x,
        y: b.y,
        vx: running ? drift + speed * Math.sin(angle) : -b.vx * 0.08 + rand(-80, 80),
        vy: running ? -speed * Math.cos(angle) : -rand(50, 160),
        life: rand(0.16, 0.3),
        size: running ? rand(0.15, 0.3) * b.size * 2.5 : rand(0.7, 1.3),
      });
    }
    if (!hit) return;
    const s = this.burnOf(hit.el, hit.box).s;
    const steam = s.soak(b.x - hit.box.left, b.y - hit.box.top, b.rain ? 16 : 10, 0.32);
    if (steam > 0.04) {
      this.puffs(Kind.Steam, b.x, b.y - 6, Math.min(1, steam * 1.5));
      return;
    }
    const surface = this.burns.get(hit.el)!;
    for (const [other, state] of this.beads) {
      const dx = other.x - b.x,
        dy = other.y - b.y;
      if (state.surface === surface && dx * dx + dy * dy <= (other.size + (running ? 2 : 3)) ** 2) {
        this.feed(other, running ? b.size : 0.6 * b.size, b.dirt);
        return;
      }
    }
    if (running || Math.random() < 0.25) {
      this.addBead(
        surface,
        b.x,
        b.y,
        running ? b.size : 1.2 * (1 + 3 * Math.random() ** 3),
        b.dirt,
      );
    } else if (Math.random() < 0.05) {
      this.emit({ kind: Kind.Ripple, x: b.x, y: b.y, vx: 0, vy: 0, life: 0.45, size: 14 });
    }
  }

  /** The power at the cursor: what it draws, what it does to the UI, and how it reaches the scene. */
  private play(power: PowerKind, dt: number) {
    const c = this.pointer;
    const held = c.down;
    const count = (rate: number) => Math.floor(rate * dt + Math.random());
    switch (power) {
      case "fire":
        return this.fire(held, count, dt);
      case "water":
        return this.water(held, count, dt);
      case "ice":
        return this.ice(held, count, dt);
      case "wind":
        return this.wind(held, count, dt);
      case "lightning":
        return this.lightning(held, dt);
      case "void":
        return this.void(held, count, dt);
      case "rewind":
        return this.rewind(held, count, dt);
    }
  }

  private fire(held: boolean, count: (rate: number) => number, dt: number) {
    const c = this.pointer;
    const m = this.might;
    const far = Math.sqrt(m);
    const [dx, dy] = this.aim([0, -1]);
    // The pilot flame, and while held a stream of flame thrown the way the cursor goes: more of it,
    // further and hotter, the stronger the power is.
    for (let i = count((held ? 260 : 50) * Math.min(m, 2.2)); i > 0; i--) {
      const speed = (held ? rand(230, 400) : rand(20, 60)) * far;
      const spread = rand(-0.25, 0.25) * speed;
      this.throwBit(
        {
          kind: Kind.Flame,
          x: c.x + rand(-3, 3),
          y: c.y + rand(-3, 3),
          vx: dx * speed - dy * spread + (held ? c.vx * 0.15 : 0),
          vy: dy * speed + dx * spread + (held ? c.vy * 0.15 : 0),
          life: held ? rand(0.45, 0.85) : rand(0.3, 0.55),
          size: (held ? rand(13, 25) : rand(7, 12)) * Math.min(1.6, far),
          turn: held ? THROWN : 0,
        },
        dt,
      );
    }
    if (held) {
      for (let i = count(30 * m); i > 0; i--) {
        this.throwBit(
          {
            kind: Kind.Spark,
            x: c.x,
            y: c.y,
            vx: dx * rand(200, 420) * far + rand(-80, 80),
            vy: dy * rand(200, 420) * far + rand(-80, 80) - 60,
            life: rand(0.4, 0.9),
            size: rand(2, 4),
          },
          dt,
        );
      }
      for (let i = count(8); i > 0; i--)
        this.puffs(Kind.Smoke, c.x + dx * 90 * far, c.y + dy * 90 * far - 30, 0.17);
    }
    // The jet burns through what it plays on, all the way along.
    if (held)
      for (let along = 0; along <= 200; along += 50) {
        const x = c.x + dx * along * far;
        const y = c.y + dy * along * far;
        const on = this.under(x, y);
        if (!on) continue;
        const { s } = this.burnOf(on.el, on.box);
        s.heat(x - on.box.left, y - on.box.top, 36 * far, dt * 4 * m);
        s.sear(x - on.box.left, y - on.box.top, 36 * far, dt * 2 * m);
      }
    // The pilot flame itself warms what it touches.
    const touched = this.under(c.x, c.y);
    if (touched) {
      const burn = this.burnOf(touched.el, touched.box);
      burn.s.heat(
        c.x - touched.box.left,
        c.y - touched.box.top,
        (held ? 16 : 8) * far,
        dt * (held ? 5 : 0.8) * m,
      );
    }
    const steam = touchScene(
      this.touch("fire", c.x, c.y, 28 * far, held ? 0.6 : 0.25, 0, -100),
      dt,
    );
    let more = 0;
    if (held) {
      const bx = c.x + dx * 70 * far;
      const by = c.y + dy * 70 * far;
      more = touchScene(
        this.touch("fire", bx, by, 85 * far, Math.min(1, m), dx * 300, dy * 300),
        dt,
      );
    }
    if (steam + more > 0) this.puffs(Kind.Steam, c.x, c.y - 20, (steam + more) * 0.4);
  }

  private water(held: boolean, count: (rate: number) => number, dt: number) {
    const c = this.pointer;
    const m = this.might;
    const far = Math.sqrt(m);
    const [dx, dy] = this.aim([0, 1]);
    if (!held) this.jet = 0;
    else if (this.awake) return this.hose(dt);
    if (!held) {
      // A drop gathers under the cursor and falls now and then.
      if (Math.random() < dt * 2.5)
        this.emit({ kind: Kind.Drop, x: c.x, y: c.y + 9, vx: 0, vy: 30, life: 0.9, size: 1.8 });
      return;
    }
    // A spray of drops, each flying, falling and landing on its own; a fine mist hangs round it.
    for (let i = count(300 * Math.min(m, 2.2)); i > 0; i--) {
      const speed = rand(300, 520) * far;
      const spread = rand(-0.34, 0.34) * speed;
      this.throwBit(
        {
          kind: Kind.Drop,
          x: c.x + rand(-2, 2),
          y: c.y + rand(-2, 2),
          vx: dx * speed - dy * spread + c.vx * 0.15,
          vy: dy * speed + dx * spread + c.vy * 0.15,
          life: rand(0.14, 0.4),
          size: rand(1.3, 2.4) * Math.min(1.4, far),
        },
        dt,
      );
    }
    for (let i = count(16 * m); i > 0; i--) {
      const along = rand(20, 120) * far;
      this.emit({
        kind: Kind.Mist,
        x: c.x + dx * along + rand(-10, 10),
        y: c.y + dy * along + rand(-10, 10),
        vx: dx * rand(40, 90) + rand(-20, 20),
        vy: dy * rand(40, 90) + rand(-20, 20),
        life: rand(0.6, 1.1),
        size: rand(14, 28),
      });
    }
    const x = c.x + dx * 90 * far;
    const y = c.y + dy * 90 * far;
    const reach = 70 * far;
    // The base of the spray hits the pointed tile too, including a clean tile.
    // Previously only random falling drops could wet it before the stream's tip.
    const on = this.under(c.x, c.y);
    if (on) {
      const b = this.burnOf(on.el, on.box);
      const steam = b.s.soak(c.x - b.box.left, c.y - b.box.top, 34 * far, dt * 2.8 * m);
      if (steam > 0.02) this.puffs(Kind.Steam, c.x, c.y - 8, steam);
    }
    // Where the stream hits hardest it soaks and cools straight away.
    for (const { el, box, k } of this.within(x, y, reach)) {
      const b = this.burnOf(el, box);
      const steam = b.s.soak(x - b.box.left, y - b.box.top, reach, dt * 1.4 * k * m);
      if (steam > 0.02) this.puffs(Kind.Steam, x + rand(-30, 30), y + rand(-20, 20), steam);
    }
    const steam = touchScene(
      this.touch("water", x, y, 90 * far, Math.min(1.5, m), dx * 200, dy * 200),
      dt,
    );
    if (steam > 0) this.puffs(Kind.Steam, x, y, steam);
  }

  private freezeAt(x: number, y: number) {
    const hit = this.under(x, y),
      b = hit && this.burns.get(hit.el);
    if (!b || b.s.damp < 0.15 || b.s.wetAt(x - b.box.left, y - b.box.top) <= 0.2) return;
    const q = this.combo("freeze", x, b.el, 2, (still) => {
      const queue = [{ tile: b, x: x - b.box.left, y: y - b.box.top, hop: 0 }];
      const found = new Set([b.el]);
      for (const step of queue) {
        const { tile, hop } = step;

        for (const [bit, p] of this.hangs) {
          if (p.surface !== tile) continue;
          tile.s.freezePendant(p.offset, Math.min(30, bit.size * 3));
          this.detach(bit, tile);
          bit.kind = Kind.Shard;
          bit.life = 0;
        }
        if (queue.length < 6)
          for (const { el, box } of this.boxes) {
            const next = this.burns.get(el);
            if (!next || found.has(el) || next.s.damp < 0.01 || this.gone.has(el)) continue;
            const contact = sharedEdge(tile.box, box);
            if (!contact) continue;
            const { lo, hi, across, near, far } = contact;
            for (let p = lo + CELL; p < hi - CELL; p += CELL) {
              const nx = (across ? far : p) - box.left,
                ny = (across ? p : far) - box.top;
              if (
                next.s.wetAt(nx, ny) <= 0.08 ||
                tile.s.wetAt(
                  (across ? near : p) - tile.box.left,
                  (across ? p : near) - tile.box.top,
                ) <= 0.08
              )
                continue;
              const times = this.cooldown.get(el) ?? {};
              if ((times.freeze ?? 0) > this.time) break;
              times.freeze = this.time + 2;
              this.cooldown.set(el, times);
              queue.push({ tile: next, x: nx, y: ny, hop: hop + 1 });
              found.add(el);
              break;
            }
            if (queue.length === 6) break;
          }
        tile.s.flashFreeze(step.x, step.y, 1, 0.08 * hop, still);
      }
    });
    if (!q) return;
    for (const bit of this.bits) {
      if (!waterBit(bit.kind) || Math.hypot(bit.x - x, bit.y - y) > 140) continue;
      const contact = this.beads.get(bit);
      if (contact) this.detach(bit, contact.surface);
      delete bit.orbit;
      delete bit.rain;
      bit.trail = null;
      bit.kind = Kind.Frost;
      bit.locked = true;
      bit.age = 0;
      bit.life = 1.45;
      bit.vx *= 0.05;
      bit.vy *= 0.05;
      bit.turn = rand(4, 9);
      bit.size = clamp(bit.size * 1.35, 1.5, 5);
    }
  }

  private ice(held: boolean, count: (rate: number) => number, dt: number) {
    const c = this.pointer;
    const m = this.might;
    const far = Math.sqrt(m);
    const [dx, dy] = this.aim([0, 1]);
    if (!held) {
      // A few crystals circle the cursor.
      for (let i = count(14); i > 0; i--) {
        const a = rand(0, TAU);
        const r = rand(10, 18);
        const v = rand(30, 60);
        this.emit({
          kind: Kind.Frost,
          x: c.x + Math.cos(a) * r,
          y: c.y + Math.sin(a) * r,
          vx: -Math.sin(a) * v,
          vy: Math.cos(a) * v,
          life: 0.5,
          size: rand(0.8, 1.6),
          turn: rand(-4, 4),
        });
      }
      return;
    }
    this.freezeAt(c.x, c.y);
    // A blast of cold: frost crystals, and heavy cold mist that slows and sinks.
    for (let i = count(170 * Math.min(m, 2.2)); i > 0; i--) {
      const speed = rand(120, 320) * far;
      const spread = rand(-0.4, 0.4) * speed;
      this.throwBit(
        {
          kind: Kind.Frost,
          x: c.x + rand(-3, 3),
          y: c.y + rand(-3, 3),
          vx: dx * speed - dy * spread + c.vx * 0.1,
          vy: dy * speed + dx * spread + c.vy * 0.1,
          life: rand(0.45, 0.95),
          size: rand(1, 2.8),
          turn: rand(-6, 6),
        },
        dt,
      );
    }
    for (let i = count(14 * m); i > 0; i--) {
      const along = rand(20, 80) * far;
      this.emit({
        kind: Kind.Fog,
        x: c.x + dx * along + rand(-8, 8),
        y: c.y + dy * along + rand(-8, 8),
        vx: dx * rand(60, 140) + rand(-25, 25),
        vy: dy * rand(60, 140) + rand(-25, 25),
        life: rand(0.9, 1.6),
        size: rand(16, 30),
      });
    }
    const x = c.x + dx * 60 * far;
    const y = c.y + dy * 60 * far;
    const reach = 80 * far;
    this.freezeAt(x, y);
    let steam = 0;
    for (const { el, box, k } of this.within(x, y, reach)) {
      const b = this.burnOf(el, box);
      const cold = dt * (0.4 + 0.6 * k) * m;
      const lx = x - b.box.left,
        ly = y - b.box.top;
      steam += b.s.freeze(lx, ly, reach, cold * 3.8);
      b.s.dust(lx, ly, reach, cold * 0.48);
    }
    if (steam > 0.04) this.puffs(Kind.Steam, x, y - 10, Math.min(1, steam));
    touchScene(this.touch("ice", x, y, 110 * far, Math.min(1.5, m), dx * 100, dy * 100), dt);
  }

  private gale(held: boolean, dt: number, dx: number, dy: number, far: number) {
    const c = this.pointer,
      s = this.struck;
    const charged = held && this.time - s.t < 5 && Math.hypot(c.x - s.x, c.y - s.y) < 420;
    const old = this.staticCharge;
    this.staticCharge += ((charged ? 1 : 0) - old) * (1 - Math.exp(-dt * (charged ? 3 : 0.35)));
    if (!charged) return;
    if (old < 0.15 && this.staticCharge >= 0.15) this.combo("static", c.x, s, 5);
    this.dischargeIn -= dt;
    if (this.staticCharge < 0.15 || this.dischargeIn > 0) return;
    this.dischargeIn = rand(0.09, 0.18) / this.staticCharge;
    const length = 270 * Math.min(1.8, far);
    const moving = dx !== 0 || dy !== 0;
    const trails = this.bits.filter(
      (b) =>
        b.kind === Kind.Air &&
        b.trail &&
        Math.hypot(b.x - c.x, b.y - c.y) <= length &&
        (!moving || Math.abs((b.y - c.y) * dx - (b.x - c.x) * dy) < 70 * far),
    );
    const bit = trails[Math.floor(Math.random() * trails.length)];
    let x = bit?.x ?? c.x,
      y = bit?.y ?? c.y;
    const a = moving ? Math.atan2(dy, dx) : rand(0, TAU);
    let tx = x + Math.cos(a) * 42,
      ty = y + Math.sin(a) * 42;
    if (this.quality >= 0.6 && Math.random() < 0.3) {
      const phi = rand(0, TAU),
        r = rand(50, Math.min(80, Math.max(50, 70 * far)));
      const ox = c.x + Math.cos(a) * length,
        oy = c.y + Math.sin(a) * length;
      x = ox + r * Math.cos(phi);
      y = oy + r * Math.sin(phi);
      tx = ox + r * Math.cos(phi + 0.8);
      ty = oy + r * Math.sin(phi + 0.8);
    } else {
      for (const other of trails) {
        const t = other.trail!,
          d = Math.hypot(t[0]! - x, t[1]! - y);
        if (d >= 30 && d <= 90) {
          tx = t[0]!;
          ty = t[1]!;
          break;
        }
      }
    }
    if (!this.calm) {
      this.addBolt(strike(x, y, tx, ty, 1, 0.35, rand(0.05, 0.08)));
      this.localLight(tx, ty, 40, 0.2, 0.2);
      if (Math.random() < 0.2 * this.quality)
        this.emit({ kind: Kind.Glint, x: tx, y: ty, vx: 0, vy: 0, size: 2, life: 0.14 });
    }
    const hit = this.under(tx, ty);
    if (!hit || this.gone.has(hit.el)) return;
    this.electrify(hit.box, tx, ty, 0.3);
    if (this.calm) return;
    const { s: surface, box } = this.burnOf(hit.el, hit.box);
    if (surface.conductive) this.chain(hit.el, tx, ty, this.might, 0.3);
    else if (this.burningCount < MAX_BURNING) {
      surface.heat(tx - box.left, ty - box.top, 10, 0.3);
      surface.sear(tx - box.left, ty - box.top, 6, 0.14);
    }
  }

  private wind(held: boolean, count: (rate: number) => number, dt: number) {
    const c = this.pointer;
    const m = this.might;
    const far = Math.sqrt(m);
    const [dx, dy] = this.aim([0, 0]);
    const moving = Math.hypot(dx, dy) > 0;
    if (held) this.gust(c.x, c.y, dx, dy, dt);
    this.gale(held, dt, dx, dy, far);
    // Streamlines that curl as they go, and dust carried along fast.
    for (let i = count((held ? 60 : 7) * Math.min(m, 2.2)); i > 0; i--) {
      const a = rand(0, TAU);
      const out = moving ? [dx, dy] : [Math.cos(a), Math.sin(a)];
      const speed = (held ? rand(500, 820) : rand(120, 220)) * far;
      this.emit({
        kind: Kind.Air,
        x: c.x + Math.cos(a) * rand(4, 26),
        y: c.y + Math.sin(a) * rand(4, 26),
        vx: out[0]! * speed + rand(-40, 40),
        vy: out[1]! * speed + rand(-40, 40),
        life: rand(0.35, 0.65),
        size: 1,
        turn: rand(-3, 3),
        trail: true,
      });
    }
    if (held) {
      for (let i = count((this.gpu ? 110 : 28) * Math.min(m, 2.5)); i > 0; i--) {
        const a = rand(0, TAU);
        const out = moving ? [dx, dy] : [Math.cos(a), Math.sin(a)];
        const speed = rand(350, 650) * far;
        this.throwBit(
          {
            kind: Kind.Dust,
            x: c.x + rand(-18, 18),
            y: c.y + rand(-18, 18),
            vx: out[0]! * speed + rand(-60, 60),
            vy: out[1]! * speed + rand(-60, 60),
            life: rand(0.5, 1),
            size: rand(0.7, 1.5),
          },
          dt,
        );
      }
    }
    // It blows flames out and dries what is wet: a small fire in a strong wind goes out. A big one is
    // drawn up into a whirl instead, and over ice and snow the wind fills with it.
    const reach = (held ? 240 : 60) * far;
    let fire = 0;
    let frozen = 0;
    if (held)
      for (const { el } of this.within(c.x, c.y, 200 * far)) {
        const b = this.burns.get(el);
        if (!b) continue;
        fire += Math.max(b.s.burning, b.s.embers * 14);
        frozen += b.s.icy;
      }
    if (fire > WHIRL_FIRE && !this.whirl)
      this.whirl = {
        x: c.x,
        y: c.y + 70,
        k: 0.1,
        spin: 0,
        age: 0,
        seed: Math.random(),
        eject: 0.12,
      };
    this.blizzard += (Math.min(1, frozen * 6) - this.blizzard) * (1 - Math.exp(-dt * 6));
    if (this.blizzard > 0.05) this.snowstorm(this.blizzard * Math.min(1.6, far), count, dx, dy);
    const storm = held && this.blizzard > 0.05;
    for (const { el, box } of this.within(c.x, c.y, reach)) {
      const b = storm ? this.burnOf(el, box) : this.burns.get(el);
      if (!b || (this.whirl && (b.s.burning > 0 || b.s.hottest > 0.35))) continue;
      const lx = c.x - b.box.left,
        ly = c.y - b.box.top;
      if (storm) {
        // Deposit driven snow continuously, even on machines that draw fewer particles.
        const amount = dt * this.blizzard * m;
        b.s.dust(lx, ly, reach, amount * 0.8);
        b.s.freeze(lx, ly, reach, amount * 1.4);
      } else {
        const [ux, uy] = this.windAt(
          b.box.left + clamp(lx, 0, b.box.width),
          b.box.top + clamp(ly, 0, b.box.height),
        );
        b.s.blow(lx, ly, reach, dt * (held ? 3 : 0.25) * m, ux, uy);
      }
    }
    touchScene(
      this.touch(
        "wind",
        c.x,
        c.y,
        (held ? 180 : 70) * far,
        (held ? 1 : 0.25) * Math.min(2, m),
        dx * 500 * far + c.vx * 0.3,
        dy * 500 * far + c.vy * 0.3,
      ),
      dt,
    );
  }

  /** Wind over ice and snow: it carries them, and freezes what it drives them onto. */
  private snowstorm(k: number, count: (rate: number) => number, dx: number, dy: number) {
    const c = this.pointer;
    const still = !dx && !dy;
    for (let i = count(480 * k); i > 0; i--) {
      const a = rand(0, TAU);
      const ux = still ? Math.cos(a) : dx;
      const uy = still ? Math.sin(a) : dy;
      const side = rand(-150, 150);
      const v = rand(420, 820);
      this.emit({
        kind: Kind.Frost,
        x: c.x - ux * rand(-60, 160) - uy * side,
        y: c.y - uy * rand(-60, 160) + ux * side,
        vx: ux * v + rand(-70, 70),
        vy: uy * v + rand(-70, 70),
        life: rand(0.5, 1.1),
        size: rand(1.2, 3.1),
        turn: rand(-8, 8),
      });
    }
    for (let i = count(16 * k); i > 0; i--) {
      const side = rand(-110, 110);
      this.emit({
        kind: Kind.Fog,
        x: c.x - dy * side + dx * rand(-40, 120),
        y: c.y + dx * side + dy * rand(-40, 120),
        vx: dx * rand(200, 420),
        vy: dy * rand(200, 420),
        life: rand(0.7, 1.2),
        size: rand(22, 40),
      });
    }
  }

  private lightning(held: boolean, dt: number) {
    const c = this.pointer;
    const m = this.might;
    // The first strike comes as soon as the button goes down, then every so often while held:
    // more often, and more at once, the stronger it is.
    if (held && !this.wasDown) this.charge = 1e3;
    this.charge += dt;
    if (held && this.charge >= this.wait) {
      this.charge = 0;
      this.wait = Math.max(0.2, rand(0.22, 0.34) / Math.sqrt(m));
      const many = m >= 3 ? 3 : m >= 1.6 ? 2 : 1;
      const taken = new Set<HTMLElement>();
      for (let i = 0; i < many; i++) this.strike(taken, i === 0);
    }
    // Held, the channel stays open between strikes: a thinner arc keeps jumping to the same place.
    const l = this.leash;
    if (!held) this.leash = null;
    else if (l && this.time < l.until && Math.hypot(l.x - c.x, l.y - c.y) < 320 * Math.sqrt(m)) {
      this.thunder(l.x, l.y, m, [c.x, c.y, l.x, l.y]);
      l.wait -= dt;
      if (l.wait <= 0) {
        l.wait = rand(0.045, 0.085);
        this.addBolt({ ...strike(c.x, c.y, l.x, l.y, 1.1, 0.35, 0.13), tied: true });
      }
      const b = l.el && this.burns.get(l.el);
      if (b && !b.s.conductive) b.s.heat(l.x - b.box.left, l.y - b.box.top, 12, dt * 1.6);
    }
    // Static crackling round the cursor.
    if (Math.random() < dt * (held ? 16 : 6) * Math.min(2, m)) {
      const a = rand(0, TAU);
      const len = rand(8, 20) * Math.sqrt(m);
      this.addBolt(
        strike(c.x, c.y, c.x + Math.cos(a) * len, c.y + Math.sin(a) * len, 0.6, 0, 0.09),
      );
    }
  }

  /** One strike from the cursor to something near it (nearer more likely, and the way it is aimed),
   *  or into the air. The first of a volley always takes what is under the cursor. A stronger power
   *  reaches further and hits harder; `force` is how heavy this one bolt is. */
  private strike(
    taken: Set<HTMLElement>,
    first: boolean,
    force = 1,
    c: { x: number; y: number } = this.pointer,
  ) {
    const m = this.might;
    const range = 260 * Math.sqrt(m);
    let best: { el: HTMLElement; box: DOMRect; x: number; y: number } | null = null;
    let score = 0;
    const [hx, hy] = this.aim([0, 0]);
    const pointed = first ? this.under(c.x, c.y) : null;
    if (pointed && !taken.has(pointed.el)) {
      // Somewhere on it, far enough off that the bolt can be seen.
      const { el, box } = pointed;
      let off = -1;
      for (let i = 0; i < 4 && off < 40; i++) {
        const x = box.left + rand(0.15, 0.85) * box.width;
        const y = box.top + rand(0.2, 0.8) * box.height;
        const d = Math.hypot(x - c.x, y - c.y);
        if (d > range || (best && d < off)) continue;
        off = d;
        best = { el, box, x, y };
      }
    }
    if (!best)
      for (const { el, box } of this.boxes) {
        if (taken.has(el)) continue;
        let x = clamp(c.x, box.left, box.right);
        let y = clamp(c.y, box.top, box.bottom);
        const d = Math.hypot(x - c.x, y - c.y);
        if (d > range) continue;
        if (d < 30) {
          // Under the cursor: strike somewhere on it away from the cursor.
          x = box.left + rand(0.15, 0.85) * box.width;
          y = box.top + rand(0.2, 0.8) * box.height;
          if (Math.hypot(x - c.x, y - c.y) < 40) continue;
        } else {
          x += (box.left + box.width / 2 - x) * rand(0.1, 0.4);
          y += (box.top + box.height / 2 - y) * rand(0.1, 0.4);
        }
        const dl = Math.hypot(x - c.x, y - c.y) || 1;
        const facing =
          hx || hy ? 0.25 + 0.75 * Math.max(0, ((x - c.x) * hx + (y - c.y) * hy) / dl) : 1;
        const v = Math.random() * (1 - d / range) ** 2 * facing;
        if (v > score) {
          score = v;
          best = { el, box, x, y };
        }
      }
    let tx: number;
    let ty: number;
    if (best) {
      taken.add(best.el);
      tx = best.x;
      ty = best.y;
    } else {
      const [dx, dy] = this.aim([0, 1]);
      const a = Math.atan2(dy, dx) + rand(-0.5, 0.5);
      const len = rand(140, 220) * Math.sqrt(m);
      tx = c.x + Math.cos(a) * len;
      ty = c.y + Math.sin(a) * len;
    }
    const bolt = strike(
      c.x,
      c.y,
      tx,
      ty,
      3 * (this.calm ? 1 : force) * Math.min(1.8, Math.sqrt(m)),
      Math.min(2, m),
    );
    bolt.tied = c === this.pointer && this.pointer.down;
    this.addBolt(bolt);
    if (first && bolt.tied)
      this.leash = { x: tx, y: ty, el: best?.el ?? null, until: this.time + 0.7, wait: 0.1 };
    // It lands when the leader reaches the target, not before.
    this.landing.push({ bolt, t: bolt.lead, x: tx, y: ty, hit: best, first, force, might: m });
  }

  /** Adds a bolt, at most MAX_BOLTS on the window: past that a new spark is dropped, or the oldest
   *  spark (else the oldest bolt) makes way. */
  private addBolt(b: Bolt) {
    if (this.calm) return;
    const bolts = this.bolts;
    if (bolts.length >= MAX_BOLTS) {
      if (b.life < 0.2) return;
      let i = bolts.findIndex((o) => o.life < 0.2);
      if (i < 0) i = 0;
      bolts.splice(i, 1);
    }
    bolts.push(b);
  }

  /** Lights nearby surfaces for a strike: at most three times in any second and a third of a second apart
   *  (WCAG 2.3.1), never for anyone who asked for less motion. */
  private flashOnce(v: number) {
    if (this.lightOnce(360 * 360, v)) this.flash = v;
  }

  /** All broad changes in light draw from the same rolling budget. */
  private lightOnce(area: number, delta: number) {
    if (this.calm) return false;
    if (area < 21800 || delta < 0.1) return true;
    const now = this.time;
    this.flashes = this.flashes.filter((t) => now - t < 1);
    const last = this.flashes[this.flashes.length - 1] ?? -1e3;
    if (this.flashes.length >= 3 || now - last < 0.34) return false;
    this.flashes.push(now);
    return true;
  }

  /** What a strike does where it lands. */
  private impact(x: number, y: number, hit: Hit | null, force: number, m: number, bolt?: Bolt) {
    // Capped, so the brightest part stays small enough not to count as a flash (WCAG 2.3.1).
    const size = Math.min(100, 70 * Math.sqrt(m * force));
    this.emit({ kind: Kind.Burst, x, y, vx: 0, vy: 0, life: 0.45, size });
    for (let i = Math.min(24, Math.round(14 * Math.sqrt(m))); i > 0; i--) {
      const a = rand(0, TAU);
      const v = rand(100, 380) * Math.sqrt(m);
      this.emit({
        kind: Kind.Zap,
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - 80,
        life: rand(0.25, 0.6),
        size: rand(1.5, 3),
      });
    }
    touchScene(this.touch("fire", x, y, 36 * Math.sqrt(m), 1, 0, -100), 1 / 60);
    touchScene(this.touch("wind", x, y, 150 * Math.sqrt(m), Math.min(2, 0.8 * m), 0, 0), 1 / 60);
    // Nothing there, or the void took it while the bolt was on its way.
    if (!hit || this.gone.has(hit.el) || !hit.el.isConnected) return;
    const { el, box } = hit;
    const s = this.burnOf(el, box).s;
    const lx = x - box.left;
    const ly = y - box.top;
    this.struck = { t: this.time, x, y };
    if (bolt) {
      const strikes = this.traces.strikes;
      if (strikes.length >= 6) strikes.shift();
      strikes.push({ ...this.struck, el, bolt });
    }
    if (s.burning > 0 || s.embers > 0.3) this.ball(hit, x, y, m);
    const conducts = s.conductive;
    this.electrify(box, x, y, conducts ? 1.9 : 0.5);
    s.fracture(lx, ly, 30 * Math.sqrt(m), 0.5 * force);
    // Ice shatters off where it strikes.
    const off = s.shatter(lx, ly, 24 * Math.sqrt(m));
    for (let i = Math.min(30, Math.floor(off * 1.2)); i > 0; i--) {
      const a = rand(0, TAU);
      const v = rand(120, 320);
      this.emit({
        kind: Kind.Shard,
        x: x + rand(-8, 8),
        y: y + rand(-8, 8),
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - 120,
        life: rand(0.5, 1),
        size: rand(2, 5),
        turn: rand(-12, 12),
      });
    }
    if (!conducts) {
      // Dry: it lights where it lands, unless much is alight already (then it only scorches).
      const dose = this.burningCount >= MAX_BURNING ? 0.25 : 2.4 * Math.min(2, m) * force;
      s.heat(lx, ly, 22 * Math.sqrt(m * force), dose);
      s.sear(lx, ly, 14 * Math.sqrt(m * force), 0.9);
      this.scar(s, lx, ly, Math.sqrt(m * force));
      return;
    }
    this.chain(el, x, y, m, force);
  }

  private chain(el: HTMLElement, x: number, y: number, m: number, force: number) {
    // Wet: it does not light, but the charge runs on through the water to the nearest few wet things.
    const wet: { box: DOMRect; k: number; s: Scorch }[] = [];
    for (const other of this.within(x, y, 170 * Math.sqrt(m))) {
      if (other.el === el || this.gone.has(other.el)) continue;
      const b = this.burns.get(other.el);
      if (b?.s.conductive) wet.push({ box: b.box, k: other.k, s: b.s });
    }
    wet.sort((a, b) => b.k - a.k);
    for (const { box: ob, s: other } of wet.slice(0, 3)) {
      const ox = ob.left + rand(0.2, 0.8) * ob.width;
      const oy = ob.top + rand(0.2, 0.8) * ob.height;
      this.addBolt(strike(x, y, ox, oy, 1.1, 0.5, 0.32));
      this.electrify(ob, ox, oy, 1.5);
      other.fracture(ox - ob.left, oy - ob.top, 18, 0.38 * force);
      this.crackle(ox, oy, 1);
    }
    this.crackle(x, y, 2);
  }

  private electrify(box: DOMRect, x: number, y: number, life: number) {
    if (this.crawls.length >= 10) this.crawls.shift();
    this.crawls.push({ box, x, y, t: 0, life });
  }

  /** The charge burns its way out over the surface: wandering, branching marks from where it hit. */
  private scar(s: Scorch, x: number, y: number, far: number) {
    const run = (x: number, y: number, a: number, length: number, deep: number) => {
      let bend = 0;
      for (let at = 0; at < length; at += 4) {
        const left = 1 - at / length;
        bend = 0.85 * bend + rand(-0.3, 0.3);
        a += bend * 0.5 + rand(-0.22, 0.22);
        x += Math.cos(a) * 4;
        y += Math.sin(a) * 4;
        if (x < 0 || y < 0 || x > s.width || y > s.height) return;
        s.sear(x, y, 5, deep * (0.35 + 0.65 * left));
        s.heat(x, y, 5, 0.22 * left);
        if (deep > 0.6 && Math.random() < 0.09)
          run(x, y, a + rand(0.5, 1.1) * (Math.random() < 0.5 ? -1 : 1), length * left * 0.6, 0.55);
      }
    };
    const n = 4 + Math.floor(Math.random() * 3);
    const turn = rand(0, TAU);
    for (let i = 0; i < n; i++)
      run(x, y, turn + (i / n) * TAU + rand(-0.4, 0.4), rand(35, 95) * Math.min(1.5, far), 0.95);
  }

  private crackle(x: number, y: number, many = 4) {
    for (let i = 0; i < many; i++) {
      const a = rand(0, TAU);
      const len = rand(14, 36);
      this.addBolt(strike(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 0.7, 0.3, 0.2));
    }
  }

  private stripIce(b: Burn, reach: number, core: number, room: number) {
    if (this.time < (this.stripping.get(b.el) ?? 0)) return 0;
    this.stripping.set(b.el, this.time + 0.25);
    const c = this.pointer;
    const point = b.s.nearestIce(c.x - b.box.left, c.y - b.box.top, reach);
    if (!point) return 0;
    const [x, y] = point,
      off = b.s.shatter(x, y, 20);
    if (this.calm || !off) return 0;
    const n = Math.min(room, Math.ceil(Math.min(12, off * 12) * this.quality));
    const start = Math.atan2(y + b.box.top - c.y, x + b.box.left - c.x);
    const distance = Math.hypot(x + b.box.left - c.x, y + b.box.top - c.y);
    for (let j = 0; j < n; j++) {
      const a = start + rand(-0.35, 0.35),
        r = Math.max(distance, core * rand(3, 4.5)) + rand(-6, 6);
      const speed = 420 * Math.sqrt((3 * core) / Math.max(1, r));
      this.emit({
        kind: Kind.Shard,
        x: c.x + r * Math.cos(a),
        y: c.y + r * Math.sin(a),
        vx: speed * Math.sin(a),
        vy: -speed * Math.cos(a),
        size: rand(2, 6),
        turn: rand(6, 14),
        life: rand(1.35, 2.2),
        orbit: "ice",
      });
    }
    return n;
  }

  /** Transfer the wet edge to the flow. Ribbons and spray cannot feed
   * their own storm after the last of the surface water is gone. */
  private drain(b: Burn, k: number, dt: number) {
    const c = this.pointer;
    const lx = clamp(c.x - b.box.left, 0, b.box.width),
      ly = clamp(c.y - b.box.top, 0, b.box.height);
    const dx = c.x - b.box.left - lx,
      dy = c.y - b.box.top - ly,
      d = Math.hypot(dx, dy);
    b.s.blow(lx, ly, 24, dt * 0.8 * k, d ? (dx / d) * 480 : 0, d ? (dy / d) * 480 : 0);
    if (this.calm) return;
    for (let n = Math.floor(dt * 48 * k * this.quality + Math.random()); n > 0; n--) {
      const a =
        d > 4 ? Math.atan2(-dy, -dx) : this.time * 1.6 + (Math.random() < 0.5 ? 0 : Math.PI);
      const r = clamp(d + rand(20, 70), 75, 155) * Math.min(1, this.open + 0.22);
      const phi = a + rand(-0.12, 0.12);
      this.emit({
        kind: Kind.Drop,
        x: c.x + Math.cos(phi) * r,
        y: c.y + Math.sin(phi) * r,
        vx: -150 * Math.cos(phi),
        vy: -150 * Math.sin(phi),
        size: rand(1, 2),
        life: 1.3,
        orbit: "water",
        trail: true,
      });
    }
  }

  private spray(core: number, dt: number) {
    for (let n = Math.floor(dt * 130 * this.drenched * this.quality + Math.random()); n > 0; n--) {
      const a = rand(0, TAU),
        x = Math.cos(a),
        y = Math.sin(a),
        v = rand(180, 260);
      this.emit({
        kind: Kind.Mist,
        x: this.pointer.x + x * 2.6 * core,
        y: this.pointer.y + y * 2.6 * core,
        vx: (0.4 * x + 0.82 * y) * v,
        vy: (0.4 * y - 0.82 * x - 0.57) * v,
        size: rand(3, 7),
        life: rand(0.16, 0.42),
        orbit: "spray",
      });
    }
  }

  /** Integrate in polar coordinates for small, fast orbits. A straight
   * Euler step at the inner edge otherwise throws shards out of the disc. */
  private orbit(b: Bit, dx: number, dy: number, r: number, dt: number) {
    const core = 7 + 15 * this.open;
    const water = b.orbit === "water",
      ice = b.orbit === "ice";
    if (r < core * (water ? 2.2 : ice ? 1.6 : 1.12)) {
      if (water) {
        for (let j = Math.round(rand(2, 3) * this.quality); j > 0; j--)
          this.emit({
            kind: Kind.Bead,
            x: b.x + rand(-4, 4),
            y: b.y + rand(-4, 4),
            vx: b.vx,
            vy: b.vy,
            size: rand(0.8, 1.7),
            life: 0.18,
            orbit: "pearl",
          });
      } else if (ice)
        this.emit({ kind: Kind.Glint, x: b.x, y: b.y, vx: 0, vy: 0, life: 0.16, size: 2 });
      return false;
    }
    const tangent = water ? 1.6 * 190 * Math.sqrt((3 * core) / r) : 420 * Math.sqrt((3 * core) / r);
    const inward = ice
      ? 32 + 16 * Math.sin(b.seed)
      : water
        ? 120
        : b.orbit === "pearl"
          ? 220
          : 76 + 9 * Math.sin(b.seed);
    const a = Math.atan2(-dy, -dx) - (tangent * dt) / r;
    const next = Math.max(core, r - dt * inward);
    const x = this.pointer.x + Math.cos(a) * next,
      y = this.pointer.y + Math.sin(a) * next;
    b.vx = (x - b.x) / Math.max(0.001, dt);
    b.vy = (y - b.y) / Math.max(0.001, dt);
    b.x = x;
    b.y = y;
    if (b.trail) {
      b.trail.push(b.x, b.y);
      if (b.trail.length > 12) b.trail.splice(0, 2);
    }
    return true;
  }

  private vortex(dt: number, core: number) {
    const c = this.pointer,
      g = this.traces.gust;
    const nearby = this.time - g.t < 4 && Math.hypot(c.x - g.x, c.y - g.y) < 420;
    if (nearby && !this.spun) this.combo("vortex", c.x, g, 4);
    this.spun += ((nearby ? 1 : 0) - this.spun) * (1 - Math.exp(-dt * 3));
    if (this.spun < 0.05 || this.calm) return;
    // Two narrow sources turn slowly at the outer boundary. Faster orbits
    // inside wind each of them into a continuous arm with a diffuse edge.
    const reach = 80 + 220 * this.open;
    for (let i = Math.floor(250 * this.spun * this.quality * dt + Math.random()); i > 0; i--) {
      const a =
        Math.atan2(g.dy, g.dx) -
        this.time * 0.78 +
        rand(-0.13, 0.13) +
        rand(-0.22, 0.22) * Math.random() +
        (Math.random() < 0.5 ? 0 : Math.PI);
      const r = Math.min(reach - 1, core * 8.5) + rand(-22, 0),
        v = 420 * Math.sqrt((3 * core) / r);
      this.emit({
        kind: Math.random() < 0.18 ? Kind.Ash : Kind.Dust,
        x: c.x + r * Math.cos(a),
        y: c.y + r * Math.sin(a),
        vx: v * Math.sin(a),
        vy: -v * Math.cos(a),
        life: 2.9,
        size: rand(0.65, 2.1),
        turn: rand(-8, 8),
        orbit: "dust",
      });
    }
  }

  private void(held: boolean, count: (rate: number) => number, dt: number) {
    const c = this.pointer;
    const m = this.might;
    // While it wakes the act opens it (and feeds it); holding still pulls round the cursor.
    const acting = this.ult === "void";
    const target = held ? Math.min(1.8, Math.sqrt(m)) : 0.22;
    if (!acting) this.open += (target - this.open) * Math.min(1, dt * (held ? 3 : 6));
    if (held) {
      const w = this.whirl;
      if (w && !w.eaten && Math.hypot(c.x - w.x, c.y - w.y) < 320) {
        this.combo("collapse", c.x, w, 0, (still) => {
          if (still) {
            this.whirl = null;
            this.infernoUntil = this.time + 2;
            this.fed = 1.8;
          } else w.eaten = { x: c.x, y: c.y };
        });
      }
      // Matter on the way in, orbiting fast.
      for (let i = count(70 * Math.min(m, 2.2)); i > 0; i--) {
        const a = rand(0, TAU);
        const r = rand(70, 180) * this.open;
        const v = rand(220, 380);
        this.emit({
          kind: Kind.Swirl,
          x: c.x + Math.cos(a) * r,
          y: c.y + Math.sin(a) * r,
          vx: -Math.sin(a) * v - Math.cos(a) * 40,
          vy: Math.cos(a) * v - Math.sin(a) * 40,
          life: rand(0.9, 1.8),
          size: rand(0.8, 2),
        });
      }
      // Gather heat before drawing air away. A fully fed disc can ignite
      // previously untouched neighbours, not just reheat its fuel.
      const reach = 120 * this.open;
      const core = 7 + 15 * this.open;
      this.vortex(dt, core);
      let frozen = 0,
        wet = 0,
        room = Math.floor((this.quality < 0.6 ? 60 : 120) * this.quality);
      for (const bit of this.bits) {
        if (bit.orbit === "ice") room--;
        else if (
          !bit.orbit &&
          waterBit(bit.kind) &&
          (bit.x - c.x) ** 2 + (bit.y - c.y) ** 2 < 200 ** 2
        )
          wet += 0.02;
      }
      let fire = 0;
      for (const { el, box, k } of this.within(c.x, c.y, reach * 1.5)) {
        if (this.gone.has(el)) continue;
        const b = this.fed > 0.6 ? this.burnOf(el, box) : this.burns.get(el);
        if (!b) continue;
        if (this.spun > 0.05) {
          const x = clamp(c.x - box.left, 0, box.width),
            y = clamp(c.y - box.top, 0, box.height);
          const a = Math.atan2(box.top + box.height / 2 - c.y, box.left + box.width / 2 - c.x);
          b.s.blow(x, y, reach, dt * k * this.spun, Math.sin(a) * 630, -Math.cos(a) * 630);
        }
        if (b.s.damp > 0.01) {
          // A single soaked face also provides a continuous film to draw
          // from after the airborne drops have settled.
          wet += b.s.damp;
          if (this.drenched > 0.3 || b.s.damp >= 0.15 || this.calm) this.drain(b, k, dt);
        }
        if (b.s.icy > 0.002) {
          frozen += b.s.icy;
          if (!this.rimed && frozen === b.s.icy) this.combo("halo", c.x, this, 0.65);
          room -= this.stripIce(b, reach * 1.5, core, Math.max(0, room));
        }
        const fuel = Math.max(b.s.burning, b.s.embers * 22);
        fire += fuel;
        if (this.fed < 0.2 && !fuel)
          b.s.blow(c.x - box.left, c.y - box.top, reach, dt * 0.9 * k * m);
        else if (this.fed > 0.6 && (this.burningCount < MAX_BURNING || b.s.burning)) {
          const lx = clamp(c.x - b.box.left, 0, b.box.width);
          const ly = clamp(c.y - b.box.top, 0, b.box.height);
          const dose = dt * 4 * this.fed * k;
          b.s.heat(lx, ly, 26, dose);
          b.s.sear(lx, ly, 26, dose * 0.32);
        }
      }
      if (wet > 0 && this.drenched === 0) this.combo("maelstrom", c.x, this, 0.65);
      this.drenched += (clamp(wet / 3) - this.drenched) * (1 - Math.exp(-dt * 3));
      this.rimed += (clamp(frozen * 6) - this.rimed) * (1 - Math.exp(-dt * 6));
      if (this.drenched > 0.3 && !this.calm) this.spray(core, dt);
      this.fed += (Math.min(1.8, fire / 20) - this.fed) * (1 - Math.exp(-dt * 4));
    } else {
      this.fed *= Math.exp(-dt * 2);
      this.drenched = this.rimed = this.spun = 0;
    }
    // Opened where lightning has just been, it takes the charge too.
    const { t, x, y } = this.struck;
    const charged = held && this.time - t < 5 && Math.hypot(x - c.x, y - c.y) < 420;
    this.current += ((charged ? 1 : 0) - this.current) * (1 - Math.exp(-dt * (charged ? 3 : 0.6)));
    this.arcIn = Math.max(0, this.arcIn - dt);
    if (held && this.current > 0.15 && this.arcIn === 0) {
      this.arcIn = rand(0.07, 0.13) / Math.max(0.5, this.current);
      const a = rand(0, TAU);
      const core = 7 + 15 * this.open;
      const near = [...this.within(c.x, c.y, 260)].filter(({ el }) => !this.gone.has(el));
      // Jump between conductors rather than repeatedly striking the same tile.
      const targets = near.length > 1 ? near.filter(({ el }) => el !== this.lastArc) : near;
      const to = targets.length ? targets[Math.floor(rand(0, targets.length))]! : null;
      this.lastArc = to?.el ?? null;
      const r = core * rand(3, 7);
      const tx = to ? to.box.left + rand(0.1, 0.9) * to.box.width : c.x + Math.cos(a) * r;
      const ty = to ? to.box.top + rand(0.1, 0.9) * to.box.height : c.y + Math.sin(a) * r * 0.6;
      const b = Math.atan2(ty - c.y, tx - c.x);
      this.addBolt(
        strike(
          c.x + Math.cos(b) * core * 1.6,
          c.y + Math.sin(b) * core * 1.2,
          tx,
          ty,
          1,
          0.5,
          0.16,
        ),
      );
      if (to) {
        this.electrify(to.box, tx, ty, 0.4);
        // Secondary arcs do real damage without renewing the original strike.
        const mark = this.burnOf(to.el, to.box);
        const lx = tx - mark.box.left,
          ly = ty - mark.box.top;
        mark.s.fracture(lx, ly, 18, this.current * 0.7);
        if (!mark.s.conductive && this.burningCount < MAX_BURNING)
          mark.s.heat(lx, ly, 12, this.current * 1.2);
      }
    }
    if (acting) return;
    touchScene(
      this.touch("void", c.x, c.y, 80 + 200 * this.open, Math.min(2, this.open), 0, 0),
      dt,
    );
  }

  private recall(x: number, y: number, reach: number) {
    for (const s of this.traces.strikes) {
      if (this.time - s.t <= 8 && Math.hypot(x - s.x, y - s.y) <= reach) s.queued = true;
    }
  }

  private replayStep() {
    const finish = (s: Strike) => {
      const b = this.burns.get(s.el);
      b?.s.rewind(s.x - b.box.left, s.y - b.box.top, 48, 3);
      if (!this.calm)
        this.addBolt({
          ...s.bolt,
          age: 0,
          lead: 0,
          life: 0.22,
          tied: false,
          retract: true,
          strokes: [0],
        });
    };
    if (this.replay && (this.calm || this.time >= this.replay.at)) {
      finish(this.replay.strike);
      this.replay = null;
    }
    if (!this.calm && this.time < this.recallAt) return;
    const strikes = this.traces.strikes;
    for (let i = strikes.length - 1; i >= 0; i--) {
      const s = strikes[i]!;
      if (!s.queued) continue;
      strikes.splice(i, 1);
      const q = this.combo("recall", s.x, s, 0, (still) => {
        if (still) finish(s);
      });
      if (!q) continue;
      this.recallAt = this.time + 0.35;
      this.replay = { strike: s, at: this.time + 0.15 };
      for (let j = Math.round(23 * q); j > 0; j--) {
        const a = rand(0, TAU),
          r = rand(22, 90),
          x = r * Math.cos(a),
          y = r * Math.sin(a);
        this.emit({
          kind: Kind.Return,
          x: s.x + x,
          y: s.y + y,
          vx: -x / 0.15,
          vy: -y / 0.15,
          life: 0.15,
          size: rand(1.4, 3.5),
        });
      }
      break;
    }
  }

  private restoreOne(dt: number) {
    const c = this.pointer;
    let selected: HTMLElement | undefined;
    for (const [el, point] of this.lost) {
      if (el.isConnected && Math.hypot(point.x - c.x, point.y - c.y) <= 90) selected = el;
    }
    if (!selected) {
      this.returning = null;
      return;
    }
    const el = selected;
    if (this.returning?.el !== el) this.returning = { el, t: 0 };
    this.returning.t += dt;
    if (this.returning.t < 0.6 && !this.calm) return;
    const { x, y } = this.lost.get(el)!;
    this.returning = null;
    const q = this.combo("giveback", x, el, 0, () => this.giveBack(el, true));
    for (let i = Math.round(30 * q); i > 0; i--) {
      const a = rand(0, TAU),
        v = rand(65, 185);
      this.emit({
        kind: Kind.Return,
        x: x + Math.cos(a) * 6,
        y: y + Math.sin(a) * 6,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: rand(0.4, 0.72),
        turn: rand(4, 7),
        size: rand(1.6, 3.6),
      });
    }
  }

  private rewind(held: boolean, count: (rate: number) => number, dt: number) {
    const c = this.pointer;
    const m = this.might;
    const reach = 80 * Math.sqrt(m);
    let undone = 0;
    if (!held) this.returning = null;
    if (held) {
      this.recall(c.x, c.y, reach);
      if (this.lost.size) this.restoreOne(dt);
      for (const { el, box } of this.within(c.x, c.y, reach)) {
        const b = this.burns.get(el);
        if (!b) continue;
        const did = b.s.rewind(c.x - box.left, c.y - box.top, reach, dt * 0.75 * m);
        undone += did;
        if (did > 3) this.comeBack(box, reach, count(26));
      }
    }
    // Specks of light gather in from round it: many while it is undoing something.
    const rate = held ? 12 + Math.min(70, undone * 0.15) : 4;
    for (let i = count(rate * Math.min(2, m)); i > 0; i--) {
      const a = rand(0, TAU);
      const r = held ? rand(40, 90) * Math.sqrt(m) : rand(12, 22);
      this.emit({
        kind: Kind.Mote,
        x: c.x + Math.cos(a) * r,
        y: c.y + Math.sin(a) * r,
        vx: Math.sin(a) * 60,
        vy: -Math.cos(a) * 60,
        life: rand(0.5, 0.9),
        size: rand(1.5, 3),
      });
    }
  }

  /** Ash and scraps fly back to where they came off, the way they went. */
  private comeBack(box: DOMRect, reach: number, many: number) {
    const c = this.pointer;
    for (; many > 0; many--) {
      const x = clamp(c.x + rand(-reach, reach) * 0.8, box.left + 3, box.right - 3);
      const y = clamp(c.y + rand(-reach, reach) * 0.8, box.top + 3, box.bottom - 3);
      const life = rand(0.45, 0.9);
      const dx = rand(-70, 70);
      const dy = -rand(30, 130);
      this.emit({
        kind: Kind.Return,
        x: x + dx,
        y: y + dy,
        vx: -dx / life,
        vy: -dy / life,
        life,
        size: rand(1.4, 3.2),
        turn: rand(-8, 8),
      });
    }
  }

  /** The theme's own fire reaching the UI (the fire theme's event): heats whatever is at (x, y), or
   *  the nearest thing within reach. Past MAX_BURNING_EVENT alight it only scorches. */
  ignite(x: number, y: number, reach: number, dose: number) {
    const w = this.w || innerWidth;
    const h = this.h || innerHeight;
    this.scan(performance.now(), h, w);
    let hit: Hit | null = this.under(x, y);
    if (!hit) {
      let best = 0;
      for (const n of this.within(x, y, reach)) {
        if (n.k > best) {
          best = n.k;
          hit = n;
        }
      }
    }
    if (!hit || this.gone.has(hit.el) || !hit.el.isConnected) return;
    const { box } = hit;
    const s = this.burnOf(hit.el, box).s;
    const full = this.burningCount >= MAX_BURNING_EVENT;
    s.heat(
      clamp(x - box.left, 0, box.width),
      clamp(y - box.top, 0, box.height),
      10,
      full ? 0.15 : dose,
    );
  }

  /** 0..1: how far the held press has charged. */
  private charged() {
    return clamp(this.heldT / CHARGE);
  }

  private ring(x: number, y: number, r: number, life: number, hue: Ring["hue"], width: number) {
    if (this.rings.length >= MAX_RINGS) this.rings.shift();
    this.rings.push({ x, y, t: 0, life, r, hue, width });
  }

  /** A fully charged press let go: the power bursts at the cursor. */
  private burst(power: PowerKind, x: number, y: number) {
    if (power === "lightning") {
      // Every strike at once, a shower of them.
      powerSound.impact(power, x, true);
      const taken = new Set<HTMLElement>();
      for (let i = 0; i < 5; i++) this.strike(taken, i === 0, i === 0 ? 1.8 : 1, { x, y });
      this.crackle(x, y, 6);
      this.ring(x, y, 150 * Math.sqrt(this.might), 0.4, HUE.lightning, 3);
      return;
    }
    this.blast(power, x, y, 1, this.might);
  }

  /** Alt-fire (a right-click tap): a shot the way the power is aimed, a strike from the sky for
   *  lightning, a pulse for rewind. */
  altFire(x: number, y: number) {
    const p = this.power;
    if (!p || this.paused) return;
    const m = affinity(p, this.theme) * (this.awake ? 2 : 1);
    if (p === "lightning") {
      // From the top of the window straight down to the click.
      const hit = this.under(x, y);
      const bolt = strike(
        x + rand(-90, 90),
        -10,
        x,
        y,
        4.5 * Math.min(1.8, Math.sqrt(m)),
        Math.min(2.5, m * 1.4),
        0.8,
      );
      this.addBolt(bolt);
      this.landing.push({ bolt, t: bolt.lead, x, y, hit, first: true, force: 1.5, might: m });
      return;
    }
    if (p === "rewind") {
      this.recall(x, y, 420);
      this.blast(p, x, y, 1.3, m);
      return;
    }
    const [dx, dy] = this.aim([0, -1]);
    this.shoot(p, x, y, dx, dy, 1);
  }

  /** Sends a shot off from (x, y) the way (dx, dy) points. */
  private shoot(p: PowerKind, x: number, y: number, dx: number, dy: number, size: number) {
    const m = affinity(p, this.theme) * (this.awake ? 2 : 1);
    powerSound.launch(p, x);
    if (this.shots.length >= MAX_SHOTS) this.shots.shift();
    const speed = SHOT_SPEED * (0.85 + 0.15 * Math.sqrt(m));
    this.shots.push({
      power: p,
      x,
      y,
      vx: dx * speed,
      vy: dy * speed,
      t: 0,
      m,
      size,
      skip: this.under(x, y)?.el ?? null,
    });
    this.ring(x, y, 48, 0.25, HUE[p], 3);
  }

  /** Shots fly on, leaving their trail, and go off on the first thing they reach (not the one they
   *  started over), or by themselves once they have flown far enough. */
  private shotStep(dt: number) {
    if (!this.shots.length) return;
    const keep: Shot[] = [];
    for (const s of this.shots) {
      const flight = s.cinderLife ? Math.min(dt, s.cinderLife - s.t) : dt;
      s.t += flight;
      // In small steps, so a fast shot cannot pass through a thin button.
      const n = Math.max(1, Math.ceil((Math.hypot(s.vx, s.vy) * flight) / 12));
      let hit: Hit | null = null;
      for (let i = 0; i < n && !hit; i++) {
        s.x += (s.vx * flight) / n;
        s.y += (s.vy * flight) / n;
        const h = this.under(s.x, s.y);
        if (!h) s.skip = null;
        else if (h.el !== s.skip && !this.gone.has(h.el)) hit = h;
      }
      const out = s.x < -30 || s.y < -30 || s.x > this.w + 30 || s.y > this.h + 30;
      if (out) continue;
      if (s.cinderLife) {
        if (hit) {
          const b = this.burnOf(hit.el, hit.box);
          const lx = s.x - b.box.left,
            ly = s.y - b.box.top;
          b.s.sear(lx, ly, 16, 0.55);
          if (this.burningCount < MAX_BURNING || b.s.burning) b.s.heat(lx, ly, 19, 2.4);
          for (let j = 0; j < 6; j++)
            this.emit({
              kind: Kind.Spark,
              x: s.x,
              y: s.y,
              vx: rand(-130, 130),
              vy: rand(-210, -60),
              life: rand(0.25, 0.6),
              size: rand(1, 2.5),
            });
          continue;
        }
        if (s.t >= s.cinderLife) continue;
      } else if (hit || s.t >= SHOT_LIFE) {
        this.blast(s.power, s.x, s.y, SHOT_BLAST * s.size, s.m, hit, s);
        continue;
      }
      this.trail(s, dt);
      keep.push(s);
    }
    this.shots = keep;
  }

  /** What a shot leaves behind as it flies. */
  private trail(s: Shot, dt: number) {
    const count = (rate: number) => Math.floor(rate * dt + Math.random());
    const speed = Math.hypot(s.vx, s.vy) || 1;
    const ux = s.vx / speed;
    const uy = s.vy / speed;
    const far = Math.sqrt(s.m);
    switch (s.power) {
      case "fire":
        for (let i = count(s.cinderLife ? 110 : 420); i > 0; i--) {
          this.emit({
            kind: Kind.Flame,
            x: s.x + rand(-9, 9),
            y: s.y + rand(-9, 9),
            vx: -ux * rand(40, 120) + rand(-50, 50),
            vy: -uy * rand(40, 120) + rand(-50, 50),
            life: rand(0.3, 0.55),
            size: rand(20, 32) * Math.min(1.4, far),
          });
        }
        for (let i = count(70); i > 0; i--) {
          this.emit({
            kind: Kind.Spark,
            x: s.x,
            y: s.y,
            vx: -ux * 120 + rand(-120, 120),
            vy: -uy * 120 + rand(-120, 60),
            life: rand(0.3, 0.6),
            size: rand(1.5, 3),
          });
        }
        touchScene(this.touch("fire", s.x, s.y, 55, 0.7, s.vx * 0.2, s.vy * 0.2), dt);
        break;
      case "water":
        for (let i = count(320); i > 0; i--) {
          this.emit({
            kind: Kind.Drop,
            x: s.x + rand(-8, 8),
            y: s.y + rand(-8, 8),
            vx: ux * speed * 0.3 + rand(-60, 60),
            vy: uy * speed * 0.3 + rand(-60, 20),
            life: rand(0.2, 0.45),
            size: rand(1.6, 3),
          });
        }
        touchScene(this.touch("water", s.x, s.y, 65, 0.9, s.vx * 0.2, s.vy * 0.2), dt);
        break;
      case "ice":
        for (let i = count(200); i > 0; i--) {
          this.emit({
            kind: Kind.Frost,
            x: s.x - ux * rand(0, 40) + rand(-6, 6),
            y: s.y - uy * rand(0, 40) + rand(-6, 6),
            vx: rand(-40, 40),
            vy: rand(-40, 40),
            life: rand(0.35, 0.7),
            size: rand(1.2, 3),
            turn: rand(-6, 6),
          });
        }
        for (let i = count(18); i > 0; i--) {
          this.emit({
            kind: Kind.Fog,
            x: s.x,
            y: s.y,
            vx: rand(-20, 20),
            vy: rand(-20, 20),
            life: rand(0.6, 1),
            size: rand(20, 32),
          });
        }
        touchScene(this.touch("ice", s.x, s.y, 65, 0.9, s.vx * 0.1, s.vy * 0.1), dt);
        break;
      case "wind":
        for (let i = count(160); i > 0; i--) {
          const a = rand(0, TAU);
          this.emit({
            kind: Kind.Air,
            x: s.x + Math.cos(a) * rand(8, 30),
            y: s.y + Math.sin(a) * rand(8, 30),
            vx: ux * speed * 0.4 - Math.sin(a) * 200,
            vy: uy * speed * 0.4 + Math.cos(a) * 200,
            life: rand(0.25, 0.45),
            size: 1,
            turn: rand(-6, 6),
            trail: true,
          });
        }
        touchScene(this.touch("wind", s.x, s.y, 140, 1.3, s.vx * 0.6, s.vy * 0.6), dt);
        break;
      case "void":
        for (let i = count(130); i > 0; i--) {
          const a = rand(0, TAU);
          const r = rand(28, 66);
          const v = rand(160, 260);
          this.emit({
            kind: Kind.Swirl,
            x: s.x + Math.cos(a) * r,
            y: s.y + Math.sin(a) * r,
            vx: -Math.sin(a) * v - Math.cos(a) * 120 + ux * speed * 0.5,
            vy: Math.cos(a) * v - Math.sin(a) * 120 + uy * speed * 0.5,
            life: rand(0.25, 0.45),
            size: rand(0.8, 1.6),
          });
        }
        touchScene(this.touch("void", s.x, s.y, 140, 1.3, 0, 0), dt);
        break;
      default:
        break;
    }
  }

  /** The power going off at (x, y): a charged release (size 1) or a shot landing (smaller). It acts
   *  on everything in reach, nearer harder; `hit` is what a shot struck. */
  private spall(hit: Hit, x: number, y: number, r: number, dx: number, dy: number) {
    const b = this.burns.get(hit.el);
    if (!b || b.s.icy <= 0.25 || this.gone.has(hit.el)) return;
    const lx = x - b.box.left,
      ly = y - b.box.top,
      depth = b.s.iceDepth(lx, ly, r);
    if (!b.s.cracked && depth <= 0.6) return;
    let off = 0;
    const q = this.combo("spall", x, b.el, 0.45, (still) => {
      off = b.s.shatter(lx, ly, r);
      if (!still || !off) return;
      let nearest: Hit | undefined,
        d = r * 1.6;
      for (const h of this.within(x, y, d)) {
        if (h.el === b.el || this.gone.has(h.el)) continue;
        const px = clamp(x, h.box.left, h.box.right) - x,
          py = clamp(y, h.box.top, h.box.bottom) - y;
        const distance = Math.hypot(px, py);
        if (px * dx + py * dy > 0 && distance < d) {
          nearest = h;
          d = distance;
        }
      }
      if (nearest) this.landPlate(nearest, x, y);
    });
    if (!q || !off) return;
    const n = Math.round(clamp(off * 4, 6, 14) * q);
    for (let j = 0; j < n; j++) {
      const a = Math.atan2(dy, dx) + ((j + Math.random()) / n - 0.5) * 0.87,
        v = rand(300, 600);
      this.emit({
        kind: Kind.Shard,
        x: x + rand(-14, 14),
        y: y + rand(-14, 14),
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        turn: rand(4, 9),
        size: rand(10, 22) * clamp(depth, 0.6, 1),
        life: 0.85,
        plate: b.el,
      });
    }
  }

  private landPlate(hit: Hit, x: number, y: number) {
    const { s, box } = this.burnOf(hit.el, hit.box);
    const lx = clamp(x - box.left, 5, box.width - 5),
      ly = clamp(y - box.top, 5, box.height - 5);
    s.dust(lx, ly, 18, 0.25);
    s.freeze(lx, ly, 18, 0.15);
    if (!this.calm)
      for (let i = Math.round(6 * this.quality); i > 0; i--)
        this.emit({
          kind: Kind.Shard,
          x,
          y,
          vx: rand(-135, 135),
          vy: rand(-160, 40),
          turn: rand(-14, 14),
          size: rand(2, 4),
          life: rand(0.24, 0.55),
        });
  }

  private blast(
    power: PowerKind,
    x: number,
    y: number,
    size: number,
    m: number,
    hit: Hit | null = null,
    shot?: Shot,
  ) {
    const far = Math.sqrt(m);
    const reach = 120 * size * far;
    if (power === this.power && !this.paused)
      powerSound.impact(power, x, size === 1 || (power === "fire" && size >= 1.15));
    this.ring(x, y, reach * 1.1, 0.45, HUE[power], 3);
    const near = [...this.within(x, y, reach)].filter(({ el }) => !this.gone.has(el));
    if (hit && !near.some((n) => n.el === hit.el)) near.push({ ...hit, k: 1 });
    const at = (box: DOMRect) =>
      [clamp(x - box.left, 0, box.width), clamp(y - box.top, 0, box.height)] as const;
    const radial = (
      kind: Kind,
      many: number,
      v0: number,
      v1: number,
      life: [number, number],
      sz: [number, number],
      up = 0,
    ) => {
      for (let i = many; i > 0; i--) {
        const a = rand(0, TAU);
        const v = rand(v0, v1) * size * far;
        this.emit({
          kind,
          x: x + Math.cos(a) * 4,
          y: y + Math.sin(a) * 4,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v - up,
          life: rand(life[0], life[1]),
          size: rand(sz[0], sz[1]),
          turn: rand(-8, 8),
          trail: kind === Kind.Air,
        });
      }
    };
    const most = Math.min(1.6, far);
    switch (power) {
      case "fire": {
        radial(Kind.Flame, Math.round(170 * size * most), 160, 420, [0.35, 0.7], [12, 22]);
        radial(Kind.Spark, 36, 200, 520, [0.4, 0.9], [2, 4], 80);
        for (const { el, box, k } of near) {
          const [lx, ly] = at(box);
          const dose =
            this.burningCount >= MAX_BURNING ? 0.3 : 2.2 * (0.4 + 0.6 * k) * Math.min(2, m);
          this.burnOf(el, box).s.heat(lx, ly, 26 * far, dose);
        }
        touchScene(this.touch("fire", x, y, reach, 1, 0, -200), 1 / 20);
        touchScene(this.touch("wind", x, y, reach * 1.4, 1.2, 0, 0), 1 / 30);
        break;
      }
      case "water": {
        radial(Kind.Drop, Math.round(170 * size * most), 200, 520, [0.25, 0.55], [1.3, 2.6], 160);
        radial(Kind.Mist, 14, 30, 90, [0.6, 1.1], [16, 30]);
        this.emit({ kind: Kind.Ripple, x, y, vx: 0, vy: 0, life: 0.5, size: 40 * size });
        let steam = 0;
        for (const { el, box, k } of near) {
          const [lx, ly] = at(box);
          steam += this.burnOf(el, box).s.soak(lx, ly, 44 * far, 0.9 * (0.4 + 0.6 * k) * m);
        }
        if (steam > 0.04) this.puffs(Kind.Steam, x, y - 10, Math.min(1, steam));
        const more = touchScene(this.touch("water", x, y, reach, 1.5, 0, 0), 1 / 10);
        if (more > 0) this.puffs(Kind.Steam, x, y, more);
        break;
      }
      case "ice": {
        this.freezeAt(x, y);
        radial(Kind.Frost, Math.round(180 * size * most), 120, 380, [0.45, 0.95], [1, 2.8]);
        radial(Kind.Shard, 18, 160, 360, [0.4, 0.8], [2, 4.5], 100);
        radial(Kind.Fog, 12, 40, 120, [0.9, 1.5], [18, 30]);
        let steam = 0;
        for (const { el, box, k } of near) {
          const [lx, ly] = at(box);
          const s = this.burnOf(el, box).s;
          const cold = (0.4 + 0.6 * k) * m;
          steam += s.freeze(lx, ly, 50 * far, 1.65 * cold);
          s.dust(lx, ly, 50 * far, 0.24 * cold);
        }
        if (steam > 0.04) this.puffs(Kind.Steam, x, y - 10, Math.min(1, steam));
        touchScene(this.touch("ice", x, y, reach * 1.2, 1.5, 0, 0), 1 / 10);
        break;
      }
      case "wind": {
        const speed = shot ? Math.hypot(shot.vx, shot.vy) : 0;
        const [dx, dy] = shot && speed ? [shot.vx / speed, shot.vy / speed] : this.aim([1, 0]);
        this.gust(x, y, dx, dy);
        const target = hit ?? this.under(x, y);
        if (target && size !== 1) this.spall(target, x, y, reach, dx, dy);
        radial(Kind.Air, Math.round(90 * size * most), 500, 900, [0.35, 0.6], [1, 1]);
        radial(Kind.Dust, 40, 350, 700, [0.5, 1], [0.7, 1.5]);
        for (const { el, box } of this.within(x, y, reach * 1.6)) {
          const b = this.burns.get(el);
          // A charged release must not put out its own fire or strip the fresh snow.
          if (!b || (this.whirl && b.s.hottest > 0.35) || (this.blizzard > 0.05 && b.s.icy > 0))
            continue;
          b.s.blow(x - box.left, y - box.top, reach * 1.6, 2 * m);
        }
        touchScene(this.touch("wind", x, y, reach * 2, 2, 0, 0), 1 / 10);
        break;
      }
      case "void": {
        // A ring of matter falling in, then the pull.
        for (let i = Math.round(110 * size * most); i > 0; i--) {
          const a = rand(0, TAU);
          const r = reach * rand(0.6, 1.1);
          const v = rand(260, 420);
          this.emit({
            kind: Kind.Swirl,
            x: x + Math.cos(a) * r,
            y: y + Math.sin(a) * r,
            vx: -Math.sin(a) * v - Math.cos(a) * r * 2.2,
            vy: Math.cos(a) * v - Math.sin(a) * r * 2.2,
            life: rand(0.35, 0.55),
            size: rand(0.8, 2),
          });
        }
        for (const { el, box, k } of near) {
          const b = this.burns.get(el);
          if (b && this.fed < 0.6) b.s.blow(x - box.left, y - box.top, reach, 1.5 * k * m);
        }
        touchScene(this.touch("void", x, y, reach * 1.8, 2, 0, 0), 1 / 6);
        break;
      }
      case "rewind": {
        // Light gathers in from all round, and the marks in reach wind back.
        for (let i = Math.round(70 * size * most); i > 0; i--) {
          const a = rand(0, TAU);
          const r = reach * rand(0.7, 1.1);
          this.emit({
            kind: Kind.Mote,
            x: x + Math.cos(a) * r,
            y: y + Math.sin(a) * r,
            vx: -Math.cos(a) * r * 2.4 + Math.sin(a) * 90,
            vy: -Math.sin(a) * r * 2.4 - Math.cos(a) * 90,
            life: rand(0.35, 0.55),
            size: rand(1.5, 3),
          });
        }
        for (const { el, box } of this.within(x, y, reach)) {
          const b = this.burns.get(el);
          if (b) b.s.rewind(x - box.left, y - box.top, reach, 3 * m);
        }
        break;
      }
      case "lightning": {
        this.crackle(x, y, 6);
        break;
      }
    }
  }

  private burnStep(dt: number) {
    for (const b of this.burns.values()) {
      const { box, s } = b;
      s.step(dt);
      // Flames rise from the burning front, smoke above it, the odd spark; ash comes off where it
      // burnt through.
      for (let i = Math.floor(s.burning * 0.3 * dt + Math.random()); i > 0 && s.front.length; i--) {
        const k = s.front[Math.floor(Math.random() * s.front.length)]!;
        const [x, y] = s.cellAt(k);
        this.emit({
          kind: Kind.Flame,
          x: box.left + x,
          y: box.top + y,
          vx: rand(-12, 12),
          vy: -rand(20, 60),
          life: rand(0.35, 0.7),
          size: rand(6, 10) + 7 * Math.min(1, s.tempOf(k) / 1.5),
          turn: UNSEEN,
        });
      }
      if (Math.random() < s.burning * 0.012 * dt && s.front.length) {
        const [x, y] = s.cellAt(s.front[Math.floor(Math.random() * s.front.length)]!);
        this.puffs(Kind.Smoke, box.left + x, box.top + y - 16, 0.17);
      }
      if (Math.random() < s.burning * 0.006 * dt && s.front.length) {
        const [x, y] = s.cellAt(s.front[Math.floor(Math.random() * s.front.length)]!);
        this.emit({
          kind: Kind.Spark,
          x: box.left + x,
          y: box.top + y,
          vx: rand(-60, 60),
          vy: -rand(120, 260),
          life: rand(0.5, 1.1),
          size: rand(2, 3.5),
        });
      }
      for (const k of s.ash) {
        if (Math.random() > 0.05) continue;
        const [x, y] = s.cellAt(k);
        this.emit({
          kind: Kind.Ash,
          x: box.left + x,
          y: box.top + y,
          vx: rand(-20, 20),
          vy: -rand(20, 60),
          life: rand(2, 4),
          size: rand(1.5, 3.5),
        });
      }
      s.ash = [];
      // Water boiled off by heat rises as steam.
      if (s.steam > 0.08) {
        const k = s.front.length ? s.front[Math.floor(Math.random() * s.front.length)]! : -1;
        const [x, y] = k >= 0 ? s.cellAt(k) : [rand(0, box.width), rand(0, box.height)];
        this.puffs(Kind.Steam, box.left + x, box.top + y - 8, Math.min(1, s.steam * 0.4));
        s.steam = 0;
      }
      // Ice catches the light; melting, it drips off the bottom edge.
      if (s.icy > 0.01 && Math.random() < dt * Math.min(3, s.icy * 12)) {
        const k = s.icyCell();
        if (k >= 0) {
          const [x, y] = s.cellAt(k);
          this.emit({
            kind: Kind.Glint,
            x: box.left + x,
            y: box.top + y,
            vx: 0,
            vy: 0,
            life: rand(0.35, 0.7),
            size: rand(3, 6),
          });
        }
      }
      // Water running off the bottom edge, and melt off icicle tips, drips down onto what is below.
      for (const d of s.drips) {
        if (d.side) {
          this.emit({
            kind: Kind.Drop,
            turn: RUNS,
            x: d.side < 0 ? box.left - 1 : box.right + 1,
            y: box.top + d.y,
            vx: d.ux * 0.5,
            vy: rand(10, 40),
            size: rand(1.6, 2.2),
            life: 3,
            dirt: d.dirt,
          });
          continue;
        }
        if (d.below === 0) {
          this.gather(b, box.left + d.x, d.dirt);
          continue;
        }
        this.emit({
          kind: Kind.Drop,
          x: box.left + d.x + rand(-1, 1),
          y: box.bottom + d.below + 1,
          vx: rand(-6, 6),
          vy: rand(10, 40),
          life: 3,
          size: rand(1.5, 2.4),
          turn: RUNS,
          dirt: d.dirt,
        });
      }
      s.drips = [];
      // Frost vapour off a running freeze.
      if (s.freezing.length && Math.random() < dt * Math.min(10, s.freezing.length * 0.15)) {
        const [x, y] = s.cellAt(s.freezing[Math.floor(Math.random() * s.freezing.length)]!);
        this.emit({
          kind: Kind.Fog,
          x: box.left + x,
          y: box.top + y,
          vx: rand(-10, 10),
          vy: rand(5, 20),
          life: rand(0.8, 1.4),
          size: rand(8, 16),
        });
      }
      // Heat passes across to anything touching it.
      if (s.hottest > 0.6) this.conduct(b, dt, false);
      // And so does a running freeze.
      if (s.freezing.length) this.conduct(b, dt, true);
      this.show(b);
      if (!b.attached && s.clean) {
        b.el.style.filter = b.filter;
        this.burns.delete(b.el);
      }
    }
  }

  /** Fire (or a freeze) jumps the gap to whatever it touches, where the facing edge is burning (or
   *  setting). */
  private conduct(b: Burn, dt: number, cold: boolean) {
    const { box, s } = b;
    for (const { el, box: other } of this.boxes) {
      if (el === b.el) continue;
      // Enough is alight: what burns goes on burning, but the fire takes nothing new.
      if (!cold && this.burningCount >= MAX_BURNING && !this.burns.get(el)?.s.burning) continue;
      const contact = sharedEdge(box, other);
      if (!contact) continue;
      const { across, below, lo, hi, near, far } = contact;
      // Heat rises: a flame underneath catches what is above it far faster than the reverse. Cold
      // sinks, so a freeze goes down faster than up.
      const lift = across ? 1 : below !== cold ? 0.5 : 2.2;
      let target: Burn | undefined;
      for (let q = lo + CELL; q < hi - CELL; q += CELL * 2) {
        const px = across ? near - box.left : q - box.left;
        const py = across ? q - box.top : near - box.top;
        const t = cold ? s.frostAt(px, py) : s.flameAt(px, py);
        if (t < 0.6) continue;
        target ??= this.burnOf(el, other);
        const tx = across ? far - other.left : q - other.left;
        const ty = across ? q - other.top : far - other.top;
        if (cold) target.s.freeze(tx, ty, 9, dt * t * 3 * lift);
        else target.s.heat(tx, ty, 9, dt * t * 3.5 * lift);
      }
    }
  }

  private show(b: Burn) {
    const i = this.gpu ? 0 : Math.round(Math.min(1, b.s.icy * 1.5) * 20) / 20;
    let f = b.filter;
    if (i > 0) f += ` saturate(${1 - 0.35 * i}) brightness(${1 + 0.1 * i})`;
    f = f.trim();
    if (f === b.shown) return;
    b.shown = f;
    b.el.style.filter = f;
  }

  /** Puts everything back: no marks, no filters. */
  clear() {
    this.motion?.removeEventListener("change", this.onMotion);
    for (const a of this.shakes) a.cancel();
    this.shakes = [];
    this.giveAllBack(false);
    for (const b of this.burns.values()) b.el.style.filter = b.filter;
    this.burns.clear();
    this.selectPower(null, this.time * 1000);
    this.bits = [];
    this.beads.clear();
    this.hangs.clear();
    this.bolts = [];
    this.shots = [];
    this.rings = [];
    this.crawls = [];
    this.whirl = null;
  }

  draw(g: CanvasRenderingContext2D, dpr: number, soft: CanvasRenderingContext2D) {
    const time = performance.now() / 1000;
    const c = this.pointer;
    const on = c.x > -1e4;
    // Ice is drawn at full resolution: only a few elements a frame, those waiting longest first, so a
    // freeze over the whole window does not stall a frame.
    const due: Burn[] = [];
    for (const b of this.burns.values()) if (b.s.iceDue(time)) due.push(b);
    if (due.length > ICE_PER_FRAME) due.sort((a, b) => a.s.iceAt - b.s.iceAt);
    const iceNow = new Set(due.slice(0, ICE_PER_FRAME));
    // Each element: its marks, water, ice and glow, clipped to its shape, then the light it throws.
    for (const b of this.burns.values()) {
      const { box, s } = b;
      s.paint(time, iceNow.has(b));
      g.save();
      g.beginPath();
      g.roundRect(box.left, box.top, box.width, box.height, b.radius);
      g.clip();
      try {
        s.draw(g, box.left, box.top, dpr, time);
      } finally {
        g.restore();
      }
      s.drawIcicles(g, box.left, box.top);
      s.bloom(g, box.left, box.top);
    }
    const sharp = g;
    g = soft;
    g.setTransform(dpr / 2, 0, 0, dpr / 2, 0, 0);
    g.clearRect(0, 0, (g.canvas.width * 2) / dpr, (g.canvas.height * 2) / dpr);
    if (this.calm) return;
    g.globalCompositeOperation = "lighter";
    const light = this.flames[Math.floor(SHADES * 0.45)]!;
    for (const b of this.burns.values()) {
      if (b.s.burning < 1) continue;
      const r = Math.min(160, Math.max(b.box.width, b.box.height) * 1.3);
      g.globalAlpha = Math.min(0.2, b.s.burning * 0.004);
      g.drawImage(
        light,
        b.box.left + b.box.width / 2 - r,
        b.box.top + b.box.height / 2 - r,
        r * 2,
        r * 2,
      );
    }
    if (this.power === "fire" && on && !this.paused) {
      const r = c.down ? 230 : 110;
      const [dx, dy] = this.aim([0, -1]);
      // Held, its light falls on what the jet is burning, and the jet is white-hot near its root (the root
      // itself is the cursor: drawPointer).
      const out = c.down ? 70 : 0;
      g.globalAlpha = c.down ? 0.2 : 0.12;
      g.drawImage(light, c.x + dx * out - r, c.y + dy * out - r, r * 2, r * 2);
      if (c.down) {
        const hot = this.flames[SHADES - 1]!;
        const beat = 1 + 0.06 * Math.sin(time * 23);
        for (let i = 1; i < 3; i++) {
          const s = (26 - 6 * i) * beat;
          g.globalAlpha = 0.5 - 0.12 * i;
          g.drawImage(hot, c.x + dx * i * 32 - s, c.y + dy * i * 32 - s, s * 2, s * 2);
        }
      }
    }
    // Smoke, mist and fog: soft and see-through, over the UI.
    g.globalCompositeOperation = "source-over";
    for (const b of this.bits) {
      const u = b.age / b.life;
      const fade = Math.sin(Math.PI * u);
      let sprite: HTMLCanvasElement | null = null;
      if (b.kind === Kind.Smoke) {
        g.globalAlpha = 0.28 * fade;
        sprite = this.smoke;
      } else if (b.kind === Kind.Mist) {
        g.globalAlpha = 0.1 * fade;
        sprite = this.haze;
      } else if (b.kind === Kind.Fog) {
        g.globalAlpha = 0.1 * fade;
        sprite = this.fog;
      }
      if (sprite) g.drawImage(sprite, b.x - b.size, b.y - b.size, b.size * 2, b.size * 2);
    }
    g = sharp;
    for (const b of this.bits) {
      if (b.kind === Kind.Bead) {
        const [dx, dy] = this.beadTail(b);
        this.lens(g, b.x, b.y, b.size, dx, dy);
      } else if (b.kind === Kind.Hang) {
        const { lip, r, half, foot, neck } = this.pendant(b);
        if (foot) this.lens(g, b.x, lip - 0.56 * r, 0.6 * r, 0, 0, foot);
        if (b.turn === 2 && neck > 0) {
          g.strokeStyle = "rgb(190,218,250)";
          g.globalAlpha = 0.55 * clamp(r / 0.6);
          g.lineWidth = neck * 2;
          g.beginPath();
          g.moveTo(b.x, lip - 0.2 * r);
          g.lineTo(b.x, b.y);
          g.stroke();
        }
        this.lens(g, b.x + half, b.y, r, half * 2, 0);
      }
    }
    this.drawLight(g, dpr, time, soft);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawMatter(g);
    this.drawUlt(g, time);
    this.drawShots(g, time);
    drawBolts(g, this.bolts);
    this.drawRings(g);
    this.drawHose(g, time);
    this.drawWaking(g, time);
    this.drawReactions(g);
    this.drawSlam(g);
    g.globalAlpha = 1;
  }

  /** Everything that gives off light, added on. */
  private drawLight(
    g: CanvasRenderingContext2D,
    dpr: number,
    time: number,
    soft: CanvasRenderingContext2D,
  ) {
    soft.globalCompositeOperation = "lighter";
    g.globalCompositeOperation = "lighter";
    g.lineCap = "round";
    for (const b of this.bits) {
      const u = b.age / b.life;
      switch (b.kind) {
        case Kind.Flame: {
          // Hot and white-yellow at birth, cooling through orange to a dull red, drawn out along the
          // way it moves so the flame reads as a tongue, not a dot.
          const shade = Math.min(SHADES - 1, Math.floor((1 - u) ** 1.3 * SHADES));
          soft.globalAlpha = 0.5 * (1 - u) ** 1.1 * Math.min(1, b.age * 25);
          const s = b.size * (0.6 + 0.8 * u);
          const speed = Math.hypot(b.vx, b.vy);
          const long = 1 + Math.min(speed / 260, 1.3);
          const cos = speed > 1 ? b.vx / speed : 1;
          const sin = speed > 1 ? b.vy / speed : 0;
          const thin = 1 / Math.sqrt(long);
          soft.setTransform(
            cos * long * (dpr / 2),
            sin * long * (dpr / 2),
            -sin * thin * (dpr / 2),
            cos * thin * (dpr / 2),
            b.x * (dpr / 2),
            b.y * (dpr / 2),
          );
          soft.drawImage(this.flames[shade]!, -s, -s, s * 2, s * 2);
          break;
        }
        case Kind.Spark:
          g.globalAlpha = 1 - u;
          g.drawImage(this.spark, b.x - b.size * 2, b.y - b.size * 2, b.size * 4, b.size * 4);
          break;
        case Kind.Zap:
          g.globalAlpha = 1 - u;
          g.drawImage(this.zap, b.x - b.size * 2, b.y - b.size * 2, b.size * 4, b.size * 4);
          break;
        case Kind.Mote:
          g.globalAlpha = 0.9 * Math.sin(Math.PI * u);
          g.drawImage(this.mote, b.x - b.size * 2, b.y - b.size * 2, b.size * 4, b.size * 4);
          break;
        case Kind.Burst: {
          const r = b.size * (0.5 + u);
          g.globalAlpha = 0.6 * (1 - u) ** 2;
          g.drawImage(this.electric, b.x - r, b.y - r, r * 2, r * 2);
          break;
        }
        case Kind.Swirl: {
          // Infalling matter, streaked along its orbit, hotter (whiter) as it gets close.
          const speed = Math.hypot(b.vx, b.vy) || 1;
          const len = Math.min(16, speed * 0.025);
          g.globalAlpha = 0.75 * Math.sin(Math.PI * u);
          g.strokeStyle = "rgb(255,226,182)";
          g.lineWidth = b.size;
          g.beginPath();
          g.moveTo(b.x, b.y);
          g.lineTo(b.x - (b.vx / speed) * len, b.y - (b.vy / speed) * len);
          g.stroke();
          break;
        }
        case Kind.Frost: {
          // A six-armed crystal turning and twinkling; the small ones are just points of light.
          g.globalAlpha = (0.55 + 0.45 * Math.sin(b.age * 18 + b.seed)) * (1 - u * 0.6);
          g.strokeStyle = "rgb(225,242,255)";
          g.fillStyle = "rgb(225,242,255)";
          if (b.size < 1.8) {
            g.fillRect(b.x - b.size / 2, b.y - b.size / 2, b.size, b.size);
            break;
          }
          const a0 = b.seed + b.age * b.turn;
          const arm = b.size * 1.6;
          g.lineWidth = 0.8;
          g.beginPath();
          for (let i = 0; i < 3; i++) {
            const a = a0 + (i * Math.PI) / 3;
            g.moveTo(b.x - Math.cos(a) * arm, b.y - Math.sin(a) * arm);
            g.lineTo(b.x + Math.cos(a) * arm, b.y + Math.sin(a) * arm);
          }
          g.stroke();
          break;
        }
        case Kind.Glint: {
          // A star of light on the ice.
          const r = b.size * Math.sin(Math.PI * u);
          g.globalAlpha = 0.9;
          g.strokeStyle = "rgb(240,250,255)";
          g.lineWidth = 0.9;
          g.beginPath();
          g.moveTo(b.x - r, b.y);
          g.lineTo(b.x + r, b.y);
          g.moveTo(b.x, b.y - r * 1.3);
          g.lineTo(b.x, b.y + r * 1.3);
          g.stroke();
          g.globalAlpha = 0.5 * Math.sin(Math.PI * u);
          g.drawImage(this.mote, b.x - r, b.y - r, r * 2, r * 2);
          break;
        }
      }
    }
    // Only flames draw on the soft layer here, and each sets its own transform.
    if (this.flameCount) soft.setTransform(dpr / 2, 0, 0, dpr / 2, 0, 0);
    g.globalCompositeOperation = "source-over";
  }

  private lens(
    g: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    dx: number,
    dy: number,
    strength = 1,
  ) {
    if (r <= 0) return;
    const alpha = clamp(r / 0.6) * strength;
    const length = Math.hypot(dx, dy);
    x -= dx / 2;
    y -= dy / 2;
    g.globalAlpha = 0.5 * alpha;
    g.fillStyle = "rgb(6,12,20)";
    g.beginPath();
    g.ellipse(x, y, r + length / 2, r, Math.atan2(dy, dx), 0, TAU);
    g.fill();
    g.globalAlpha = 0.55 * alpha;
    g.strokeStyle = "rgb(190,218,250)";
    g.lineWidth = 0.7;
    g.stroke();
    g.globalAlpha = 0.9 * alpha;
    g.fillStyle = "rgb(240,248,255)";
    g.beginPath();
    g.arc(x - r * 0.35, y - r * 0.4, r * 0.28, 0, TAU);
    g.fill();
  }

  /** Things with substance: ash, steam, water, ice shards, air and dust. */
  private drawMatter(g: CanvasRenderingContext2D) {
    g.globalCompositeOperation = "source-over";
    g.lineCap = "round";
    for (const b of this.bits) {
      const u = b.age / b.life;
      switch (b.kind) {
        case Kind.Ash: {
          // Grey flakes turning over as they fall.
          g.globalAlpha = 0.6 * (1 - u);
          g.fillStyle = u < 0.12 ? "rgb(255,150,70)" : "rgb(92,88,84)";
          const flip = Math.abs(Math.sin(b.age * 5 + b.seed));
          g.fillRect(
            b.x - b.size / 2,
            b.y - (b.size * flip) / 2,
            b.size,
            Math.max(0.6, b.size * flip),
          );
          break;
        }
        case Kind.Steam:
          g.globalAlpha = 0.3 * Math.sin(Math.PI * u);
          g.drawImage(this.steam, b.x - b.size, b.y - b.size, b.size * 2, b.size * 2);
          break;
        case Kind.Drop: {
          const { speed, r, time, fade } = this.dropShape(b);
          const runs = b.turn === RUNS;
          if (runs && speed < 300) {
            this.lens(g, b.x, b.y, r, b.vx * (time - 0.014), b.vy * (time - 0.014));
            break;
          }
          const tx = b.x - b.vx * time,
            ty = b.y - b.vy * time;
          g.globalAlpha = (0.55 + 0.2 * b.dirt) * fade;
          g.strokeStyle =
            b.dirt > 0.15 ? "rgb(96,84,74)" : runs ? "rgb(190,218,250)" : "rgb(150,195,240)";
          g.lineWidth = runs ? 2 * r : b.size;
          g.beginPath();
          g.moveTo(b.x, b.y);
          g.lineTo(tx, ty);
          g.stroke();
          if (runs) {
            // Keep a translucent core under the streak's rim as the shutter opens.
            g.strokeStyle = "rgb(6,12,20)";
            g.globalAlpha = 0.7 * fade;
            g.lineWidth = Math.max(0.1, 2 * r - 1.6);
            g.stroke();
            this.lens(g, b.x, b.y, r, 0, 0, 0.75 * fade);
            break;
          }
          g.globalAlpha = 0.9 * fade;
          g.strokeStyle = "rgb(235,245,255)";
          g.lineWidth = b.size * 0.45;
          g.beginPath();
          g.moveTo(b.x, b.y);
          g.lineTo((b.x + tx) / 2, (b.y + ty) / 2);
          g.stroke();
          break;
        }
        case Kind.Splash:
          g.globalAlpha = 0.8 * (1 - u);
          g.fillStyle = "rgb(205,228,255)";
          g.beginPath();
          g.arc(b.x, b.y, b.size, 0, TAU);
          g.fill();
          break;
        case Kind.Ripple: {
          g.globalAlpha = 0.5 * (1 - u);
          g.strokeStyle = "rgb(200,225,255)";
          g.lineWidth = 1;
          g.beginPath();
          g.ellipse(b.x, b.y, b.size * (0.2 + u), b.size * (0.2 + u) * 0.45, 0, 0, TAU);
          g.stroke();
          break;
        }
        case Kind.Shard: {
          // A splinter of ice tumbling, catching the light on one side.
          const a = b.seed + b.age * b.turn;
          const s = b.size;
          g.globalAlpha = (b.plate ? 0.48 : 0.85) * (1 - u * u);
          g.fillStyle = "rgb(214,236,255)";
          g.beginPath();
          g.moveTo(b.x + Math.cos(a) * s, b.y + Math.sin(a) * s);
          g.lineTo(b.x + Math.cos(a + 2.4) * s * 0.5, b.y + Math.sin(a + 2.4) * s * 0.5);
          g.lineTo(b.x + Math.cos(a + 3.6) * s * 0.6, b.y + Math.sin(a + 3.6) * s * 0.6);
          g.closePath();
          g.fill();
          g.strokeStyle = "rgb(250,253,255)";
          g.lineWidth = 0.6;
          g.stroke();
          break;
        }
        case Kind.Air: {
          // A streamline: its path, thin and faint at the tail, brighter at the head.
          const t = b.trail;
          if (!t || t.length < 4) break;
          const fade = 0.3 * Math.sin(Math.PI * u);
          const n = t.length / 2;
          const mid = Math.floor(n / 2);
          g.strokeStyle = "rgb(235,240,248)";
          // Two strokes, not one a segment: the faint thin tail, then the brighter head.
          for (const [from, to, alpha, width] of [
            [0, mid, 0.3, 0.6],
            [mid, n - 1, 0.8, 1.3],
          ] as const) {
            if (to <= from) continue;
            g.globalAlpha = fade * alpha;
            g.lineWidth = width;
            g.beginPath();
            g.moveTo(t[from * 2]!, t[from * 2 + 1]!);
            for (let i = from + 1; i <= to; i++) g.lineTo(t[i * 2]!, t[i * 2 + 1]!);
            g.stroke();
          }
          break;
        }
        case Kind.Dust:
          g.globalAlpha = 0.55 * (1 - u);
          g.fillStyle = "rgb(214,204,188)";
          g.fillRect(b.x - b.size / 2, b.y - b.size / 2, b.size, b.size);
          break;
      }
    }
  }

  /** How far the cursor's art reaches from the pointer, px (its canvas is twice this). */
  cursorReach() {
    if (this.power !== "void") return 96;
    return this.awake ? 456 : 160;
  }

  /** The cursor, drawn on its own small canvas (PowerLayer.tsx), which follows the pointer at the
   *  screen's full rate. */
  drawPointer(g: CanvasRenderingContext2D) {
    const c = this.pointer;
    if (this.returning && !this.calm && c.down) {
      g.save();
      g.globalAlpha = 0.76;
      g.strokeStyle = "rgb(255,236,202)";
      g.lineWidth = 1.6;
      g.beginPath();
      g.arc(c.x, c.y, 34, -Math.PI / 2, -Math.PI / 2 + (TAU * this.returning.t) / 0.6);
      g.stroke();
      g.restore();
    }

    const time = this.calm ? 0 : performance.now() / 1000;
    if (this.power === "lightning" && c.x > -1e4 && !this.paused) {
      const r = 16 + 3 * Math.sin(time * 40);
      g.globalAlpha = 0.45;
      g.drawImage(this.electric, c.x - r, c.y - r, r * 2, r * 2);
    }
    if (this.power === "fire" && c.x > -1e4 && !this.paused) {
      // The root of the flame stays right under the hand; the flames it throws trail from it.
      const r =
        (this.gpu ? (c.down ? 15 : 8) : c.down ? 24 : 12) * (1 + 0.06 * Math.sin(time * 23));
      g.globalCompositeOperation = "lighter";
      g.globalAlpha = (c.down ? 0.7 : 0.6) * (this.gpu ? 0.75 : 1);
      g.drawImage(this.flames[SHADES - 1]!, c.x - r, c.y - r, r * 2, r * 2);
    }
    this.drawCursor(g, time);
    this.drawCharge(g, time);
    g.globalAlpha = 1;
  }

  /** The cursor for each power (fire's is the root of its own flame, above). */
  private drawCursor(g: CanvasRenderingContext2D, time: number) {
    const c = this.pointer;
    // Resting (Alt held): the system cursor is back, over the app.
    if (c.x <= -1e4 || !this.power || this.paused) return;
    g.globalCompositeOperation = "source-over";
    g.lineCap = "round";
    g.lineJoin = "round";
    if (this.awake && !this.gpu) {
      this.drawAwake(g, time);
      return;
    }
    if (this.awake) {
      // Awake on the card: a soft light round the same cursor; the power itself shows the rest.
      const r = 46 + 5 * Math.sin(time * 4) + (c.down ? 12 : 0);
      const aura = g.createRadialGradient(c.x, c.y, 0, c.x, c.y, r);
      aura.addColorStop(0, rgb(HUE[this.power], 0.22));
      aura.addColorStop(0.45, rgb(HUE[this.power], 0.06));
      aura.addColorStop(1, rgb(HUE[this.power], 0));
      g.globalAlpha = 1;
      g.fillStyle = aura;
      g.fillRect(c.x - r, c.y - r, r * 2, r * 2);
    }
    // Which way it is aimed: a small chevron just off the cursor.
    if (this.heading && this.power !== "void" && this.power !== "rewind") {
      const [hx, hy] = this.heading;
      const a = Math.atan2(hy, hx);
      const px = c.x + hx * 22;
      const py = c.y + hy * 22;
      g.globalAlpha = 0.7;
      g.strokeStyle = "rgb(240,244,250)";
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(px + Math.cos(a + 2.5) * 5, py + Math.sin(a + 2.5) * 5);
      g.lineTo(px, py);
      g.lineTo(px + Math.cos(a - 2.5) * 5, py + Math.sin(a - 2.5) * 5);
      g.stroke();
    }
    switch (this.power) {
      case "water": {
        // A glassy drop.
        g.globalAlpha = 0.35;
        g.fillStyle = "rgb(120,175,235)";
        g.beginPath();
        g.moveTo(c.x, c.y - 10);
        g.quadraticCurveTo(c.x + 8, c.y + 1, c.x, c.y + 6);
        g.quadraticCurveTo(c.x - 8, c.y + 1, c.x, c.y - 10);
        g.fill();
        g.globalAlpha = 0.95;
        g.strokeStyle = "rgb(200,228,255)";
        g.lineWidth = 1.4;
        g.stroke();
        g.fillStyle = "rgb(245,250,255)";
        g.beginPath();
        g.arc(c.x - 2.2, c.y - 0.5, 1.2, 0, TAU);
        g.fill();
        break;
      }
      case "ice": {
        // A snowflake, turning slowly.
        const a0 = time * 0.8;
        g.globalAlpha = 0.95;
        g.strokeStyle = "rgb(222,240,255)";
        g.lineWidth = 1.3;
        g.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = a0 + (i * Math.PI) / 3;
          const ex = c.x + Math.cos(a) * 9;
          const ey = c.y + Math.sin(a) * 9;
          g.moveTo(c.x, c.y);
          g.lineTo(ex, ey);
          const mx = c.x + Math.cos(a) * 5.5;
          const my = c.y + Math.sin(a) * 5.5;
          g.moveTo(mx, my);
          g.lineTo(mx + Math.cos(a + 0.8) * 3, my + Math.sin(a + 0.8) * 3);
          g.moveTo(mx, my);
          g.lineTo(mx + Math.cos(a - 0.8) * 3, my + Math.sin(a - 0.8) * 3);
        }
        g.stroke();
        break;
      }
      case "wind": {
        // Three arcs going round, faster while it blows.
        const spin = time * (c.down ? 9 : 3);
        g.globalAlpha = 0.9;
        g.strokeStyle = "rgb(235,240,248)";
        g.lineWidth = 1.5;
        for (let i = 0; i < 3; i++) {
          const a = spin + (i * TAU) / 3;
          g.beginPath();
          g.arc(c.x, c.y, 4 + i * 2.5, a, a + 2.2);
          g.stroke();
        }
        break;
      }
      case "lightning":
        g.globalAlpha = 1;
        g.fillStyle = "rgb(245,248,255)";
        g.beginPath();
        g.arc(c.x, c.y, 2.2, 0, TAU);
        g.fill();
        break;
      case "void":
        if (!this.gpu) this.drawVoid(g, time);
        break;
      case "rewind": {
        // An arrow going round backwards, and while held the reach it works over.
        const spin = -time * (c.down ? 5 : 1.5);
        g.globalAlpha = 0.95;
        g.strokeStyle = "rgb(255,242,220)";
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(c.x, c.y, 8, spin, spin + 4.6);
        g.stroke();
        const hx = c.x + Math.cos(spin) * 8;
        const hy = c.y + Math.sin(spin) * 8;
        const ta = spin - Math.PI / 2;
        g.beginPath();
        g.moveTo(hx + Math.cos(ta + 0.6) * 4, hy + Math.sin(ta + 0.6) * 4);
        g.lineTo(hx, hy);
        g.lineTo(hx + Math.cos(ta - 0.9) * 4, hy + Math.sin(ta - 0.9) * 4);
        g.stroke();
        if (c.down) {
          g.globalAlpha = 0.18;
          g.lineWidth = 1;
          g.setLineDash([3, 6]);
          g.beginPath();
          g.arc(c.x, c.y, 80, spin * 0.3, spin * 0.3 + TAU);
          g.stroke();
          g.setLineDash([]);
        }
        break;
      }
    }
  }

  /** Each shot's head: a fireball, a ball of water, an ice lance, a knot of wind, a small void. */
  private drawShots(g: CanvasRenderingContext2D, time: number) {
    if (!this.shots.length) return;
    for (const s of this.shots) {
      const speed = Math.hypot(s.vx, s.vy) || 1;
      const a = Math.atan2(s.vy, s.vx);
      const ux = s.vx / speed;
      const uy = s.vy / speed;
      switch (s.power) {
        case "fire": {
          g.globalCompositeOperation = "lighter";
          g.globalAlpha = 0.9;
          const big = this.flames[SHADES - 1]!;
          g.drawImage(big, s.x - 66, s.y - 66, 132, 132);
          g.globalAlpha = 1;
          g.drawImage(this.warm, s.x - 28, s.y - 28, 56, 56);
          g.drawImage(this.flames[SHADES - 1]!, s.x - 22, s.y - 22, 44, 44);
          break;
        }
        case "water": {
          g.globalCompositeOperation = "lighter";
          g.globalAlpha = 0.6;
          g.drawImage(this.haze, s.x - 40, s.y - 40, 80, 80);
          g.globalCompositeOperation = "source-over";
          g.save();
          g.translate(s.x, s.y);
          g.rotate(a);
          g.globalAlpha = 0.55;
          g.fillStyle = "rgb(110,170,235)";
          g.beginPath();
          g.ellipse(0, 0, 18, 11.5, 0, 0, TAU);
          g.fill();
          g.globalAlpha = 0.95;
          g.strokeStyle = "rgb(200,228,255)";
          g.lineWidth = 2;
          g.stroke();
          g.fillStyle = "rgb(245,250,255)";
          g.beginPath();
          g.arc(4, -4.5, 2.8, 0, TAU);
          g.fill();
          g.restore();
          break;
        }
        case "ice": {
          g.globalCompositeOperation = "lighter";
          g.globalAlpha = 0.75;
          g.drawImage(this.fog, s.x - 44, s.y - 44, 88, 88);
          g.globalCompositeOperation = "source-over";
          g.save();
          g.translate(s.x, s.y);
          g.rotate(a);
          g.globalAlpha = 0.9;
          g.fillStyle = "rgb(205,232,255)";
          g.strokeStyle = "rgb(250,253,255)";
          g.lineWidth = 1.4;
          g.beginPath();
          g.moveTo(26, 0);
          g.lineTo(-6, -8);
          g.lineTo(-52, 0);
          g.lineTo(-6, 8);
          g.closePath();
          g.fill();
          g.stroke();
          g.beginPath();
          g.moveTo(26, 0);
          g.lineTo(-52, 0);
          g.stroke();
          g.restore();
          break;
        }
        case "wind": {
          g.globalCompositeOperation = "source-over";
          g.globalAlpha = 0.9;
          g.strokeStyle = "rgb(235,240,248)";
          g.lineWidth = 2.6;
          g.lineCap = "round";
          const spin = time * 14;
          for (let i = 0; i < 4; i++) {
            const b = spin + (i * TAU) / 4;
            g.beginPath();
            g.arc(s.x, s.y, 9 + i * 6, b, b + 2.4);
            g.stroke();
          }
          g.globalAlpha = 0.5;
          g.beginPath();
          g.moveTo(s.x - ux * 18, s.y - uy * 18);
          g.lineTo(s.x - ux * 60, s.y - uy * 60);
          g.stroke();
          break;
        }
        case "void": {
          g.globalCompositeOperation = "lighter";
          g.globalAlpha = 0.9;
          g.drawImage(this.warm, s.x - 54, s.y - 54, 108, 108);
          g.globalCompositeOperation = "source-over";
          g.globalAlpha = 1;
          g.fillStyle = "rgb(0,0,0)";
          g.beginPath();
          g.arc(s.x, s.y, 19, 0, TAU);
          g.fill();
          g.strokeStyle = "rgb(255,222,176)";
          g.lineWidth = 2.2;
          g.stroke();
          break;
        }
        default:
          break;
      }
    }
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
  }

  /** Rings going out from a burst: fast at first, thinning and fading as they slow. */
  private drawRings(g: CanvasRenderingContext2D) {
    if (!this.rings.length) return;
    g.globalCompositeOperation = "lighter";
    for (const r of this.rings) {
      const u = r.t / r.life;
      const rad = r.r * (0.12 + 0.88 * (1 - (1 - u) ** 3));
      g.globalAlpha = 0.85 * (1 - u) ** 1.5;
      g.strokeStyle = rgb(r.hue);
      g.lineWidth = r.width * (1 - 0.6 * u);
      g.beginPath();
      g.arc(r.x, r.y, rad, 0, TAU);
      g.stroke();
      g.globalAlpha = 0.25 * (1 - u) ** 2;
      g.lineWidth = r.width * 4 * (1 - 0.6 * u);
      g.stroke();
    }
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
  }

  /** The charge filling round the cursor while the button is held; full, it beats. */
  private drawCharge(g: CanvasRenderingContext2D, time: number) {
    const c = this.pointer;
    const p = this.power;
    if (!p || !c.down || this.paused || c.x <= -1e4 || this.heldT < TAP) return;
    const k = this.charged();
    const r = this.awake ? 36 : 26;
    const hue = HUE[p];
    g.globalCompositeOperation = "source-over";
    g.lineCap = "round";
    g.globalAlpha = 0.22;
    g.strokeStyle = "rgb(255,255,255)";
    g.lineWidth = 2;
    g.beginPath();
    g.arc(c.x, c.y, r, 0, TAU);
    g.stroke();
    g.globalCompositeOperation = "lighter";
    g.globalAlpha = 0.95;
    g.strokeStyle = rgb(hue);
    g.lineWidth = 2.5;
    g.beginPath();
    g.arc(c.x, c.y, r, -Math.PI / 2, -Math.PI / 2 + k * TAU);
    g.stroke();
    if (k >= 1) {
      // Full: a second ring beating outside it (still for anyone who asked for less motion).
      const beat = this.calm ? 0.5 : 0.5 + 0.5 * Math.sin(time * 14);
      g.globalAlpha = 0.35 + 0.4 * beat;
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(c.x, c.y, r + 4 + 3 * beat, 0, TAU);
      g.stroke();
    }
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
  }

  /** A small black hole: a dark shadow, the far half of a tilted glowing disc, the black core with
   *  the far side of the disc bent up over it and a bright ring of bent light, then the near half of the
   *  disc across the front. The disc's light flows round, the inner part fastest. */
  private drawVoid(g: CanvasRenderingContext2D, time: number, least = 0.22) {
    const c = this.pointer;
    const v = Math.max(this.open, least);
    const core = 7 + 15 * v;
    const spin = time * (2.5 + 3 * v);
    const tilt = -0.3;
    const shadow = g.createRadialGradient(c.x, c.y, core, c.x, c.y, core * 3);
    shadow.addColorStop(0, "rgba(0,0,0,0.75)");
    shadow.addColorStop(1, "rgba(0,0,0,0)");
    g.globalAlpha = 1;
    g.fillStyle = shadow;
    g.beginPath();
    g.arc(c.x, c.y, core * 3, 0, TAU);
    g.fill();
    const disc = (near: boolean) => {
      g.save();
      g.translate(c.x, c.y);
      g.rotate(tilt);
      g.beginPath();
      g.rect(-core * 6, near ? 0 : -core * 6, core * 12, core * 6);
      g.clip();
      g.scale(1, 0.26);
      g.globalCompositeOperation = "lighter";
      g.globalAlpha = 0.9 * v;
      const r = core * 4.4;
      g.drawImage(this.warm, -r, -r, r * 2, r * 2);
      g.lineCap = "round";
      for (let i = 0; i < 3; i++) {
        g.globalAlpha = (0.55 - i * 0.14) * v;
        g.strokeStyle = i === 0 ? "rgb(255,238,212)" : "rgb(255,200,140)";
        g.lineWidth = 3 - i * 0.7;
        g.setLineDash([core * (1.2 + i * 0.6), core * (0.5 + i * 0.3)]);
        g.lineDashOffset = -spin * core * (3 - i * 0.7);
        g.beginPath();
        g.arc(0, 0, core * (1.55 + i * 0.5), 0, TAU);
        g.stroke();
      }
      g.restore();
    };
    disc(false);
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    g.fillStyle = "rgb(0,0,0)";
    g.beginPath();
    g.arc(c.x, c.y, core, 0, TAU);
    g.fill();
    g.globalCompositeOperation = "lighter";
    // The far side of the disc, its light bent up and over the top.
    g.globalAlpha = 0.55 * v;
    g.strokeStyle = "rgb(255,214,160)";
    g.lineWidth = 2;
    g.beginPath();
    g.ellipse(c.x, c.y, core * 1.45, core * 1.2, tilt, Math.PI * 1.08, Math.PI * 1.92);
    g.stroke();
    g.globalAlpha = 0.9;
    g.strokeStyle = "rgb(255,242,226)";
    g.lineWidth = 1.2;
    g.beginPath();
    g.arc(c.x, c.y, core * 1.12, 0, TAU);
    g.stroke();
    disc(true);
    g.globalCompositeOperation = "source-over";
  }

  /** Waking: rings closing in on the cursor, light spiralling in and the cursor shaking harder, then
   *  (after the flash frames) a shockwave going out. */
  private drawWaking(g: CanvasRenderingContext2D, time: number) {
    const c = this.pointer;
    if (c.x <= -1e4 || !this.power) return;
    const hue = HUE[this.power];
    g.lineCap = "round";
    if (this.rise >= 0) {
      const r = this.rise;
      const shake = r * r * 2.5;
      const x = c.x + rand(-shake, shake);
      const y = c.y + rand(-shake, shake);
      g.globalCompositeOperation = "lighter";
      // The light gathering.
      const glowR = 30 + 50 * r;
      const glow = g.createRadialGradient(x, y, 0, x, y, glowR);
      glow.addColorStop(0, rgb(hue, 0.55 * r));
      glow.addColorStop(1, rgb(hue, 0));
      g.globalAlpha = 1;
      g.fillStyle = glow;
      g.beginPath();
      g.arc(x, y, glowR, 0, TAU);
      g.fill();
      // Rings closing in, faster as it builds.
      for (let i = 0; i < 3; i++) {
        const p = (r * (1.5 + r * 2.5) + i / 3) % 1;
        g.globalAlpha = p * 0.8 * Math.min(1, r * 3);
        g.strokeStyle = rgb(hue);
        g.lineWidth = 1 + p * 2;
        g.beginPath();
        g.arc(x, y, 8 + 110 * (1 - p), 0, TAU);
        g.stroke();
      }
      // Light streaming in on a spiral.
      for (let j = 0; j < 28; j++) {
        const p = (r * 2.2 + j / 28) % 1;
        const d = 150 * (1 - p) ** 1.5;
        const a = j * 2.39996 + (1 - p) * 3 + time;
        const px = x + Math.cos(a) * d;
        const py = y + Math.sin(a) * d;
        const tail = 10 + 30 * (1 - p);
        g.globalAlpha = Math.sin(Math.PI * p) * Math.min(1, r * 2.5);
        g.strokeStyle = rgb(hue);
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(px + Math.cos(a + 0.4) * tail * 0.3, py + Math.sin(a + 0.4) * tail * 0.3);
        g.stroke();
      }
      // A white-hot core at the end.
      if (r > 0.6) {
        const k = (r - 0.6) / 0.4;
        g.globalAlpha = k;
        g.fillStyle = "rgb(255,255,255)";
        g.beginPath();
        g.arc(x, y, 2 + 6 * k * k, 0, TAU);
        g.fill();
      }
      g.globalCompositeOperation = "source-over";
    }
    // The shockwave as it wakes.
    if (this.woke < 0.8 && !this.calm) {
      const u = this.woke / 0.8;
      const ease = 1 - (1 - u) ** 3;
      g.globalCompositeOperation = "lighter";
      for (let i = 0; i < 2; i++) {
        const rr = 20 + (i ? 380 : 560) * ease;
        g.globalAlpha = (1 - u) ** 1.5 * (i ? 0.5 : 0.9);
        g.strokeStyle = i ? rgb(hue) : "rgb(255,255,255)";
        g.lineWidth = (i ? 14 : 6) * (1 - u) + 1;
        g.beginPath();
        g.arc(c.x, c.y, rr, 0, TAU);
        g.stroke();
      }
      g.globalCompositeOperation = "source-over";
    }
  }

  /** The awakened cursor: an aura and a turning ring of marks in the power's light, round a
   *  cursor of its own for each power. */
  private drawAwake(g: CanvasRenderingContext2D, time: number) {
    const c = this.pointer;
    const power = this.power;
    if (!power) return;
    const hue = HUE[power];
    const { x, y } = c;
    const held = c.down;
    const beat = 0.5 + 0.5 * Math.sin(time * 4);
    // Drawn half as big again as the calm cursors, round the cursor.
    g.save();
    g.translate(x, y);
    g.scale(1.5, 1.5);
    g.translate(-x, -y);
    // Aura.
    g.globalCompositeOperation = "lighter";
    const auraR = 40 + 8 * beat + (held ? 14 : 0);
    const aura = g.createRadialGradient(x, y, 0, x, y, auraR);
    aura.addColorStop(0, rgb(hue, 0.32));
    aura.addColorStop(0.5, rgb(hue, 0.1));
    aura.addColorStop(1, rgb(hue, 0));
    g.globalAlpha = 1;
    g.fillStyle = aura;
    g.beginPath();
    g.arc(x, y, auraR, 0, TAU);
    g.fill();
    // The ring of marks, turning, and a second one the other way.
    if (power !== "void" && !this.gpu) {
      g.strokeStyle = rgb(hue);
      g.lineWidth = 1.2;
      g.globalAlpha = 0.55;
      g.setLineDash([2, 5]);
      g.lineDashOffset = -time * 20;
      g.beginPath();
      g.arc(x, y, 27, 0, TAU);
      g.stroke();
      g.setLineDash([10, 6, 2, 6]);
      g.lineDashOffset = time * 14;
      g.globalAlpha = 0.35;
      g.beginPath();
      g.arc(x, y, 32, 0, TAU);
      g.stroke();
      g.setLineDash([]);
      for (let i = 0; i < 3; i++) {
        const a = time * 1.6 + (i * TAU) / 3;
        g.globalAlpha = 0.9;
        g.drawImage(this.mote, x + Math.cos(a) * 32 - 4, y + Math.sin(a) * 32 - 4, 8, 8);
      }
    }
    switch (power) {
      case "fire": {
        // A crown of flame going round a white-hot core.
        for (let i = 0; i < 9; i++) {
          const a = time * 2.2 + (i * TAU) / 9;
          const flick = 0.75 + 0.25 * Math.sin(time * 17 + i * 2.1);
          const d = 13 + 2 * Math.sin(time * 9 + i);
          const r = 9 * flick;
          const sprite = this.flames[Math.floor(SHADES * (0.55 + 0.3 * flick))]!;
          g.globalAlpha = 0.85;
          g.drawImage(sprite, x + Math.cos(a) * d - r, y + Math.sin(a) * d - r - 3, r * 2, r * 2);
        }
        const core = this.flames[SHADES - 1]!;
        g.globalAlpha = 1;
        g.drawImage(core, x - 12, y - 14, 24, 24);
        g.fillStyle = "rgb(255,250,235)";
        g.beginPath();
        g.arc(x, y - 2, 3.2 + beat, 0, TAU);
        g.fill();
        break;
      }
      case "water": {
        // A glossy orb with drops going round it on two tilted orbits.
        for (let o = 0; o < 2; o++) {
          const tilt = o ? 0.9 : -0.9;
          g.globalAlpha = 0.25;
          g.strokeStyle = rgb(hue);
          g.lineWidth = 1;
          g.beginPath();
          g.ellipse(x, y, 22, 8, tilt, 0, TAU);
          g.stroke();
          for (let i = 0; i < 4; i++) {
            const a = time * (o ? 2.6 : -2.2) + (i * TAU) / 4;
            const ex = Math.cos(a) * 22;
            const ey = Math.sin(a) * 8;
            const px = x + ex * Math.cos(tilt) - ey * Math.sin(tilt);
            const py = y + ex * Math.sin(tilt) + ey * Math.cos(tilt);
            g.globalAlpha = 0.6 + 0.4 * Math.sin(a);
            g.fillStyle = "rgb(225,242,255)";
            g.beginPath();
            g.arc(px, py, 1.8, 0, TAU);
            g.fill();
          }
        }
        g.globalCompositeOperation = "source-over";
        const orb = g.createRadialGradient(x - 3, y - 4, 1, x, y, 11);
        orb.addColorStop(0, "rgba(235,246,255,0.95)");
        orb.addColorStop(0.35, "rgba(120,185,250,0.75)");
        orb.addColorStop(1, "rgba(20,70,140,0.55)");
        g.globalAlpha = 1;
        g.fillStyle = orb;
        g.beginPath();
        g.arc(x, y, 10 + beat, 0, TAU);
        g.fill();
        g.strokeStyle = "rgba(210,235,255,0.9)";
        g.lineWidth = 1.2;
        g.stroke();
        g.fillStyle = "rgb(255,255,255)";
        g.beginPath();
        g.ellipse(x - 3.5, y - 4.5, 2.6, 1.6, -0.6, 0, TAU);
        g.fill();
        break;
      }
      case "ice": {
        // A big crystal turning slowly, its light round it, and shards going the other way.
        const a0 = time * 0.6;
        const arm = (glowing: boolean) => {
          g.globalAlpha = glowing ? 0.35 : 1;
          g.strokeStyle = glowing ? rgb(hue) : "rgb(240,250,255)";
          g.lineWidth = glowing ? 4 : 1.4;
          g.beginPath();
          for (let i = 0; i < 6; i++) {
            const a = a0 + (i * Math.PI) / 3;
            const ca = Math.cos(a);
            const sa = Math.sin(a);
            g.moveTo(x, y);
            g.lineTo(x + ca * 17, y + sa * 17);
            for (const [at, len] of [
              [6, 4],
              [10.5, 5],
              [14, 3],
            ] as const) {
              const mx = x + ca * at;
              const my = y + sa * at;
              g.moveTo(mx, my);
              g.lineTo(mx + Math.cos(a + 0.75) * len, my + Math.sin(a + 0.75) * len);
              g.moveTo(mx, my);
              g.lineTo(mx + Math.cos(a - 0.75) * len, my + Math.sin(a - 0.75) * len);
            }
          }
          g.stroke();
        };
        arm(true);
        g.globalCompositeOperation = "source-over";
        arm(false);
        g.globalCompositeOperation = "lighter";
        for (let i = 0; i < 6; i++) {
          const a = -time * 1.3 + (i * TAU) / 6;
          const px = x + Math.cos(a) * 24;
          const py = y + Math.sin(a) * 24;
          const s = 3 + (i % 2);
          g.globalAlpha = 0.85;
          g.fillStyle = "rgb(225,244,255)";
          g.beginPath();
          g.moveTo(px + Math.cos(a) * s, py + Math.sin(a) * s);
          g.lineTo(px + Math.cos(a + 1.57) * s * 0.4, py + Math.sin(a + 1.57) * s * 0.4);
          g.lineTo(px - Math.cos(a) * s, py - Math.sin(a) * s);
          g.lineTo(px - Math.cos(a + 1.57) * s * 0.4, py - Math.sin(a + 1.57) * s * 0.4);
          g.fill();
        }
        break;
      }
      case "wind": {
        // A small tornado: three arms of a spiral wound round the cursor, turning fast.
        const spin = -time * (held ? 12 : 6);
        g.strokeStyle = "rgb(240,246,252)";
        for (let arm = 0; arm < 3; arm++) {
          for (let k = 0; k < 14; k++) {
            const t0 = k / 14;
            const t1 = (k + 1) / 14;
            const p = (t: number) => {
              const a = spin + (arm * TAU) / 3 + t * 5.5;
              const r = 3 + 24 * t;
              return [x + Math.cos(a) * r, y + Math.sin(a) * r * 0.85] as const;
            };
            const [ax, ay] = p(t0);
            const [bx, by] = p(t1);
            g.globalAlpha = 0.9 * (1 - t0) ** 0.7;
            g.lineWidth = 2.4 * (1 - t0) + 0.6;
            g.beginPath();
            g.moveTo(ax, ay);
            g.lineTo(bx, by);
            g.stroke();
          }
        }
        g.globalAlpha = 1;
        g.fillStyle = "rgb(250,252,255)";
        g.beginPath();
        g.arc(x, y, 2.4, 0, TAU);
        g.fill();
        break;
      }
      case "lightning": {
        // A ball of plasma with arcs crawling out from it to the ring, new every frame.
        g.strokeStyle = rgb(hue);
        g.globalAlpha = 0.45;
        g.lineWidth = 1;
        g.beginPath();
        g.arc(x, y, 24, 0, TAU);
        g.stroke();
        for (let i = 0; i < 5; i++) {
          const a = time * 0.8 + (i * TAU) / 5 + Math.sin(time * 3 + i * 7) * 0.6;
          const ex = x + Math.cos(a) * 24;
          const ey = y + Math.sin(a) * 24;
          const pts: number[] = [x, y];
          for (let k = 1; k < 6; k++) {
            const t = k / 6;
            const off = rand(-4, 4) * Math.sin(Math.PI * t);
            pts.push(x + (ex - x) * t - Math.sin(a) * off, y + (ey - y) * t + Math.cos(a) * off);
          }
          pts.push(ex, ey);
          for (const [w, alpha, col] of [
            [4, 0.3, rgb(hue)],
            [1.2, 0.95, "rgb(245,248,255)"],
          ] as const) {
            g.globalAlpha = alpha;
            g.strokeStyle = col;
            g.lineWidth = w;
            g.beginPath();
            g.moveTo(pts[0]!, pts[1]!);
            for (let k = 2; k < pts.length; k += 2) g.lineTo(pts[k]!, pts[k + 1]!);
            g.stroke();
          }
          g.globalAlpha = 0.9;
          g.drawImage(this.zap, ex - 5, ey - 5, 10, 10);
        }
        const orb = g.createRadialGradient(x, y, 0, x, y, 12);
        orb.addColorStop(0, "rgba(255,255,255,1)");
        orb.addColorStop(0.35, "rgba(200,215,255,0.9)");
        orb.addColorStop(1, "rgba(120,140,255,0)");
        g.globalAlpha = 1;
        g.fillStyle = orb;
        g.beginPath();
        g.arc(x, y, 12 + beat * 2, 0, TAU);
        g.fill();
        break;
      }
      case "void": {
        if (this.gpu) break;
        // The hole, bigger, with jets of light thrown out of its poles.
        const v = Math.max(this.open, 0.45);
        const core = 7 + 15 * v;
        const tilt = -0.3;
        for (const side of [-1, 1]) {
          const a = tilt + (side * Math.PI) / 2;
          const len = core * (5 + 1.5 * Math.sin(time * 11 + side));
          const ex = x + Math.cos(a) * len;
          const ey = y + Math.sin(a) * len;
          const jet = g.createLinearGradient(x, y, ex, ey);
          jet.addColorStop(0, "rgba(255,244,228,0.9)");
          jet.addColorStop(0.4, rgb(hue, 0.5));
          jet.addColorStop(1, rgb(hue, 0));
          g.strokeStyle = jet;
          for (const w of [core * 0.55, core * 0.2]) {
            g.globalAlpha = w > core * 0.3 ? 0.35 : 0.9;
            g.lineWidth = w;
            g.beginPath();
            g.moveTo(x, y);
            g.lineTo(ex, ey);
            g.stroke();
          }
        }
        g.globalCompositeOperation = "source-over";
        this.drawVoid(g, time, 0.45);
        break;
      }
      case "rewind": {
        // A clock face with its hands running backwards, and a ghost of the hands a moment behind.
        g.strokeStyle = rgb(hue);
        g.globalAlpha = 0.8;
        g.lineWidth = 1.4;
        g.beginPath();
        g.arc(x, y, 17, 0, TAU);
        g.stroke();
        for (let i = 0; i < 12; i++) {
          const a = (i * TAU) / 12;
          const inner = i % 3 === 0 ? 12.5 : 14.5;
          g.globalAlpha = i % 3 === 0 ? 0.95 : 0.5;
          g.beginPath();
          g.moveTo(x + Math.cos(a) * inner, y + Math.sin(a) * inner);
          g.lineTo(x + Math.cos(a) * 16.5, y + Math.sin(a) * 16.5);
          g.stroke();
        }
        const speed = held ? 3 : 1;
        const hands = (lag: number, alpha: number) => {
          const minute = -(time - lag) * 6 * speed;
          const hour = -(time - lag) * 0.5 * speed;
          g.globalAlpha = alpha;
          g.strokeStyle = "rgb(255,246,230)";
          g.lineWidth = 1.8;
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x + Math.cos(minute) * 13, y + Math.sin(minute) * 13);
          g.moveTo(x, y);
          g.lineTo(x + Math.cos(hour) * 8, y + Math.sin(hour) * 8);
          g.stroke();
        };
        for (let k = 3; k > 0; k--) hands(k * 0.05, 0.15);
        hands(0, 1);
        g.fillStyle = "rgb(255,246,230)";
        g.beginPath();
        g.arc(x, y, 2, 0, TAU);
        g.fill();
        break;
      }
    }
    g.restore();
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
  }

  // ---- Awakening acts: what each power does to the whole window as it wakes. ----

  /** Takes over an element's place and look for an act, saving what it had to give back exactly. */
  private take(el: HTMLElement) {
    if (!this.styled.has(el)) {
      const saved: Record<string, string> = {};
      for (const k of TAKEN) saved[k] = el.style.getPropertyValue(k);
      this.styled.set(el, saved);
    }
    el.style.setProperty("transition", "none");
  }

  /** Gives an element its own look back; `appear` brings a swallowed one back spinning out of nothing. */
  private giveBack(el: HTMLElement, appear: boolean) {
    const saved = this.styled.get(el);
    if (!saved) return;
    for (const k of TAKEN) {
      const v = saved[k];
      if (v) el.style.setProperty(k, v);
      else el.style.removeProperty(k);
    }
    this.styled.delete(el);
    this.gone.delete(el);
    this.lost.delete(el);
    el.removeAttribute(GONE);
    if (appear && !this.calm)
      el.animate(
        [
          { opacity: 0, scale: "0.2", rotate: "-240deg" },
          { opacity: 1, scale: "1", rotate: "0deg" },
        ],
        { duration: 700, easing: "cubic-bezier(0.2, 0, 0, 1)" },
      );
  }

  /** Gives everything back; with `appear`, what the void swallowed spins back in (what the wind only
   *  shook just settles). */
  private giveAllBack(appear: boolean) {
    for (const el of [...this.styled.keys()]) this.giveBack(el, appear && this.gone.has(el));
  }

  /** Local impact and existing camera shake, both suppressed in calm mode. */
  private slam(x: number, y: number, shake: number) {
    if (this.calm) return;
    this.hitT = 0;
    this.hitAt = { x, y };
    if (!this.lightOnce(32000, 0.4)) this.hitT = 1e3;
    const s = shake;
    document.documentElement.animate(
      {
        translate: [
          "0 0",
          `${s}px ${-s * 0.6}px`,
          `${-s * 0.8}px ${s * 0.5}px`,
          `${s * 0.5}px ${s * 0.3}px`,
          `${-s * 0.25}px ${-s * 0.2}px`,
          "0 0",
        ],
      },
      { duration: 420, easing: "ease-out" },
    );
  }

  /** Starts the act for the power that just woke. */
  private begin(power: PowerKind, x: number, y: number) {
    if (this.ult) this.endUlt(this.ult, true);
    this.ult = power;
    this.ultT = 0;
    this.ultAt = { x, y };
    this.reached.clear();
    this.nextBolt = 0.15;
    this.banged = false;
    this.slam(x, y, power === "void" ? 5 : 12);
    if (power === "fire") {
      // A nova: flame thrown out all round, sparks with it.
      for (let i = this.gpu ? 60 : 520; i > 0; i--) {
        const a = rand(0, TAU);
        const v = rand(250, 720);
        this.emit({
          kind: Kind.Flame,
          x: x + Math.cos(a) * 10,
          y: y + Math.sin(a) * 10,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v,
          life: rand(0.45, 0.9),
          size: rand(16, 32),
        });
      }
      for (let i = 0; i < 160; i++) {
        const a = rand(0, TAU);
        const v = rand(300, 900);
        this.emit({
          kind: Kind.Spark,
          x,
          y,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v - 100,
          life: rand(0.6, 1.3),
          size: rand(2, 4),
        });
      }
    } else if (power === "ice") {
      for (let i = 0; i < 360; i++) {
        const a = rand(0, TAU);
        const v = rand(200, 800);
        this.emit({
          kind: Kind.Frost,
          x,
          y,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v,
          life: rand(0.8, 1.6),
          size: rand(1.2, 3.2),
          turn: rand(-8, 8),
        });
      }
    } else if (power === "wind" && !this.calm) {
      // Everything shakes in the hurricane, harder near it: the browser runs it (added on top of
      // whatever the element already has), so no styles are written each frame.
      const T = ULT_TIME.wind;
      for (const { el, box } of this.boxes) {
        const d = Math.hypot(box.left + box.width / 2 - x, box.top + box.height / 2 - y);
        const reach = 3 + 9 * Math.max(0, 1 - d / 600);
        const ph = box.left * 0.13 + box.top * 0.07;
        const frames: Keyframe[] = [];
        for (let i = 0; i <= 72; i++) {
          const t = (i / 72) * T;
          const k = Math.min(1, t / 0.3) * Math.max(0, 1 - Math.max(0, t - 1.6) / 0.8);
          const amp = k * reach;
          const sx = Math.sin(t * 31 + ph) * amp;
          const sy = Math.cos(t * 27 + ph * 1.7) * amp * 0.6;
          frames.push({
            translate: `${sx.toFixed(1)}px ${sy.toFixed(1)}px`,
            rotate: `${(Math.sin(t * 23 + ph) * amp * 0.35).toFixed(2)}deg`,
          });
        }
        this.shakes.push(el.animate(frames, { duration: T * 1000, composite: "add" }));
      }
    } else if (power === "void") {
      // Everything on the window, nearest first, falls in.
      const far = Math.hypot(this.w, this.h) || 1;
      this.swallow = this.boxes.map(({ el, box }) => {
        const cx = box.left + box.width / 2;
        const cy = box.top + box.height / 2;
        return {
          el,
          x: cx,
          y: cy,
          at: 0.1 + 1.05 * (Math.hypot(cx - x, cy - y) / far),
          spin: rand(-1, 1) * 720,
          fall: null,
        };
      });
    }
  }

  private ultStep(dt: number) {
    const p = this.ult;
    if (!p) return;
    this.ultT += dt;
    const t = this.ultT;
    const c = this.pointer;
    const { x, y } = this.ultAt;
    const count = (rate: number) => Math.floor(rate * dt + Math.random());
    const far = Math.hypot(Math.max(x, this.w - x), Math.max(y, this.h - y));
    switch (p) {
      case "fire": {
        // The ring of fire goes out; everything it reaches catches.
        const r = FIRE_REACH * (1 - (1 - Math.min(1, t / 0.55)) ** 3);
        for (const { el, box } of this.boxes) {
          if (this.reached.has(el)) continue;
          const nx = clamp(x, box.left, box.right);
          const ny = clamp(y, box.top, box.bottom);
          if (Math.hypot(nx - x, ny - y) > r) continue;
          this.reached.add(el);
          const s = this.burnOf(el, box).s;
          s.heat(nx - box.left, ny - box.top, 18, 4);
          s.heat(box.width / 2, box.height / 2, 18, 3);
          s.heat(rand(0, box.width), rand(0, box.height), 14, 3);
        }
        if (t < 0.6) {
          for (let i = count(1100); i > 0; i--) {
            const a = rand(0, TAU);
            this.emit({
              kind: Kind.Flame,
              x: x + Math.cos(a) * r,
              y: y + Math.sin(a) * r,
              vx: Math.cos(a) * 140,
              vy: Math.sin(a) * 140 - 60,
              life: rand(0.35, 0.7),
              size: rand(14, 26),
            });
          }
          touchScene(this.touch("fire", x, y, r + 40, 2, 0, -150), dt);
        }
        break;
      }
      case "water": {
        // A flood from above: a wall of water falls down the window and soaks everything.
        const front = -80 + (this.h + 160) * Math.min(1, t / 1.0) ** 1.6;
        this.floodY = front;
        if (t < 1.1) {
          for (let i = count(900); i > 0; i--) {
            this.emit({
              kind: Kind.Drop,
              x: rand(0, this.w),
              y: front - rand(0, 160),
              vx: rand(-30, 30),
              vy: rand(800, 1200),
              life: 0.6,
              size: rand(1.6, 3.2),
              turn: Math.random() < 0.15 ? RUNS : 0,
            });
          }
          for (const { el, box } of this.boxes) {
            if (this.reached.has(el) || box.top > front) continue;
            this.reached.add(el);
            const b = this.burnOf(el, box);
            const steam = b.s.soak(
              box.width / 2,
              box.height / 2,
              Math.hypot(box.width, box.height) * 0.6,
              0.9,
            );
            if (steam > 0.02) this.puffs(Kind.Steam, box.left + box.width / 2, box.top, steam);
          }
          for (let k = 0; k < 4; k++)
            touchScene(
              this.touch("water", ((k + 0.5) * this.w) / 4, front, this.w / 4 + 80, 2, 0, 900),
              dt,
            );
        } else {
          // Then it drips off everything for a while.
          const wet = [...this.reached];
          for (let i = count(60 * (1 - (t - 1.1) / 1.1)); i > 0 && wet.length; i--) {
            const el = wet[Math.floor(Math.random() * wet.length)]!;
            const burn = this.burns.get(el);
            if (!burn) continue;
            const { box, radius } = burn;
            this.emit({
              kind: Kind.Drop,
              x: clamp(
                box.left + rand(0.1, 0.9) * box.width,
                box.left + radius,
                box.right - radius,
              ),
              turn: RUNS,
              y: box.bottom + 1,
              vx: 0,
              vy: rand(20, 60),
              life: 1,
              size: rand(1.4, 2.2),
            });
          }
        }
        break;
      }
      case "ice": {
        // Absolute zero: a ring of frost goes out to the edges and freezes everything it passes.
        const r = far * (1 - (1 - Math.min(1, t / 1.3)) ** 2);
        this.ringR = r;
        for (const { el, box } of this.boxes) {
          if (this.reached.has(el)) continue;
          const nx = clamp(x, box.left, box.right);
          const ny = clamp(y, box.top, box.bottom);
          if (Math.hypot(nx - x, ny - y) > r) continue;
          this.reached.add(el);
          const s = this.burnOf(el, box).s;
          s.freeze(nx - box.left, ny - box.top, 36, 1.4);
          s.freeze(box.width / 2, box.height / 2, 36, 1.2);
          s.dust(box.width / 2, 0, box.width * 0.7, 0.4);
        }
        if (t < 1.3) {
          for (let i = count(700); i > 0; i--) {
            const a = rand(0, TAU);
            this.emit({
              kind: Kind.Frost,
              x: x + Math.cos(a) * r,
              y: y + Math.sin(a) * r,
              vx: Math.cos(a) * 80,
              vy: Math.sin(a) * 80,
              life: rand(0.5, 1),
              size: rand(1, 2.6),
              turn: rand(-6, 6),
            });
          }
          touchScene(this.touch("ice", x, y, r, 2, 0, 0), dt);
        }
        break;
      }
      case "wind": {
        // A hurricane round the cursor: every fire out, everything shaking in it.
        const k = Math.min(1, t / 0.3) * Math.max(0, 1 - Math.max(0, t - 1.6) / 0.8);
        const hx = c.x > -1e4 ? c.x : x;
        const hy = c.x > -1e4 ? c.y : y;
        for (let i = count(520 * k); i > 0; i--) {
          const a = rand(0, TAU);
          const rr = rand(30, 480);
          const v = rand(600, 1000) * (1 - rr / 700);
          this.emit({
            kind: Kind.Air,
            x: hx + Math.cos(a) * rr,
            y: hy + Math.sin(a) * rr,
            vx: -Math.sin(a) * v - Math.cos(a) * 120,
            vy: Math.cos(a) * v - Math.sin(a) * 120,
            life: rand(0.4, 0.8),
            size: 1,
            turn: 2.2,
            trail: true,
          });
        }
        for (let i = count(160 * k); i > 0; i--) {
          const a = rand(0, TAU);
          const rr = rand(60, 420);
          this.emit({
            kind: Kind.Dust,
            x: hx + Math.cos(a) * rr,
            y: hy + Math.sin(a) * rr,
            vx: -Math.sin(a) * 700,
            vy: Math.cos(a) * 700,
            life: rand(0.5, 1),
            size: rand(0.7, 1.6),
          });
        }
        for (const b of this.burns.values())
          b.s.blow(
            b.box.width / 2,
            b.box.height / 2,
            Math.hypot(b.box.width, b.box.height),
            dt * 4 * k,
            ...this.windAt(b.box.left + b.box.width / 2, b.box.top + b.box.height / 2),
          );
        for (let j = 0; j < 4; j++) {
          const a = t * 5 + (j * TAU) / 4;
          touchScene(
            this.touch(
              "wind",
              hx + Math.cos(a) * 250,
              hy + Math.sin(a) * 250,
              340,
              2 * k,
              -Math.sin(a) * 900,
              Math.cos(a) * 900,
            ),
            dt,
          );
        }
        break;
      }
      case "lightning": {
        // The storm breaks: the sky goes dark and bolts come down all over the window.
        if (t > 0.15 && t < 2.4) {
          this.nextBolt -= dt;
          while (this.nextBolt <= 0) {
            this.nextBolt += rand(0.05, 0.12);
            const pick =
              this.boxes.length && Math.random() < 0.7
                ? this.boxes[Math.floor(Math.random() * this.boxes.length)]!
                : null;
            const tx = pick ? pick.box.left + rand(0.2, 0.8) * pick.box.width : rand(0, this.w);
            const ty = pick
              ? pick.box.top + rand(0.2, 0.8) * pick.box.height
              : rand(this.h * 0.4, this.h);
            const bolt = strike(tx + rand(-180, 180), -20, tx, ty, 2.8, 1.8, 0.65);
            this.addBolt(bolt);
            this.landing.push({
              bolt,
              t: bolt.lead,
              x: tx,
              y: ty,
              hit: pick,
              first: true,
              force: 1,
              might: this.might,
            });
          }
        }
        break;
      }
      case "void": {
        // It feeds on everything, collapses, then goes off, and what it ate is gone.
        const hx = c.x > -1e4 ? c.x : x;
        const hy = c.x > -1e4 ? c.y : y;
        this.ultAt = { x: hx, y: hy };
        if (t < FEED) this.open = Math.min(2.6, this.open + dt * 2.5);
        else if (!this.banged) this.open = Math.max(0.05, this.open - dt * 16);
        for (const s of this.swallow) {
          if (this.gone.has(s.el) || !s.el.isConnected) continue;
          const q = (t - s.at) / FALL;
          if (q <= 0) continue;
          if (!s.fall) {
            // Its fall, toward where the hole is as it starts to go. The browser runs it: writing
            // every element's styles each frame stalled the window on a slow machine.
            this.take(s.el);
            s.fall = s.el.animate(
              this.calm
                ? [{ opacity: 1 }, { opacity: 0 }]
                : [
                    { translate: "0px 0px", scale: "1", rotate: "0deg", opacity: 1 },
                    {
                      translate: `${(hx - s.x).toFixed(1)}px ${(hy - s.y).toFixed(1)}px`,
                      scale: "0.04",
                      rotate: `${s.spin.toFixed(1)}deg`,
                      opacity: 0.6,
                    },
                  ],
              { duration: FALL * 1000, easing: "cubic-bezier(0.55, 0, 1, 0.45)", fill: "forwards" },
            );
            this.shakes.push(s.fall);
          }
          if (q >= 1) this.swallowed(s.el, s.x, s.y);
        }
        if (t < FEED) {
          for (let i = count(300); i > 0; i--) {
            const a = rand(0, TAU);
            const r = rand(80, 460);
            const v = rand(260, 420);
            this.emit({
              kind: Kind.Swirl,
              x: hx + Math.cos(a) * r,
              y: hy + Math.sin(a) * r,
              vx: -Math.sin(a) * v - Math.cos(a) * 80,
              vy: Math.cos(a) * v - Math.sin(a) * 80,
              life: rand(0.9, 1.8),
              size: rand(0.8, 2.2),
            });
          }
          touchScene(this.touch("void", hx, hy, 640, 2.5, 0, 0), dt);
        }
        if (t >= BANG && !this.banged) {
          this.banged = true;
          // Anything still on its way in goes with it.
          for (const s of this.swallow) {
            if (this.gone.has(s.el) || !s.el.isConnected) continue;
            this.take(s.el);
            this.swallowed(s.el, s.x, s.y);
          }
          this.open = 0.22;
          this.slam(hx, hy, 18);
          if (!this.paused) powerSound.impact("void", hx, true);
          this.emit({ kind: Kind.Burst, x: hx, y: hy, vx: 0, vy: 0, life: 0.9, size: 420 });
          for (let i = 0; i < 700; i++) {
            const a = rand(0, TAU);
            const v = rand(300, 1300);
            this.emit({
              kind: i % 3 === 0 ? Kind.Mote : i % 3 === 1 ? Kind.Spark : Kind.Ash,
              x: hx,
              y: hy,
              vx: Math.cos(a) * v,
              vy: Math.sin(a) * v,
              life: rand(0.6, 1.6),
              size: rand(1.5, 3.5),
            });
          }
          touchScene(this.touch("wind", hx, hy, 1200, 3, 0, 0), 1 / 20);
        }
        break;
      }
      case "rewind": {
        // Time runs back, faster and faster, until the whole window is as it was.
        const speed = 1 + t * t * 2;
        for (const b of this.burns.values())
          b.s.rewind(
            b.box.width / 2,
            b.box.height / 2,
            Math.hypot(b.box.width, b.box.height),
            dt * speed * 1.2,
          );
        // What the void took comes back, nearest first.
        for (const s of this.swallow) {
          if (!this.gone.has(s.el)) continue;
          if (t > 0.7 + (1.2 * Math.hypot(s.x - x, s.y - y)) / (far || 1))
            this.giveBack(s.el, true);
        }
        for (const el of [...this.styled.keys()]) if (!this.gone.has(el)) this.giveBack(el, false);
        for (let i = count(420 * Math.min(1, t * 2)); i > 0; i--) {
          const a = rand(0, TAU);
          const r = rand(40, far);
          const v = rand(400, 900);
          this.emit({
            kind: Kind.Mote,
            x: x + Math.cos(a) * r,
            y: y + Math.sin(a) * r,
            vx: Math.sin(a) * v,
            vy: -Math.cos(a) * v,
            life: rand(0.3, 0.6),
            size: rand(1.2, 2.6),
          });
        }
        break;
      }
    }
    if (t >= ULT_TIME[p]) this.endUlt(p);
  }

  /** Swallowed by the void: hidden, out of reach of the powers, until rewound or the powers go off. */
  private swallowed(el: HTMLElement, x: number, y: number) {
    this.lost.set(el, { x, y });
    el.style.visibility = "hidden";
    el.setAttribute(GONE, "");
    this.gone.add(el);
    const b = this.burns.get(el);
    if (b) {
      el.style.filter = b.filter;
      this.burns.delete(el);
    }
  }

  /** Ends an act; `cut` when it is cut short (another act, or another power): what it was doing to
   *  the window stops, and anything half pulled in by the void goes back. */
  private endUlt(p: PowerKind, cut = false) {
    this.ult = null;
    for (const a of this.shakes) a.cancel();
    this.shakes = [];
    if (p === "wind" || (cut && p === "void")) {
      for (const el of [...this.styled.keys()]) if (!this.gone.has(el)) this.giveBack(el, false);
    } else if (p === "rewind" && !cut) {
      // All of it: marks, water, ice, and anything still flying.
      for (const b of this.burns.values()) b.el.style.filter = b.filter;
      this.burns.clear();
      this.giveAllBack(true);
      this.bits = this.bits.filter((b) => b.kind === Kind.Mote);
      this.beads.clear();
      this.hangs.clear();
      this.swallow = [];
    }
  }

  /** Under the bolts: what each act lays over the window. */
  private drawUlt(g: CanvasRenderingContext2D, time: number) {
    const p = this.ult;
    if (!p) return;
    const t = this.ultT;
    const { x, y } = this.ultAt;
    const W = this.w;
    const H = this.h;
    const far = Math.hypot(Math.max(x, W - x), Math.max(y, H - y));
    g.lineCap = "round";
    switch (p) {
      case "fire": {
        if (t > 1) break;
        const r = FIRE_REACH * (1 - (1 - Math.min(1, t / 0.55)) ** 3);
        const fade = 1 - t;
        g.globalCompositeOperation = "lighter";
        const heat = g.createRadialGradient(x, y, 0, x, y, r + 60);
        heat.addColorStop(0, `rgba(255,190,110,${0.35 * fade})`);
        heat.addColorStop(0.8, `rgba(255,120,40,${0.18 * fade})`);
        heat.addColorStop(1, "rgba(255,90,20,0)");
        g.globalAlpha = 1;
        g.fillStyle = heat;
        g.fillRect(0, 0, W, H);
        const sprite = this.flames[Math.floor(SHADES * 0.7)]!;
        for (let i = 0; i < 90; i++) {
          const a = (i / 90) * TAU + Math.sin(time * 7 + i) * 0.02;
          const s = 26 + 10 * Math.sin(time * 19 + i * 2.3);
          g.globalAlpha = 0.8 * fade;
          g.drawImage(sprite, x + Math.cos(a) * r - s, y + Math.sin(a) * r - s, s * 2, s * 2);
        }
        g.globalCompositeOperation = "source-over";
        break;
      }
      case "water": {
        const front = this.floodY;
        const fade = t < 1 ? 1 : Math.max(0, 1 - (t - 1) / 1.2);
        // The falling sheet, deepest at its leading edge.
        const top = Math.max(-200, front - 320);
        const sheet = g.createLinearGradient(0, top, 0, front);
        sheet.addColorStop(0, "rgba(110,170,240,0)");
        sheet.addColorStop(1, `rgba(120,185,250,${0.32 * fade})`);
        g.globalAlpha = 1;
        g.fillStyle = sheet;
        g.fillRect(0, top, W, front - top);
        // Water left over everything once it has passed.
        g.fillStyle = `rgba(90,150,220,${0.1 * fade})`;
        g.fillRect(0, 0, W, Math.max(0, top));
        if (t < 1.05) {
          // The churning front, foam on it.
          g.beginPath();
          for (let px = 0; px <= W; px += 12) {
            const wy =
              front + Math.sin(px * 0.03 + time * 9) * 8 + Math.sin(px * 0.011 - time * 5) * 12;
            if (px === 0) g.moveTo(px, wy);
            else g.lineTo(px, wy);
          }
          g.strokeStyle = "rgba(150,205,255,0.4)";
          g.lineWidth = 12;
          g.stroke();
          g.strokeStyle = "rgba(235,246,255,0.85)";
          g.lineWidth = 3;
          g.stroke();
        }
        break;
      }
      case "ice": {
        const r = this.ringR;
        const fade = Math.max(0, 1 - Math.max(0, t - 1.1) / 0.5);
        // Frost over the whole window inside the ring, and a crystalline edge on it.
        const cold = g.createRadialGradient(x, y, 0, x, y, Math.max(1, r));
        cold.addColorStop(0, `rgba(210,235,255,${0.04 * fade})`);
        cold.addColorStop(0.9, `rgba(200,230,255,${0.14 * fade})`);
        cold.addColorStop(1, `rgba(230,245,255,${0.3 * fade})`);
        g.globalAlpha = 1;
        g.fillStyle = cold;
        g.beginPath();
        g.arc(x, y, Math.max(1, r), 0, TAU);
        g.fill();
        g.globalCompositeOperation = "lighter";
        g.strokeStyle = "rgb(225,244,255)";
        for (let i = 0; i < 140; i++) {
          const a = (i / 140) * TAU;
          const h = Math.sin(i * 12.9898) * 43758.5453;
          const len = 10 + 26 * (h - Math.floor(h));
          g.globalAlpha = 0.7 * fade;
          g.lineWidth = 1.4;
          g.beginPath();
          g.moveTo(x + Math.cos(a) * (r - len * 0.3), y + Math.sin(a) * (r - len * 0.3));
          g.lineTo(x + Math.cos(a) * (r + len), y + Math.sin(a) * (r + len));
          g.stroke();
        }
        g.globalAlpha = 0.6 * fade;
        g.lineWidth = 3;
        g.beginPath();
        g.arc(x, y, Math.max(1, r), 0, TAU);
        g.stroke();
        g.globalCompositeOperation = "source-over";
        break;
      }
      case "wind": {
        const k = Math.min(1, t / 0.3) * Math.max(0, 1 - Math.max(0, t - 1.6) / 0.8);
        const c = this.pointer;
        const hx = c.x > -1e4 ? c.x : x;
        const hy = c.x > -1e4 ? c.y : y;
        g.strokeStyle = "rgb(236,242,250)";
        for (let arm = 0; arm < 5; arm++) {
          for (let s = 0; s < 30; s++) {
            const u0 = s / 30;
            const u1 = (s + 1) / 30;
            const at = (u: number) => {
              const a = time * 7 + (arm * TAU) / 5 + u * 7;
              const r = 20 + 460 * u;
              return [hx + Math.cos(a) * r, hy + Math.sin(a) * r * 0.8] as const;
            };
            const [ax, ay] = at(u0);
            const [bx, by] = at(u1);
            g.globalAlpha = 0.4 * k * (1 - u0);
            g.lineWidth = 4 * (1 - u0) + 0.5;
            g.beginPath();
            g.moveTo(ax, ay);
            g.lineTo(bx, by);
            g.stroke();
          }
        }
        break;
      }
      case "lightning": {
        const k = Math.min(1, t / 0.25) * Math.max(0, 1 - Math.max(0, t - 2.3) / 0.5);
        g.globalAlpha = 0.5 * k;
        g.fillStyle = "rgb(6,8,22)";
        g.fillRect(0, 0, W, H);
        break;
      }
      case "void": {
        if (!this.banged) {
          // The window darkens round it as it feeds.
          const k = Math.min(1, t / FEED);
          const dark = g.createRadialGradient(x, y, 0, x, y, 120 + 520 * k);
          dark.addColorStop(0, `rgba(0,0,0,${0.75 * k})`);
          dark.addColorStop(1, "rgba(0,0,0,0)");
          g.globalAlpha = 1;
          g.fillStyle = dark;
          g.fillRect(0, 0, W, H);
          break;
        }
        // A local pulse at the core and the outgoing shock waves.
        const u = Math.min(1, (t - BANG) / 0.9);
        g.globalCompositeOperation = "lighter";
        const blast = g.createRadialGradient(x, y, 0, x, y, 80 + 145 * u);
        blast.addColorStop(0, `rgba(255,244,228,${0.9 * (1 - u) ** 2})`);
        blast.addColorStop(0.4, `rgba(255,200,140,${0.35 * (1 - u)})`);
        blast.addColorStop(1, "rgba(255,170,100,0)");
        g.globalAlpha = 1;
        g.fillStyle = blast;
        g.fillRect(x - 225, y - 225, 450, 450);
        for (let i = 0; i < 3; i++) {
          const rr = (60 + far * 1.2 * (1 - (1 - u) ** 2)) * (1 - i * 0.18);
          g.globalAlpha = (1 - u) * (0.9 - i * 0.25);
          g.strokeStyle = i ? "rgb(255,210,160)" : "rgb(255,250,240)";
          g.lineWidth = (16 - i * 4) * (1 - u) + 1;
          g.beginPath();
          g.arc(x, y, rr, 0, TAU);
          g.stroke();
        }
        g.globalCompositeOperation = "source-over";
        break;
      }
      case "rewind": {
        // A gold wash, a huge clock with its hands racing backwards, and a sweep following the hand.
        const bell = Math.sin(Math.PI * Math.min(1, t / ULT_TIME.rewind));
        g.globalAlpha = 0.14 * bell;
        g.fillStyle = "rgb(255,226,170)";
        g.fillRect(0, 0, W, H);
        const R = Math.min(W, H) * 0.42;
        const minute = -Math.PI / 2 - t * t * t * 6;
        const hour = -Math.PI / 2 - (t * t * t * 6) / 12;
        const sweep = g.createConicGradient(minute, x, y);
        sweep.addColorStop(0, `rgba(255,238,200,${0.3 * bell})`);
        sweep.addColorStop(0.12, "rgba(255,238,200,0)");
        sweep.addColorStop(1, "rgba(255,238,200,0)");
        g.globalAlpha = 1;
        g.fillStyle = sweep;
        g.beginPath();
        g.arc(x, y, far, 0, TAU);
        g.fill();
        g.globalCompositeOperation = "lighter";
        g.strokeStyle = "rgb(255,236,200)";
        g.globalAlpha = 0.5 * bell;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(x, y, R, 0, TAU);
        g.stroke();
        for (let i = 0; i < 60; i++) {
          const a = (i / 60) * TAU;
          const inner = i % 5 === 0 ? R - 22 : R - 9;
          g.globalAlpha = (i % 5 === 0 ? 0.7 : 0.3) * bell;
          g.lineWidth = i % 5 === 0 ? 3 : 1.2;
          g.beginPath();
          g.moveTo(x + Math.cos(a) * inner, y + Math.sin(a) * inner);
          g.lineTo(x + Math.cos(a) * R, y + Math.sin(a) * R);
          g.stroke();
        }
        for (const [a, len, w] of [
          [minute, R * 0.88, 3],
          [hour, R * 0.55, 5],
        ] as const) {
          g.globalAlpha = 0.85 * bell;
          g.lineWidth = w;
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
          g.stroke();
        }
        g.globalCompositeOperation = "source-over";
        break;
      }
    }
    g.globalAlpha = 1;
  }

  /** The impact frame: one hard black frame with white lines bursting from the hit, then its negative. */
  private drawSlam(g: CanvasRenderingContext2D) {
    if (this.calm || this.hitT >= 0.1) return;
    const r = 90 + this.hitT * 440;
    g.globalCompositeOperation = "lighter";
    g.globalAlpha = 0.38 * (1 - this.hitT / 0.1);
    g.drawImage(this.warm, this.hitAt.x - r, this.hitAt.y - r, 2 * r, 2 * r);
    g.globalCompositeOperation = "source-over";
  }

  /** Awakened water: a straight, solid stream from the cursor right across the window. */
  private hose(dt: number) {
    const c = this.pointer;
    const m = this.might;
    const count = (rate: number) => Math.floor(rate * dt + Math.random());
    const [dx, dy] = this.aim([1, 0]);
    const edge = Math.min(
      dx > 1e-3 ? (this.w - c.x) / dx : dx < -1e-3 ? -c.x / dx : 1e5,
      dy > 1e-3 ? (this.h - c.y) / dy : dy < -1e-3 ? -c.y / dy : 1e5,
    );
    this.jet = Math.min(Math.max(0, edge), this.jet + dt * 2600);
    const L = this.jet;
    const px = -dy;
    const py = dx;
    // It soaks a stripe through everything it crosses, and splashes where it goes in.
    let last: HTMLElement | null = null;
    for (let s = 16; s < L; s += 10) {
      const x = c.x + dx * s;
      const y = c.y + dy * s;
      const hit = this.under(x, y);
      if (!hit) {
        last = null;
        continue;
      }
      const b = this.burnOf(hit.el, hit.box);
      const steam = b.s.soak(x - hit.box.left, y - hit.box.top, 16, dt * 1.6 * m);
      if (steam > 0.02) this.puffs(Kind.Steam, x, y - 10, Math.min(1, steam));
      if (hit.el !== last) {
        for (let i = count(90); i > 0; i--) {
          const side = Math.random() < 0.5 ? -1 : 1;
          const v = rand(120, 380);
          this.emit({
            kind: Kind.Drop,
            x,
            y,
            vx: px * side * v - dx * rand(40, 160),
            vy: py * side * v - dy * rand(40, 160) - rand(60, 200),
            life: rand(0.25, 0.5),
            size: rand(1.2, 2.2),
          });
        }
      }
      last = hit.el;
    }
    // A burst of spray where it ends, and a little thrown off along it.
    const ex = c.x + dx * L;
    const ey = c.y + dy * L;
    for (let i = count(220); i > 0; i--) {
      const side = rand(-1, 1);
      this.emit({
        kind: Kind.Drop,
        x: ex,
        y: ey,
        vx: -dx * rand(60, 300) + px * side * 420,
        vy: -dy * rand(60, 300) + py * side * 420 - rand(80, 240),
        life: rand(0.3, 0.6),
        size: rand(1.4, 2.6),
      });
    }
    for (let i = count(24); i > 0; i--)
      this.emit({
        kind: Kind.Mist,
        x: ex + rand(-16, 16),
        y: ey + rand(-16, 16),
        vx: -dx * rand(30, 90) + rand(-40, 40),
        vy: -dy * rand(30, 90) + rand(-40, 40),
        life: rand(0.6, 1.1),
        size: rand(16, 32),
      });
    for (let i = count(70); i > 0; i--) {
      const s = rand(30, L);
      this.emit({
        kind: Kind.Drop,
        x: c.x + dx * s,
        y: c.y + dy * s,
        vx: dx * 600 + px * rand(-70, 70),
        vy: dy * 600 + py * rand(-70, 70),
        life: rand(0.15, 0.3),
        size: rand(1, 1.8),
      });
    }
    for (const k of [0.33, 0.66, 1]) {
      const sx = c.x + dx * L * k;
      const sy = c.y + dy * L * k;
      const steam = touchScene(this.touch("water", sx, sy, 80, 1.6, dx * 900, dy * 900), dt);
      if (steam > 0) this.puffs(Kind.Steam, sx, sy, steam);
    }
  }

  private drawHose(g: CanvasRenderingContext2D, time: number) {
    const c = this.pointer;
    if (this.jet <= 0 || this.power !== "water" || !this.awake || !c.down) return;
    const [dx, dy] = this.aim([1, 0]);
    const L = this.jet;
    const px = -dy;
    const py = dx;
    g.beginPath();
    for (let s = 0; s <= L; s += 8) {
      const wob = Math.sin(s * 0.045 - time * 38) * Math.min(1.2, s * 0.004);
      const x = c.x + dx * s + px * wob;
      const y = c.y + dy * s + py * wob;
      if (s === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.lineTo(c.x + dx * L, c.y + dy * L);
    g.lineCap = "round";
    g.lineJoin = "round";
    g.globalCompositeOperation = "source-over";
    for (const [w, a, col] of [
      [30, 0.2, "rgb(60,130,220)"],
      [17, 0.55, "rgb(120,190,255)"],
    ] as const) {
      g.globalAlpha = a;
      g.strokeStyle = col;
      g.lineWidth = w;
      g.stroke();
    }
    g.globalCompositeOperation = "lighter";
    g.globalAlpha = 0.85;
    g.strokeStyle = "rgb(235,246,255)";
    g.lineWidth = 5;
    g.stroke();
    // Light running down the stream as it flows.
    g.globalAlpha = 0.5;
    g.lineWidth = 8;
    g.setLineDash([16, 30]);
    g.lineDashOffset = -time * 1600;
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 0.9;
    g.drawImage(this.mote, c.x - 9, c.y - 9, 18, 18);
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
  }
}
