import type { Bolt } from "./bolt";
import { Kind, RUNS, THROWN, UNSEEN, type Bit, type PowerEngine } from "./PowerEngine";
import type { PowerGpu, Surface } from "./PowerGpu";

// Turns what the engine is doing into what the graphics card draws (PowerGpu.ts). The engine's flames,
// smoke and mist are not drawn themselves: they push and feed the gas, which is what is seen. Sparks,
// drops and snow are drawn as a camera would catch them, streaked by how far they go while the shutter
// is open. No outlines, rings or symbols.

const TAU = Math.PI * 2;
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
/** How long the shutter is open, s. */
const SHUTTER = 0.014;
/** The void: how big it is when open this far, px. */
const coreOf = (open: number) => 7 + 15 * Math.max(open, 0.22);

/** How bright a bolt is now: barely there while it feels its way, a flash for each stroke, then what
 *  is left in the channel. */
function exposure(b: Bolt) {
  if (b.retract) return 0.45 * clamp((1 - b.age / b.life) * 5);
  if (b.age < b.lead) return 0.05;
  const t = b.age - b.lead;
  let v = 0.1 * Math.exp(-t * 7);
  b.strokes.forEach((s, i) => {
    if (t >= s) v = Math.max(v, (1 - 0.22 * i) * Math.exp(-(t - s) * (b.lead ? 24 : 12)));
  });
  return v * Math.min(1, (1 - b.age / b.life) * 4);
}

export class PowerPaint {
  private drew = false;
  /** What the gas got last time, so it can go on burning between two steps. */
  private list: Surface[] = [];

  constructor(
    private e: PowerEngine,
    private gpu: PowerGpu,
  ) {
    e.gpu = true;
  }

  /** The void, on the cursor's own canvas. */
  cursor(g: CanvasRenderingContext2D, dpr: number) {
    const { e, gpu } = this;
    const c = e.pointer;
    if (e.power !== "void" || c.x <= -1e4 || e.paused) return;
    const open = Math.max(e.open, e.awake ? 0.45 : 0.22);
    gpu.drawHole(
      g,
      {
        x: c.x,
        y: c.y,
        core: coreOf(open),
        feed: 0.55 + 0.6 * Math.min(1.6, open) + 1.3 * e.fed + (e.awake ? 0.4 : 0),
        charge: clamp(e.current),
      },
      { w: e.w, h: e.h, dpr },
    );
  }

