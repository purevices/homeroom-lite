import { blackbody, glow } from "./particles";
import { powerSound } from "../audio/sounds";
import { CELL, Scorch } from "./burn";
import { drawBolts, strike, type Bolt } from "./bolt";
import {
  affinity,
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
const Kind = {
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
} as const;
type Kind = (typeof Kind)[keyof typeof Kind];

type Bit = {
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
};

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

type Hit = { el: HTMLElement; box: DOMRect };

/** A drop running down the screen (off an edge or an icicle) rather than thrown at it: it lands on
 *  the first thing it falls onto. Kept in Bit.turn, which drops do not otherwise use. */
const RUNS = 1;

type Burn = {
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
const THROWN = 1;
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

export class PowerEngine {
  power: PowerKind | null = null;
  pointer = { x: -1e5, y: -1e5, vx: 0, vy: 0, at: 0, down: false };
  /** Where the pointer has been in the last LOOK ms: time, x, y. */
  private path: number[] = [];
  /** Where it was at the last step: what it throws is spread along the way from there. */
  private from = { x: -1e5, y: -1e5 };
  private bits: Bit[] = [];
  private bolts: Bolt[] = [];
  private burns = new Map<HTMLElement, Burn>();
  private boxes: { el: HTMLElement; box: DOMRect }[] = [];
  private scanned = -1e9;
  /** Elements by 80 px square, to find the one under a point quickly. */
  private buckets = new Map<number, number[]>();
  private beads = 0;
  /** Lightning: time since the last strike, and the wait for the next. */
  private charge = 0;
  private wait = 0;
  private wasDown = false;
  /** A strike lights the whole window for a moment. */
  private flash = 0;
  /** How open the void is, 0..1. */
  private open = 0;
  private time = 0;
  /** The way the cursor last moved (unit vector), kept when it stops. */
  private heading: [number, number] | null = null;
  /** The window's theme: each power is stronger in the weather that suits it. */
  theme: ThemeId = "rain";
  /** Awakened: twice as strong, with its own cursor. */
  private awake = false;
  /** Waking up, 0..1, or -1 when it is not. */
  private rise = -1;
  /** Time since it woke, s (for the flash frames and the shockwave). */
  private woke = 1e3;
  /** How strong the power is now: its theme, times two when awakened. */
  private might = 1;
  /** Strikes on their way: each lands when its leader gets there. */
  private landing: {
    t: number;
    x: number;
    y: number;
    hit: { el: HTMLElement; box: DOMRect } | null;
    first: boolean;
    force: number;
  }[] = [];
  /** The act the power puts on as it wakes, how far into it (s), and where. */
  private ult: PowerKind | null = null;
  private ultT = 0;
  private ultAt = { x: 0, y: 0 };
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
  private floodY = 0;
  private ringR = 0;
  /** Awakened water's stream: how far it reaches now, px. */
  private jet = 0;
  private w = 0;
  private h = 0;
  /** Less motion asked for (followed live): no flashes, no impact frames, no shaking. */
  private motion =
    typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  private calm = this.motion?.matches ?? false;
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
  private rings: Ring[] = [];
  private shots: Shot[] = [];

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

  /** Interrupted input must not count as letting go of a fully charged press. */
  cancelPress() {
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
    for (const b of this.burns.values()) if (!b.s.cold) return false;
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
      this.hitT < 1
    )
      return true;
    for (const b of this.burns.values()) if (!b.s.cold) return true;
    return false;
  }

  /** Only marks, water or ice left, wearing off slowly: a few frames a second will do. */
  charred() {
    return this.burns.size > 0;
  }

  /** Which way the power points: the way the cursor last moved, or `still` until it has moved. */
  private aim(still: [number, number]): [number, number] {
    return this.heading ?? still;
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
    const found: { el: HTMLElement; box: DOMRect }[] = [];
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
      found.push({ el, box });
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
      const radius = radiusOf(shape);
      b = {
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
      if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return hit;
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
    this.bits.push({
      ...bit,
      age: 0,
      seed: rand(0, 100),
      turn: bit.turn ?? 0,
      trail: bit.trail ? [bit.x, bit.y] : null,
      dirt: bit.dirt ?? 0,
    });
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
      this.landing = [];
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
    }
    if (this.rise >= 0) {
      this.rise += dt / RISE;
      if (this.rise >= 1) this.wake();
    }
    this.woke += dt;
    this.hitT += dt;
    const pressing = c.down && this.power !== null && !this.paused;
    // Let go at full charge: the power bursts where the cursor is.
    if (!pressing && this.wasDown && this.heldT >= CHARGE && !this.paused && this.power && here)
      this.burst(this.power, c.x, c.y);
    const wasCharged = this.heldT >= CHARGE;
    this.heldT = pressing ? this.heldT + dt : 0;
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
      if (l.first) {
        this.flashOnce(Math.min(1.6, 0.8 + 0.3 * this.might));
        if (!this.paused) powerSound.strike(l.x);
      }
      this.impact(l.x, l.y, l.hit, l.force);
    }
    this.landing = this.landing.filter((l) => l.t > 0);
    if (this.power || this.burns.size) this.scan(now, h, w);
    let alight = 0;
    for (const b of this.burns.values()) if (b.s.burning > 0) alight++;
    this.burningCount = alight;
    this.ultStep(dt);
    this.steer(dt);
    if (this.power && here && !this.paused) this.play(this.power, dt);
    if ((this.power !== "void" || !here || this.paused) && this.ult !== "void")
      this.open = Math.max(0, this.open - dt * 4);
    this.wasDown = pressing;
    this.shotStep(dt);
    for (const r of this.rings) r.t += dt;
    if (this.rings.length) this.rings = this.rings.filter((r) => r.t < r.life);
    this.burnStep(dt);
    for (const b of this.bolts) b.age += dt;
    this.bolts = this.bolts.filter((b) => b.age < b.life);
    this.flash = Math.max(0, this.flash - dt * 9);
    this.move(dt, h, here);
    this.from = { x: c.x, y: c.y };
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
    let beads = 0;
    const keep = (b: Bit): boolean => {
      b.age += dt;
      if (b.age >= b.life) {
        this.end(b);
        return false;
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
          b.vy += 760 * dt;
          b.vx *= 1 - Math.min(1, 0.4 * dt);
          if (b.y > h) return false;
          if (b.turn === RUNS && this.under(b.x, b.y)) {
            this.land(b);
            return false;
          }
          break;
        case Kind.Splash:
        case Kind.Shard:
          b.vy += 900 * dt;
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
          beads++;
          if (!this.bead(b, dt)) return false;
          break;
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
        case Kind.Glint:
        case Kind.Ripple:
        case Kind.Burst:
          return true;
      }
      if (wind && b.kind !== Kind.Air) {
        const d = Math.hypot(b.x - c.x, b.y - c.y);
        if (d < 220) {
          const k = (1 - d / 220) * (c.down ? 1 : 0.3);
          const nx = d > 1 ? (b.x - c.x) / d : 0;
          const ny = d > 1 ? (b.y - c.y) / d : -1;
          const light = b.kind === Kind.Bead ? 0.06 : 1;
          b.vx += (nx * 900 + ax * 700) * k * dt * light;
          b.vy += (ny * 900 + ay * 700) * k * dt * light;
          // A flame in a strong wind is blown out.
          if (b.kind === Kind.Flame) {
            b.age += dt * 3.5 * k;
            // Remove it this frame. A negative (1 - age / life) has no fractional-power shade.
            if (b.age >= b.life) return false;
          }
        }
      }
      if (pulling && b.kind !== Kind.Bead) {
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
    this.beads = beads;
  }

  /** A bead of water sitting on an element: it clings, slides down in fits, keeps the spot wet,
   *  boils off on anything hot, and drips off the bottom edge. False once it has gone. */
  private bead(b: Bit, dt: number) {
    const hit = this.under(b.x, b.y);
    if (!hit) {
      // Off the edge: it falls as a drop, and lands on whatever is below.
      b.kind = Kind.Drop;
      b.turn = RUNS;
      b.vy = Math.max(b.vy, 40);
      b.vx *= 0.3;
      b.life = b.age + 3;
      return true;
    }
    const s = this.burnOf(hit.el, hit.box).s;
    const lx = b.x - hit.box.left;
    const ly = b.y - hit.box.top;
    const t = s.heatAt(lx, ly);
    if (t > 0.18) {
      b.age += dt * 8 * t;
      if (Math.random() < dt * 6) this.puffs(Kind.Steam, b.x, b.y - 6, 0.17);
    }
    s.soak(lx, ly, b.size + 2, dt * 0.25);
    // Stick-slip: it holds until its weight wins, slides a little, catches again.
    if (b.vy < 1) {
      b.vy = 0;
      if (Math.random() < dt * 0.35 * b.size) b.vy = rand(30, 70);
    } else {
      b.vy *= 1 - Math.min(1, 0.6 * dt);
      b.vx += Math.sin(this.time * 3 + b.seed) * 20 * dt;
      if (Math.random() < dt * 0.9) b.vy = 0;
    }
    b.vx *= 1 - Math.min(1, 3 * dt);
    return true;
  }

  /** A bit's end: drops and crystals land on what is under them. */
  private end(b: Bit) {
    if (b.kind === Kind.Drop) this.land(b);
    else if (b.kind === Kind.Frost) {
      const hit = this.under(b.x, b.y);
      if (!hit) return;
      const s = this.burnOf(hit.el, hit.box).s;
      const lx = b.x - hit.box.left;
      const ly = b.y - hit.box.top;
      // A crystal landing leaves a little powder snow, and its cold.
      s.dust(lx, ly, 7, 0.06);
      const steam = s.freeze(lx, ly, 9, 0.12);
      if (steam > 0.06) this.puffs(Kind.Steam, b.x, b.y - 8, steam);
    }
  }

  /** A drop landing: it splashes, wets and cools the spot (boiling off on anything hot), and now and
   *  then stays as a bead or sends a ring out. */
  private land(b: Bit) {
    const hit = this.under(b.x, b.y);
    for (let i = hit ? 3 : 2; i > 0; i--) {
      this.emit({
        kind: Kind.Splash,
        x: b.x,
        y: b.y,
        vx: -b.vx * 0.08 + rand(-80, 80),
        vy: -rand(50, 160),
        life: rand(0.16, 0.3),
        size: rand(0.7, 1.3),
      });
    }
    if (!hit) return;
    const s = this.burnOf(hit.el, hit.box).s;
    const steam = s.soak(b.x - hit.box.left, b.y - hit.box.top, 10, 0.32);
    if (steam > 0.04) {
      this.puffs(Kind.Steam, b.x, b.y - 6, Math.min(1, steam * 1.5));
      return;
    }
    if (Math.random() < 0.1 && this.beads < BEADS) {
      this.beads++;
      this.emit({
        kind: Kind.Bead,
        x: b.x,
        y: b.y,
        vx: 0,
        vy: 0,
        life: rand(5, 10),
        size: rand(1.4, 3.2),
      });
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
    // Where the stream hits hardest it soaks and cools straight away.
    for (const { el, box, k } of this.within(x, y, reach)) {
      const b = this.burns.get(el);
      if (!b) continue;
      const steam = b.s.soak(x - box.left, y - box.top, reach, dt * 0.6 * k * m);
      if (steam > 0.02) this.puffs(Kind.Steam, x + rand(-30, 30), y + rand(-20, 20), steam);
    }
    const steam = touchScene(
      this.touch("water", x, y, 90 * far, Math.min(1.5, m), dx * 200, dy * 200),
      dt,
    );
    if (steam > 0) this.puffs(Kind.Steam, x, y, steam);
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
    let steam = 0;
    for (const { el, box, k } of this.within(x, y, reach)) {
      const b = this.burnOf(el, box);
      steam += b.s.freeze(x - box.left, y - box.top, reach, dt * 0.9 * (0.4 + 0.6 * k) * m);
    }
    if (steam > 0.04) this.puffs(Kind.Steam, x, y - 10, Math.min(1, steam));
    touchScene(this.touch("ice", x, y, 110 * far, Math.min(1.5, m), dx * 100, dy * 100), dt);
  }

  private wind(held: boolean, count: (rate: number) => number, dt: number) {
    const c = this.pointer;
    const m = this.might;
    const far = Math.sqrt(m);
    const [dx, dy] = this.aim([0, 0]);
    const moving = Math.hypot(dx, dy) > 0;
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
      for (let i = count(28 * m); i > 0; i--) {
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
    // It blows flames out and dries what is wet: a fire in a strong wind stops spreading.
    const reach = (held ? 240 : 60) * far;
    for (const { el, box } of this.within(c.x, c.y, reach)) {
      const b = this.burns.get(el);
      if (b) b.s.blow(c.x - box.left, c.y - box.top, reach, dt * (held ? 3 : 0.25) * m);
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
  private strike(taken: Set<HTMLElement>, first: boolean, force = 1) {
    const c = this.pointer;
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
    this.addBolt(bolt);
    // It lands when the leader reaches the target, not before.
    this.landing.push({ t: bolt.lead, x: tx, y: ty, hit: best, first, force });
  }

  /** Adds a bolt, at most MAX_BOLTS on the window: past that a new spark is dropped, or the oldest
   *  spark (else the oldest bolt) makes way. */
  private addBolt(b: Bolt) {
    const bolts = this.bolts;
    if (bolts.length >= MAX_BOLTS) {
      if (b.life < 0.2) return;
      let i = bolts.findIndex((o) => o.life < 0.2);
      if (i < 0) i = 0;
      bolts.splice(i, 1);
    }
    bolts.push(b);
  }

  /** Lights the window for a strike: at most three times in any second and a third of a second apart
   *  (WCAG 2.3.1), never for anyone who asked for less motion. */
  private flashOnce(v: number) {
    if (this.calm) return;
    const now = this.time;
    this.flashes = this.flashes.filter((t) => now - t < 1);
    const last = this.flashes[this.flashes.length - 1] ?? -1e3;
    if (this.flashes.length >= 3 || now - last < 0.34) return;
    this.flashes.push(now);
    this.flash = v;
  }

  /** What a strike does where it lands. */
  private impact(x: number, y: number, hit: { el: HTMLElement; box: DOMRect } | null, force = 1) {
    const m = this.might;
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
    if (s.damp < 0.02) {
      // Dry: it lights where it lands, unless much is alight already (then it only scorches).
      const dose = this.burningCount >= MAX_BURNING ? 0.25 : 2.4 * Math.min(2, m) * force;
      s.heat(lx, ly, 22 * Math.sqrt(m * force), dose);
      s.sear(lx, ly, 14 * Math.sqrt(m * force), 0.9);
      return;
    }
    // Wet: it does not light, but the charge runs on through the water to the nearest few wet things.
    const wet: { box: DOMRect; k: number }[] = [];
    for (const other of this.within(x, y, 170 * Math.sqrt(m))) {
      if (other.el === el || this.gone.has(other.el)) continue;
      const b = this.burns.get(other.el);
      if (b && b.s.damp >= 0.02) wet.push({ box: other.box, k: other.k });
    }
    wet.sort((a, b) => b.k - a.k);
    for (const { box: ob } of wet.slice(0, 3)) {
      const ox = ob.left + rand(0.2, 0.8) * ob.width;
      const oy = ob.top + rand(0.2, 0.8) * ob.height;
      this.addBolt(strike(x, y, ox, oy, 1.1, 0.5, 0.32));
      this.crackle(ox, oy, 1);
    }
    this.crackle(x, y, 2);
  }

  private crackle(x: number, y: number, many = 4) {
    for (let i = 0; i < many; i++) {
      const a = rand(0, TAU);
      const len = rand(14, 36);
      this.addBolt(strike(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 0.7, 0.3, 0.2));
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
      // It pulls the air in too: nearby fire starves.
      const reach = 120 * this.open;
      for (const { el, box, k } of this.within(c.x, c.y, reach)) {
        const b = this.burns.get(el);
        if (b) b.s.blow(c.x - box.left, c.y - box.top, reach, dt * 0.9 * k * m);
      }
    }
    if (acting) return;
    touchScene(
      this.touch("void", c.x, c.y, 80 + 200 * this.open, Math.min(2, this.open), 0, 0),
      dt,
    );
  }

  private rewind(held: boolean, count: (rate: number) => number, dt: number) {
    const c = this.pointer;
    const m = this.might;
    const reach = 80 * Math.sqrt(m);
    let undone = 0;
    if (held) {
      for (const { el, box } of this.within(c.x, c.y, reach)) {
        const b = this.burns.get(el);
        if (b) undone += b.s.rewind(c.x - box.left, c.y - box.top, reach, dt * 0.9 * m);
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
      for (let i = 0; i < 5; i++) this.strike(taken, i === 0, i === 0 ? 1.8 : 1);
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
      this.landing.push({ t: bolt.lead, x, y, hit, first: true, force: 1.5 });
      return;
    }
    if (p === "rewind") {
      this.blast(p, x, y, 1.3, m);
      return;
    }
    powerSound.launch(p, x);
    if (this.shots.length >= MAX_SHOTS) this.shots.shift();
    const [dx, dy] = this.aim([0, -1]);
    const speed = SHOT_SPEED * (0.85 + 0.15 * Math.sqrt(m));
    this.shots.push({
      power: p,
      x,
      y,
      vx: dx * speed,
      vy: dy * speed,
      t: 0,
      m,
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
      s.t += dt;
      // In small steps, so a fast shot cannot pass through a thin button.
      const n = Math.max(1, Math.ceil((Math.hypot(s.vx, s.vy) * dt) / 12));
      let hit: Hit | null = null;
      for (let i = 0; i < n && !hit; i++) {
        s.x += (s.vx * dt) / n;
        s.y += (s.vy * dt) / n;
        const h = this.under(s.x, s.y);
        if (!h) s.skip = null;
        else if (h.el !== s.skip && !this.gone.has(h.el)) hit = h;
      }
      const out = s.x < -30 || s.y < -30 || s.x > this.w + 30 || s.y > this.h + 30;
      if (out) continue;
      if (hit || s.t >= SHOT_LIFE) {
        this.blast(s.power, s.x, s.y, SHOT_BLAST, s.m, hit);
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
        for (let i = count(420); i > 0; i--) {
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
  private blast(
    power: PowerKind,
    x: number,
    y: number,
    size: number,
    m: number,
    hit: Hit | null = null,
  ) {
    const far = Math.sqrt(m);
    const reach = 120 * size * far;
    if (power === this.power && !this.paused) powerSound.impact(power, x, size === 1);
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
        radial(Kind.Frost, Math.round(150 * size * most), 120, 380, [0.45, 0.95], [1, 2.8]);
        radial(Kind.Shard, 18, 160, 360, [0.4, 0.8], [2, 4.5], 100);
        radial(Kind.Fog, 12, 40, 120, [0.9, 1.5], [18, 30]);
        let steam = 0;
        for (const { el, box, k } of near) {
          const [lx, ly] = at(box);
          steam += this.burnOf(el, box).s.freeze(lx, ly, 50 * far, 1.1 * (0.4 + 0.6 * k) * m);
        }
        if (steam > 0.04) this.puffs(Kind.Steam, x, y - 10, Math.min(1, steam));
        touchScene(this.touch("ice", x, y, reach * 1.2, 1.5, 0, 0), 1 / 10);
        break;
      }
      case "wind": {
        radial(Kind.Air, Math.round(90 * size * most), 500, 900, [0.35, 0.6], [1, 1]);
        radial(Kind.Dust, 40, 350, 700, [0.5, 1], [0.7, 1.5]);
        for (const { el, box } of this.within(x, y, reach * 1.6)) {
          const b = this.burns.get(el);
          if (b) b.s.blow(x - box.left, y - box.top, reach * 1.6, 2 * m);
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
          if (b) b.s.blow(x - box.left, y - box.top, reach, 1.5 * k * m);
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
      if (s.clean) {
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
      const gap = Math.max(
        other.left - box.right,
        box.left - other.right,
        other.top - box.bottom,
        box.top - other.bottom,
      );
      if (gap > 18) continue;
      // Enough is alight: what burns goes on burning, but the fire takes nothing new.
      if (!cold && this.burningCount >= MAX_BURNING && !this.burns.get(el)?.s.burning) continue;
      const right = other.left >= box.right - 1;
      const left = other.right <= box.left + 1;
      const below = other.top >= box.bottom - 1;
      const across = right || left;
      const lo = across ? Math.max(box.top, other.top) : Math.max(box.left, other.left);
      const hi = across ? Math.min(box.bottom, other.bottom) : Math.min(box.right, other.right);
      if (hi - lo < CELL * 3) continue;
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
    const i = Math.round(Math.min(1, b.s.icy * 1.5) * 20) / 20;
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
    this.bits = [];
    this.bolts = [];
    this.shots = [];
    this.rings = [];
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
    // Beads of water: dark where they bend the light, a bright rim and a highlight.
    for (const b of this.bits) {
      if (b.kind !== Kind.Bead) continue;
      const u = b.age / b.life;
      const r = b.size * (u > 0.8 ? (1 - u) / 0.2 : 1);
      if (r < 0.3) continue;
      g.globalAlpha = 0.5;
      g.fillStyle = "rgb(6,12,20)";
      g.beginPath();
      g.arc(b.x, b.y, r, 0, TAU);
      g.fill();
      g.globalAlpha = 0.55;
      g.strokeStyle = "rgb(190,218,250)";
      g.lineWidth = 0.7;
      g.stroke();
      g.globalAlpha = 0.9;
      g.fillStyle = "rgb(240,248,255)";
      g.beginPath();
      g.arc(b.x - r * 0.35, b.y - r * 0.4, Math.max(0.5, r * 0.28), 0, TAU);
      g.fill();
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
    if (this.flash > 0) {
      g.globalCompositeOperation = "lighter";
      g.globalAlpha = 0.04 * this.flash;
      g.fillStyle = "rgb(170,190,255)";
      g.fillRect(0, 0, g.canvas.width / dpr, g.canvas.height / dpr);
      g.globalCompositeOperation = "source-over";
    }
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
          // A falling drop is a short streak: a blue-grey body and a bright core at its head.
          const tx = b.x - b.vx * 0.016;
          const ty = b.y - b.vy * 0.016;
          g.globalAlpha = 0.55 + 0.2 * b.dirt;
          g.strokeStyle = b.dirt > 0.15 ? "rgb(96,84,74)" : "rgb(150,195,240)";
          g.lineWidth = b.size;
          g.beginPath();
          g.moveTo(b.x, b.y);
          g.lineTo(tx, ty);
          g.stroke();
          g.globalAlpha = 0.9;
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
          g.globalAlpha = 0.85 * (1 - u * u);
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
    // Under the impact frame, which covers everything.
    if (!this.calm && this.hitT < 0.1) return;
    const time = performance.now() / 1000;
    if (this.power === "lightning" && c.x > -1e4 && !this.paused) {
      const r = 16 + 3 * Math.sin(time * 40);
      g.globalAlpha = 0.45;
      g.drawImage(this.electric, c.x - r, c.y - r, r * 2, r * 2);
    }
    if (this.power === "fire" && c.x > -1e4 && !this.paused) {
      // The root of the flame stays right under the hand; the flames it throws trail from it.
      const r = (c.down ? 24 : 12) * (1 + 0.06 * Math.sin(time * 23));
      g.globalCompositeOperation = "lighter";
      g.globalAlpha = c.down ? 0.7 : 0.6;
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
    if (this.awake) {
      this.drawAwake(g, time);
      return;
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
        this.drawVoid(g, time);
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
    if (power !== "void") {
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

  /** The impact frame (a hard black frame and its negative, with lines bursting from the point) and
   *  the window shaking. Not for anyone who asked for less motion. */
  private slam(x: number, y: number, shake: number) {
    if (this.calm) return;
    this.hitT = 0;
    this.hitAt = { x, y };
    this.flashes.push(this.time, this.time);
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
      for (let i = 0; i < 520; i++) {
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
            const box = this.burns.get(el)?.box;
            if (!box) continue;
            this.emit({
              kind: Kind.Drop,
              x: box.left + rand(0.1, 0.9) * box.width,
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
          s.dust(box.width / 2, 0, box.width * 0.7, 0.6);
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
            this.landing.push({ t: bolt.lead, x: tx, y: ty, hit: pick, first: true, force: 1 });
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
          if (q >= 1) this.swallowed(s.el);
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
            this.swallowed(s.el);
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
  private swallowed(el: HTMLElement) {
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
        // It goes off: a flash of light and rings going out past the edges.
        const u = Math.min(1, (t - BANG) / 0.9);
        g.globalCompositeOperation = "lighter";
        const blast = g.createRadialGradient(x, y, 0, x, y, 80 + far * u);
        blast.addColorStop(0, `rgba(255,244,228,${0.9 * (1 - u) ** 2})`);
        blast.addColorStop(0.4, `rgba(255,200,140,${0.35 * (1 - u)})`);
        blast.addColorStop(1, "rgba(255,170,100,0)");
        g.globalAlpha = 1;
        g.fillStyle = blast;
        g.fillRect(0, 0, W, H);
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
    const black = this.hitT < 0.05;
    const { x, y } = this.hitAt;
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = black ? 0.9 : 0.8;
    g.fillStyle = black ? "rgb(0,0,0)" : "rgb(255,255,255)";
    g.fillRect(0, 0, this.w, this.h);
    g.globalAlpha = black ? 0.95 : 0.7;
    g.fillStyle = black ? "rgb(255,255,255)" : "rgb(0,0,0)";
    const hash = (n: number) => {
      const v = Math.sin(n * 12.9898 + x * 0.01 + y * 0.03) * 43758.5453;
      return v - Math.floor(v);
    };
    g.beginPath();
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * TAU + hash(i) * 0.08;
      const wide = 0.006 + hash(i + 99) * 0.03;
      const inner = 60 + hash(i + 7) * 160;
      g.moveTo(x + Math.cos(a) * inner, y + Math.sin(a) * inner);
      g.lineTo(x + Math.cos(a - wide) * 2400, y + Math.sin(a - wide) * 2400);
      g.lineTo(x + Math.cos(a + wide) * 2400, y + Math.sin(a + wide) * 2400);
      g.closePath();
    }
    g.fill();
    g.beginPath();
    g.arc(x, y, 50, 0, TAU);
    g.fill();
    g.globalAlpha = 1;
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