  draw(g: CanvasRenderingContext2D, dt: number, dpr: number) {
    const { e, gpu } = this;
    const c = e.pointer;
    const time = e.time;
    this.dark(g);

    this.list.length = 0;
    for (const b of e.burns.values())
      this.list.push({ el: b.el, shape: b.shape, box: b.box, radius: b.radius, s: b.s });
    // Keep the damage and the cursor in reduced motion, with no moving gas,
    // full-window lighting, bolt strokes or impact particles.
    if (e.calm) {
      gpu.render(this.list, {
        dt,
        w: e.w,
        h: e.h,
        dpr,
        wind: [0, 0],
        sink: null,
        back: null,
        still: true,
      });
      return;
    }
    for (const { box, s } of this.list)
      s.eachIcicle((x, l, bend) => {
        const at = box.left + x;
        gpu.bits.add(
          at,
          box.bottom - 1.5,
          at + bend,
          box.bottom + l,
          Math.min(4, 1.2 + l * 0.11),
          4,
          x,
          1,
          0.82,
          0.89,
          0.96,
        );
      });

    const here = c.x > -1e4 && !e.paused;
    if (here && e.power) this.hand(dt, time);
    for (const b of e.bits) this.bit(b, dt);
    for (const o of e.orbs) {
      gpu.bits.add(o.x, o.y, o.x, o.y, 7.5, 0, o.seed, 2.4 * o.light, 1, 0.93, 0.75, 0.8);
      gpu.glows.add(o.x, o.y, o.x, o.y, 0.35 * o.light, 120, 18, 0, 1, 0.93, 0.75);
    }
    for (const l of e.lights) {
      const k = l.strength * clamp(l.t / 0.08) * (1 - l.t / l.life);
      gpu.glows.add(
        l.x,
        l.y,
        l.x,
        l.y,
        k,
        l.r,
        l.r * 0.25,
        0,
        l.warm ? 1 : 0.68,
        l.warm ? 0.76 : 0.82,
        l.warm ? 0.48 : 1,
      );
      gpu.bits.add(
        l.x,
        l.y,
        l.x,
        l.y,
        l.r * 0.4,
        0,
        0,
        k * 0.45,
        l.warm ? 1 : 0.56,
        0.76,
        l.warm ? 0.38 : 1,
      );
    }
    this.shots(dt);
    for (const b of e.bolts) this.bolt(b);
    // What goes off pushes the air out; that is all there is to see of it.
    for (const r of e.rings) {
      if (r.t > 0.16) continue;
      const v = (r.r / r.life) * 2.4;
      gpu.push.add(r.x, r.y, r.x, r.y, r.r * 0.45, 0.55, 0, 0, 0, 0, 0, 0, v, 0);
    }
    const w = e.whirl;
    if (w) {
      const h = Math.min(520, 420 * w.k + 60);
      const wide = h * 0.8;
      gpu.whirls.add(
        w.x - wide / 2,
        w.y - h,
        wide,
        h,
        Math.min(1.2, w.k),
        w.spin,
        w.seed,
        w.eaten ? clamp((w.eaten.x - w.x) / wide, -0.22, 0.22) : 0,
      );
      // It draws the air in at its foot and throws it up.
      gpu.push.add(w.x, w.y, w.x, w.y - h * 0.7, 80, 0.16 * w.k, 0, -520, 0, 0, 0, 0, -260, 420);
      gpu.feed.add(w.x, w.y, w.x, w.y - h * 0.3, 24, 0, 0, 0, 0.8 * w.k, 1.6 * w.k, 2 * w.k, 0);
    }
    this.act(dt);
    // Light on the rest of the window while something gives any off.
    if (gpu.busy || gpu.glows.count)
      for (const { radius, box } of e.boxes)
        gpu.panels.add(box.left, box.top, box.width, box.height, radius, 0, 0, 0);

    const back = e.power === "rewind" && here && c.down;
    const all = e.ult === "rewind";
    const far = Math.sqrt(e.might);
    gpu.render(this.list, {
      dt,
      w: e.w,
      h: e.h,
      dpr,
      // PowerGpu converts screen Y to gas Y once, at the shader boundary.
      wind: [e.drift.x, e.drift.y],
      sink: here && e.power === "void" && e.open > 0.3 ? [c.x, c.y, coreOf(e.open) * 1.1] : null,
      back: all ? [e.ultAt.x, e.ultAt.y, 4000, 2.2] : back ? [c.x, c.y, 125 * far, 1.5] : null,
    });
  }

  /** The window darkening, for the storm and the void: under everything that gives off light. */
  private dark(g: CanvasRenderingContext2D) {
    const { e } = this;
    const t = e.ultT;
    let fill: string | CanvasGradient | null = null;
    if (!e.calm && e.ult === "lightning") {
      const k = Math.min(1, t / 0.4) * clamp(1 - (t - 2.1) / 0.7);
      fill = `rgba(5,7,14,${0.6 * k})`;
    } else if (!e.calm && e.power === "void" && e.open > 0.5 && e.pointer.x > -1e4) {
      const k = clamp((e.open - 0.5) / 1.6);
      const { x, y } = e.pointer;
      const r = 90 + 420 * e.open;
      const shade = g.createRadialGradient(x, y, 0, x, y, r);
      shade.addColorStop(0, `rgba(0,0,0,${0.3 + 0.45 * k})`);
      shade.addColorStop(0.45, `rgba(0,0,0,${0.12 + 0.3 * k})`);
      shade.addColorStop(1, "rgba(0,0,0,0)");
      fill = shade;
    }
    if (!fill && !this.drew) return;
    g.clearRect(0, 0, e.w, e.h);
    this.drew = fill !== null;
    if (!fill) return;
    g.fillStyle = fill;
    g.fillRect(0, 0, e.w, e.h);
  }

  /** What comes from the cursor itself: the jet of fire, the hose, the cold, the wind, the pull. */
  private hand(dt: number, time: number) {
    const { e, gpu } = this;
    const c = e.pointer;
    const m = e.might;
    const far = Math.sqrt(m);
    const held = c.down;
    // Laid along the way the hand came, so a fast sweep is one stream.
    const from = e.was.x > -1e4 ? e.was : c;
    const went = Math.hypot(c.x - from.x, c.y - from.y);
    switch (e.power) {
      case "fire": {
        // A flame puffs: it gathers and breaks away about seven times a second.
        const puff = 0.82 + 0.3 * Math.sin(time * TAU * 7) * Math.sin(time * 9.1);
        if (!held) {
          gpu.push.add(from.x, from.y, c.x, c.y, 9, 0.25, 0, -90);
          const a = puff / (1 + went / 14);
          gpu.feed.add(from.x, from.y, c.x, c.y - 4, 7, 0, 0, 0, 7 * a, 13 * a, 0, 0);
          gpu.bits.add(c.x, c.y - 2, c.x, c.y - 2, 4.5, 0, 0, 0.35, 1, 0.5, 0.12, 0.3);
          return;
        }
        const [dx, dy] = e.aim([0, -1]);
        const r = 13 * Math.min(1.7, far);
        const long = 60 * Math.min(1.8, far);
        const n = Math.min(12, 1 + Math.floor(went / (r * 1.1)));
        const fuel = (25 * puff * Math.min(1.5, far)) / n ** 0.75;
        for (let i = 1; i <= n; i++) {
          const x = from.x + ((c.x - from.x) * i) / n;
          const y = from.y + ((c.y - from.y) * i) / n;
          const tx = x + dx * long;
          const ty = y + dy * long;
          const v = 1500 * Math.min(1.5, far);
          gpu.push.add(x, y, tx, ty, r * 1.15, clamp(70 * dt, 0, 0.8), dx * v, dy * v);
          gpu.feed.add(x, y, tx, ty, r, 0, 0, 0, fuel * 0.65, fuel, 0, 0);
        }
        gpu.bits.add(
          c.x,
          c.y,
          c.x + dx * 10,
          c.y + dy * 10,
          7 * Math.min(1.5, far),
          0,
          0,
          0.5,
          1,
          0.55,
          0.16,
          0.6,
        );
        return;
      }
      case "water": {
        if (!held) return;
        if (e.jet > 0) {
          const [dx, dy] = e.aim([1, 0]);
          const L = e.jet;
          gpu.streams.add(c.x, c.y, c.x + dx * L, c.y + dy * L, 8, 15, 1.25, 0.45, 1900);
          gpu.push.add(c.x, c.y, c.x + dx * L, c.y + dy * L, 30, 0.2, dx * 700, dy * 700);
          // Fine spray hangs where it ends.
          const x = c.x + dx * (L - 20);
          const y = c.y + dy * (L - 20);
          gpu.feed.add(x, y, x - dx * 60, y - dy * 60, 40, 0, 0, 0, -1, 0, 0, 3);
          return;
        }
        const [dx, dy] = e.aim([0, 1]);
        const L = 185 * Math.min(1.8, far);
        gpu.streams.add(c.x, c.y, c.x + dx * L, c.y + dy * L, 5.5, 26 * far, 1.8, 0.85, 620 * far);
        gpu.push.add(
          c.x,
          c.y,
          c.x + dx * L * 0.8,
          c.y + dy * L * 0.8,
          26 * far,
          0.2,
          dx * 420,
          dy * 420,
        );
        return;
      }
      case "ice": {
        if (!held) return;
        const [dx, dy] = e.aim([0, 1]);
        const L = 95 * Math.min(1.8, far);
        gpu.push.add(
          from.x,
          from.y,
          c.x + dx * L,
          c.y + dy * L,
          24 * far,
          0.45,
          dx * 620,
          dy * 620,
        );
        gpu.feed.add(
          c.x,
          c.y,
          c.x + dx * L * 0.7,
          c.y + dy * L * 0.7,
          17 * far,
          0,
          0,
          0,
          -7,
          0,
          0,
          3.4,
        );
        return;
      }
      case "wind": {
        const [dx, dy] = e.aim([0, 0]);
        if (!held) return;
        const L = 270 * Math.min(1.8, far);
        const still = !dx && !dy;
        const v = 1500 * far;
        gpu.push.add(
          c.x - dx * 40,
          c.y - dy * 40,
          c.x + dx * L,
          c.y + dy * L,
          70 * far,
          0.3,
          dx * v,
          dy * v,
          0,
          0,
          0,
          0,
          still ? 900 : 120,
          0,
        );
        // Air cannot be seen: only the little it carries.
        gpu.feed.add(
          c.x,
          c.y,
          c.x + dx * L * 0.4,
          c.y + dy * L * 0.4,
          40 * far,
          0,
          0,
          0,
          -0.05,
          0,
          0.6,
          3.2,
        );
        return;
      }
      case "void": {
        if (e.open < 0.3) return;
        const r = 90 + 150 * e.open;
        const k = Math.min(0.5, dt * 14 * e.open);
        const round = Math.max(560, 560 + 390 * e.spun, e.drenched > 0.3 ? 900 : 0);
        gpu.push.add(c.x, c.y, c.x, c.y, r, k, 0, 0, 0, 0, 0, 0, -760 * e.open, round * e.open);
        const core = coreOf(e.open);
        if (e.rimed > 0.05 || e.drenched > 0.3)
          for (let j = 0; j < 10; j++) {
            const a = (j * TAU) / 10 + time;
            const x = c.x + core * 2.55 * Math.cos(a),
              y = c.y + core * 2.55 * Math.sin(a);
            gpu.feed.add(
              x,
              y,
              x,
              y,
              core * 0.8,
              0,
              0,
              0,
              -1.2 * e.rimed,
              0,
              0,
              e.drenched > 0.3 ? 0.3 : 0,
            );
          }
        return;
      }
      default:
        return;
    }
  }

  private bit(b: Bit, dt: number) {
    const { gpu } = this;
    const { x, y, vx, vy } = b;
    const u = b.age / b.life;
    const streak = (
      time: number,
      r: number,
      kind: number,
      strength: number,
      red: number,
      green: number,
      blue: number,
      hot = 0,
    ) =>
      gpu.bits.add(
        x,
        y,
        x - vx * time,
        y - vy * time,
        r,
        kind,
        b.seed + b.age * b.turn,
        strength,
        red,
        green,
        blue,
        hot,
      );
    if (b.orbit === "water" && b.trail && b.trail.length >= 4) {
      const t = b.trail,
        r = 3 * Math.sqrt(Math.hypot(x - this.e.pointer.x, y - this.e.pointer.y) / 160);
      for (let i = 2; i < t.length; i += 2)
        gpu.streams.add(
          t[i - 2]!,
          t[i - 1]!,
          t[i]!,
          t[i + 1]!,
          r,
          r * 0.88,
          (0.95 * i) / t.length,
          0.15,
          220,
        );
      return;
    }
    if (b.orbit === "dust") {
      const d = Math.hypot(x - this.e.pointer.x, y - this.e.pointer.y);
      const a = clamp((1 - u) * 4) * clamp(b.age * 8) * (x < this.e.pointer.x ? 0.86 : 0.34);
      streak(SHUTTER * clamp(190 / d, 1, 3), b.size * 0.66, 2, a, 0.85, 0.77, 0.64);
      return;
    }
    if (b.orbit === "ice") {
      const a = x < this.e.pointer.x ? 1 : 0.4;
      if (Math.hypot(x - this.e.pointer.x, y - this.e.pointer.y) < 3 * coreOf(this.e.open))
        streak(SHUTTER * 1.5, 0.8, 0, a * 0.6, 0.64, 0.84, 1);
      streak(0, b.size, 3, a * clamp((1 - u) * 4), 0.82, 0.9, 1);
      return;
    }
    if (b.orbit === "spray") streak(0.017, 0.75, 1, 0.65 * (1 - u), 0.84, 0.93, 1);
    switch (b.kind) {
      case Kind.Flame: {
        if (b.turn === THROWN || b.turn === UNSEEN) return;
        // A lump of burning gas: it carries the air with it and burns as it goes.
        const k = (1 - u) * Math.min(1, b.age * 30 + 0.3);
        const r = b.size * 0.55;
        const bx = x - vx * dt;
        const by = y - vy * dt;
        gpu.push.add(bx, by, x, y, r * 1.2, 0.3 * k, vx, vy);
        const fuel = 4.2 * k * Math.min(1, b.size / 14);
        gpu.feed.add(bx, by, x, y, r, 0, 0, 0, fuel * 0.5, fuel, 0.15 * k, 0);
        return;
      }
      case Kind.Smoke:
        if (b.age < 0.35) gpu.feed.add(x, y, x, y, b.size * 0.9, 0, 0, 0, 0, 0, 1.6, 0);
        return;
      case Kind.Steam:
        if (b.age < 0.35) gpu.feed.add(x, y, x, y, b.size * 0.8, 0, 0, 0, 0, 0, 0, 2.6);
        return;
      case Kind.Mist:
        if (b.age < 0.3) gpu.feed.add(x, y, x, y, b.size, 0, 0, 0, -0.2, 0, 0, 1.7);
        return;
      case Kind.Fog:
        if (b.age < 0.4) {
          gpu.push.add(x, y, x, y, b.size, 0.15, vx, vy);
          gpu.feed.add(x, y, x, y, b.size * 0.8, 0, 0, 0, -1.6, 0, 0, 1.5);
        }
        return;
      case Kind.Spark:
      case Kind.Zap: {
        // Glowing metal and char, cooling from yellow-white to red as it flies.
        const c0 = (1 - u) ** 1.2;
        streak(
          SHUTTER * 1.2,
          0.5 + b.size * 0.16,
          0,
          (0.35 + 1.1 * c0) * Math.min(1, (1 - u) * 4),
          1,
          0.3 + 0.45 * c0,
          0.05 + 0.4 * c0 * c0,
          0.9 * c0,
        );
        return;
      }
      case Kind.Drop: {
        const d = b.dirt * 0.5;
        const { time, r, fade } = this.e.dropShape(b);
        streak(
          time,
          r,
          1,
          (b.turn === RUNS ? 0.9 : 0.85) * fade,
          0.84 - d * 0.5,
          0.9 - d * 0.75,
          0.96 - d,
        );
        return;
      }
      case Kind.Splash:
        streak(SHUTTER * 0.6, 0.35 + b.size * 0.55, 1, 0.8 * (1 - u), 0.84, 0.9, 0.96);
        return;
      case Kind.Bead: {
        const [dx, dy] = this.e.beadTail(b);
        if (b.size > 0)
          gpu.bits.add(
            x,
            y,
            x - dx,
            y - dy,
            b.size,
            1,
            0,
            0.9 * clamp(b.size / 0.6),
            0.84,
            0.9,
            0.96,
          );
        return;
      }
      case Kind.Hang: {
        const { lip, r, half, foot, tail, neck } = this.e.pendant(b);
        const a = 0.9 * clamp(b.size / 0.6);
        if (foot)
          gpu.bits.add(
            x,
            lip - 0.56 * r,
            x,
            lip - 0.78 * r,
            0.6 * r,
            1,
            0,
            a * foot,
            0.84,
            0.9,
            0.96,
          );
        if (b.turn === 2 && neck > 0)
          gpu.bits.add(x, lip - 0.2 * r, x, y, neck, 1, 0, a, 0.84, 0.9, 0.96);
        gpu.bits.add(x + half, y, x - half, tail, r, 1, 0, a, 0.84, 0.9, 0.96);
        return;
      }
      case Kind.Frost: {
        // Snow: matte grains, some nearer the eye than others.
        const near = 0.5 + 0.5 * Math.sin(b.seed * 12.7);
        streak(
          SHUTTER * 0.7,
          0.45 + b.size * (0.28 + 0.3 * near * near),
          2,
          (0.45 + 0.4 * near) * Math.min(1, (1 - u) * 4) * Math.min(1, b.age * 20),
          0.8,
          0.85,
          0.91,
        );
        return;
      }
      case Kind.Shard:
        streak(
          0,
          b.size * (b.plate ? 0.78 : 1.15),
          3,
          Math.min(1, (1 - u) * 3),
          0.8,
          0.88,
          0.96,
          b.plate ? 1 : 0,
        );
        return;
      case Kind.Ash: {
        if (u < 0.2) streak(SHUTTER, 0.9, 0, 0.8 * (1 - u * 5), 1, 0.4, 0.08, 0.2);
        streak(0, b.size * 0.85, 5, 0.85 * Math.min(1, (1 - u) * 3), 0.2, 0.19, 0.18, b.seed % 1);
        return;
      }
      case Kind.Return: {
        // Cold ash at first, catching light again as it gets back.
        streak(0, b.size * 0.85, 5, 0.85 * Math.min(1, u * 4), 0.2, 0.19, 0.18, b.seed % 1);
        if (u > 0.6) streak(SHUTTER, 0.8, 0, (u - 0.6) * 2.2, 1, 0.42, 0.1, 0.3);
        return;
      }
      case Kind.Dust:
        streak(SHUTTER * 1.4, 0.35 + b.size * 0.35, 2, 0.6 * (1 - u), 0.58, 0.55, 0.5);
        return;
      case Kind.Swirl: {
        const a = 0.5 * Math.sin(Math.PI * Math.min(1, u * 1.2));
        streak(SHUTTER * 1.6, 0.25 + b.size * 0.22, 0, a, 1, 0.66, 0.38, 0.35);
        return;
      }
      case Kind.Air:
        // The fine stuff a wind carries, too fast to see as anything but a faint line.
        streak(SHUTTER * 3.4, 0.5, 2, 0.26 * Math.sin(Math.PI * u), 0.72, 0.74, 0.76);
        return;
      case Kind.Mote:
        streak(SHUTTER, 0.3 + b.size * 0.16, 0, 0.4 * Math.sin(Math.PI * u), 1, 0.86, 0.66, 0.2);
        return;
      case Kind.Glint:
        // A facet catching the lamp for an instant.
        streak(0, 0.8, 0, 0.55 * Math.sin(Math.PI * u) ** 3, 0.85, 0.93, 1, 0.5);
        return;
      case Kind.Burst: {
        if (b.life > 0.5) return;
        const k = (1 - u) ** 3;
        gpu.bits.add(x, y, x, y, b.size * 0.13, 0, 0, 1.1 * k, 0.55, 0.66, 1, 1);
        return;
      }
      default:
        return;
    }
  }

  private shots(dt: number) {
    const { e, gpu } = this;
    for (const s of e.shots) {
      const far = Math.min(1.6, Math.sqrt(s.m)) * Math.sqrt(s.size);
      const speed = Math.hypot(s.vx, s.vy) || 1;
      const ux = s.vx / speed;
      const uy = s.vy / speed;
      const bx = s.x - s.vx * dt;
      const by = s.y - s.vy * dt;
      switch (s.power) {
        case "fire":
          gpu.push.add(bx, by, s.x, s.y, 24 * far, 0.5, s.vx * 0.45, s.vy * 0.45);
          gpu.feed.add(bx, by, s.x, s.y, 17 * far, 0, 0, 0, 7, 11, 0.6, 0);
          gpu.bits.add(s.x, s.y, bx, by, 9 * far, 0, 0, 0.9, 1, 0.55, 0.16, 0.8);
          break;
        case "water":
          // A lump of water, stretched and shaking as it flies, with bits coming off it.
          for (let i = 0; i < 5; i++) {
            const back = i * 9 * far;
            const r = (15 - i * 2.4) * far;
            const off = Math.sin(e.time * 31 + i * 1.9) * i * 1.6;
            const x = s.x - ux * back - uy * off;
            const y = s.y - uy * back + ux * off;
            gpu.streams.add(x, y, x - ux * 6, y - uy * 6, r, r, -(1.2 - i * 0.2), 0);
          }
          gpu.push.add(bx, by, s.x, s.y, 26, 0.4, s.vx * 0.3, s.vy * 0.3);
          break;
        case "ice":
          // A long splinter, point first.
          gpu.bits.add(
            s.x - ux * 46 * far,
            s.y - uy * 46 * far,
            s.x + ux * 16 * far,
            s.y + uy * 16 * far,
            7.5 * far,
            4,
            3,
            1.4,
            0.84,
            0.91,
            0.98,
          );
          gpu.push.add(bx, by, s.x, s.y, 22, 0.3, s.vx * 0.2, s.vy * 0.2);
          gpu.feed.add(bx - ux * 30, by - uy * 30, s.x, s.y, 14 * far, 0, 0, 0, -6, 0, 0, 5);
          break;
        case "wind":
          gpu.push.add(bx, by, s.x, s.y, 60 * far, 0.6, s.vx, s.vy, 0, 0, 0, 0, 0, 700);
          gpu.feed.add(bx, by, s.x, s.y, 30 * far, 0, 0, 0, -0.1, 0, 0.5, 1.6);
          break;
        case "void": {
          const core = 8 * far;
          const r = core * 5;
          gpu.holes.add(s.x - r, s.y - r, r * 2, r * 2, core, -0.3, 1.3, clamp(e.current));
          gpu.push.add(bx, by, s.x, s.y, 90, 0.4, s.vx * 0.2, s.vy * 0.2, 0, 0, 0, 0, -600, 400);
          break;
        }
        default:
          break;
      }
    }
  }

  /** Light from every straight piece of the channel, and the light it throws on the window. */
  private bolt(b: Bolt) {
    const { e, gpu } = this;
    const v = exposure(b);
    if (v < 0.004) return;
    const p = b.path;
    const x0 = p[0]!;
    const y0 = p[1]!;
    const ex = p[p.length - 2]! - x0;
    const ey = p[p.length - 1]! - y0;
    // Fastened to the cursor, the whole channel swings round its far end.
    let re = 1;
    let im = 0;
    let ox = x0;
    let oy = y0;
    const c = e.pointer;
    if (b.tied && c.down && e.power === "lightning" && c.x > -1e4) {
      const tx = x0 + ex - c.x;
      const ty = y0 + ey - c.y;
      const d = ex * ex + ey * ey;
      if (d > 100) {
        const r1 = (tx * ex + ty * ey) / d;
        const i1 = (ty * ex - tx * ey) / d;
        if (r1 > 0.2 && Math.hypot(r1, i1) < 2.2) {
          re = r1;
          im = i1;
          ox = c.x;
          oy = c.y;
        }
      }
    }
    const reach = b.retract ? 1 - b.age / b.life : b.lead > 0 ? Math.min(1, b.age / b.lead) : 1;
    const after = b.age > b.lead;
    const strength = Math.min(1.5, 0.12 + b.width * 0.3);
    const line = (pts: number[], light: number, upto: number, wide: number, taper: boolean) => {
      const n = pts.length / 2 - 1;
      const last = Math.min(n, Math.ceil(n * upto));
      let px = 0;
      let py = 0;
      for (let i = 0; i <= last; i++) {
        const lx = pts[i * 2]! - x0;
        const ly = pts[i * 2 + 1]! - y0;
        const qx = ox + lx * re - ly * im;
        const qy = oy + lx * im + ly * re;
        if (i) {
          // Dying, it breaks into beads: bends and kinks stay hot longest.
          const s = Math.sin(i * 12.9898 + b.seed) * 43758.5453;
          const bead = v < 0.3 ? 0.35 + 1.3 * (s - Math.floor(s)) : 1;
          const a = light * bead * (taper ? (1 - (i - 1) / n) ** 0.6 : 1);
          if (a > 0.002) gpu.arcs.add(px, py, qx, qy, a, wide, 0.9, 0, 1, 1, 1);
        }
        px = qx;
        py = qy;
      }
    };
    line(p, strength * v, reach, b.width > 1.2 ? 150 : 46, false);
    // The side branches only carry the first stroke.
    const first = after ? Math.exp(-(b.age - b.lead) * (b.lead ? 20 : 9)) : 0.6;
    if (first > 0.03)
      for (const f of b.forks) {
        if (f.from > reach) continue;
        const grown = Math.min(1, (reach - f.from) / Math.max(0.05, 1 - f.from));
        const light = f.light * strength * Math.min(v, after ? first : 0.04);
        if (light > 0.003) line(f.path, light, grown, f.light > 0.2 ? 60 : 30, true);
      }
    if (b.retract || b.width <= 1.2 || !after) return;
    // At most three real flashes a second reach the rest of the window (flashOnce), the rest is faint.
    const lit = v * (0.1 + 0.9 * Math.min(1, e.flash)) * Math.min(1.4, b.width / 3);
    if (lit < 0.01) return;
    const n = p.length / 2 - 1;
    const step = Math.max(1, Math.floor(n / 8));
    for (let i = 0; i < n; i += step) {
      const j = Math.min(n, i + step);
      const at = (k: number) => {
        const lx = p[k * 2]! - x0;
        const ly = p[k * 2 + 1]! - y0;
        return [ox + lx * re - ly * im, oy + lx * im + ly * re] as const;
      };
      const [ax, ay] = at(i);
      const [bx, by] = at(j);
      gpu.glows.add(ax, ay, bx, by, lit * 1.1, 360, 34, 0, 0.62, 0.74, 1);
    }
  }

  /** What an awakening does to the air and the window as a whole. */
  private act(dt: number) {
    const { e, gpu } = this;
    const c = e.pointer;
    // Waking: the air, and whatever is in it, is drawn in towards the hand.
    if (e.rise >= 0 && c.x > -1e4) {
      const r = e.rise;
      gpu.push.add(c.x, c.y, c.x, c.y, 160, 0.25 * r, 0, 0, 0, 0, 0, 0, -700 * r, 380 * r);
      if (e.power === "fire")
        gpu.feed.add(c.x, c.y, c.x, c.y, 16 + 10 * r, 0, 0, 0, 10 * r, 22 * r, 0, 0);
      else if (e.power === "ice" || e.power === "water")
        gpu.feed.add(c.x, c.y, c.x, c.y, 34, 0, 0, 0, e.power === "ice" ? -4 * r : 0, 0, 0, 4 * r);
    } else if (e.woke < 0.14 && c.x > -1e4)
      gpu.push.add(c.x, c.y, c.x, c.y, 240, 0.6, 0, 0, 0, 0, 0, 0, 2200, 0);
    if (!e.ult) return;
    const t = e.ultT;
    const { x, y } = e.ultAt;
    switch (e.ult) {
      case "fire": {
        // A wall of flame goes out all round.
        if (t > 0.7) return;
        const u = Math.min(1, t / 0.55);
        const r = 380 * (1 - (1 - u) ** 3);
        const n = 30;
        // The same fuel over a longer and longer edge: thin at first, or the middle burns out to white.
        const k = (1 - t / 0.8) * Math.min(1, 0.12 + r / 300);
        for (let i = 0; i < n; i++) {
          const a = ((i + (i % 3) * 0.2) / n) * TAU;
          const b = a + TAU / n;
          const ax = x + Math.cos(a) * r;
          const ay = y + Math.sin(a) * r;
          const bx = x + Math.cos(b) * r;
          const by = y + Math.sin(b) * r;
          const v = 900 * (1 - u) + 120;
          gpu.push.add(ax, ay, bx, by, 34, 0.4, Math.cos(a) * v, Math.sin(a) * v);
          gpu.feed.add(ax, ay, bx, by, 22, 0, 0, 0, 3 * k, 4.2 * k, 0.6, 0);
        }
        return;
      }
      case "water": {
        // Rain coming down as one falling curtain, ragged at its foot.
        const top = Math.max(-220, e.floodY - 420);
        const k = t < 1 ? 1 : clamp(1 - (t - 1) / 0.5);
        if (k <= 0 || e.floodY <= top) return;
        const mid = e.w / 2;
        const foot = Math.max(top + 30, e.floodY);
        gpu.streams.add(mid, top, mid + 8, foot, mid + 60, mid + 60, 0.62 * k, 0.95, 1700);
        gpu.push.add(0, e.floodY - 60, e.w, e.floodY - 60, 120, 0.3, 0, 700);
        gpu.feed.add(0, e.floodY, e.w, e.floodY, 60, 0, 0, 0, -0.5, 0, 0, 1.6 * k);
        return;
      }
      case "ice": {
        // Cold rolls out along the ground of the window: a bank of freezing fog, no edge to it.
        if (t > 1.35) return;
        const r = e.ringR;
        const n = 44;
        for (let i = 0; i < n; i++) {
          const a = ((i + 0.4 * Math.sin(i * 3.7)) / n) * TAU;
          const ax = x + Math.cos(a) * r;
          const ay = y + Math.sin(a) * r;
          if (ax < -80 || ay < -80 || ax > e.w + 80 || ay > e.h + 80) continue;
          const wide = 34 + 16 * Math.sin(i * 5.3);
          gpu.push.add(ax, ay, ax, ay, wide * 1.4, 0.35, Math.cos(a) * 620, Math.sin(a) * 620);
          gpu.feed.add(ax, ay, ax, ay, wide, 0, 0, 0, -3, 0, 0, 3);
        }
        return;
      }
      case "wind": {
        const k = Math.min(1, t / 0.3) * clamp(1 - (t - 1.6) / 0.8);
        const hx = c.x > -1e4 ? c.x : x;
        const hy = c.x > -1e4 ? c.y : y;
        gpu.push.add(hx, hy, hx, hy, 420, 0.2 * k, 0, 0, 0, 0, 0, 0, -160, 1500 * k);
        for (let i = 0; i < 5; i++) {
          const a = t * 4 + (i / 5) * TAU;
          const r = 130 + i * 42;
          const px = hx + Math.cos(a) * r;
          const py = hy + Math.sin(a) * r;
          gpu.feed.add(px, py, px, py, 46, 0, 0, 0, -0.2, 0, 1.6 * k, 1.6 * k);
        }
        return;
      }
      case "void": {
        // Going off: a short hard flash of hot gas, and everything thrown outwards.
        const u = t - 1.9;
        if (u < 0 || u > 0.35) return;
        const k = 1 - u / 0.35;
        gpu.push.add(x, y, x, y, 120 + 700 * u, 0.75, 0, 0, 0, 0, 0, 0, 3600 * k, 300);
        gpu.feed.add(x, y, x, y, 34 + 150 * u, 0, 0, 0, 13 * k * k, 9 * k, 4 * k, 0);
        return;
      }
      default:
        void dt;
    }
  }
}
