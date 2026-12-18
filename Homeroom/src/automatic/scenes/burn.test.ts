import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CELL, Scorch } from "./burn";
import { PowerPaint } from "./PowerPaint";
import type { PowerGpu } from "./PowerGpu";
import { Kind, PowerEngine, RUNS } from "./PowerEngine";
import { ambientFor } from "./particles";
import { windThreshold } from "./powers";

vi.mock("../audio/sounds", () => ({
  powerSound: {
    combo: vi.fn(),
    charge: vi.fn(),
    ready: vi.fn(),
    strike: vi.fn(),
    launch: vi.fn(),
    impact: vi.fn(),
    fire: vi.fn(),
    fireScene: vi.fn(),
  },
}));

beforeEach(() => {
  // Lite runs in Node. Inspect the pixels before the browser scales and blurs the grid.
  vi.stubGlobal("document", {
    createElement: () => ({ getContext: () => null }),
    querySelectorAll: () => [],
  });
  vi.stubGlobal(
    "ImageData",
    class {
      data: Uint8ClampedArray;
      constructor(width: number, height: number) {
        this.data = new Uint8ClampedArray(width * height * 4);
      }
    },
  );
  // A repeatable grain, with every hot cell catching on the first step.
  vi.spyOn(Math, "random").mockReturnValue(0);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function burnThrough(s: Scorch) {
  s.heat(s.width / 2, s.height / 2, 1000, 3);
  s.step(1.5);
  expect(s.char).toBeCloseTo(1);
  s.paint(1.5);
  return s["sootData"].data.filter((_, i) => i % 4 === 3);
}

describe("fire residue", () => {
  it("darkens past a partial burn into opaque, uneven plates with paler cracks", () => {
    const s = new Scorch(172, 108);
    s.heat(86, 54, 1000, 3);
    s.step(0.35);
    s.paint(0.35);
    const partial = s["sootData"].data[3]!;
    const alpha = burnThrough(s);
    expect(partial).toBeGreaterThan(0);
    expect(alpha[0]!).toBeGreaterThan(partial + 30);
    expect(Math.min(...alpha) / 255).toBeCloseTo(0.82);
    expect(Math.max(...alpha) / 255).toBeCloseTo(0.96);
    const red = s["sootData"].data.filter((_, i) => i % 4 === 0);
    expect(Math.min(...red)).toBeLessThan(10);
    expect(Math.max(...red)).toBeGreaterThan(35);
  });

  it("blackens picture edges but keeps gaps in the middle and leaves out pale cracks", () => {
    const s = new Scorch(112, 64, true, 10);
    const alpha = burnThrough(s);
    expect(Math.min(...alpha.slice(0, s.cols)) / 255).toBeCloseTo(0.94);
    expect(Math.max(...alpha) / 255).toBeCloseTo(0.94);
    expect(Math.min(...alpha) / 255).toBeCloseTo(0.5);
    const red = s["sootData"].data.filter((_, i) => i % 4 === 0);
    expect(Math.max(...red)).toBeLessThan(20);
  });

  it("protects text and icons at their new positions when a resize replaces the grid", () => {
    let width = 120;
    const rect = (x: number, y: number, w: number, h: number) =>
      ({ left: x, top: y, right: x + w, bottom: y + h, width: w, height: h }) as DOMRect;
    const box = () => rect(100, 70, width, 64);
    const icon = { getBoundingClientRect: () => rect(100 + width / 2 - 8, 78, 16, 16) };
    const label = vi.fn(() => [rect(100 + width - 40, 110, 32, 16)]);
    vi.stubGlobal("getComputedStyle", () => ({ borderTopLeftRadius: "18px" }));
    vi.stubGlobal("NodeFilter", { SHOW_TEXT: 4 });
    Object.assign(document, {
      createTreeWalker: () => ({ nextNode: vi.fn().mockReturnValueOnce(true) }),
      createRange: () => ({ selectNodeContents: vi.fn(), getClientRects: label }),
    });
    const el = {
      isConnected: true,
      style: { filter: "" },
      get offsetWidth() {
        return width;
      },
      offsetHeight: 64,
      getBoundingClientRect: box,
      querySelector: () => null,
      querySelectorAll: () => [icon],
    } as unknown as HTMLElement;
    const engine = new PowerEngine();
    const burn = engine["burnOf"](el, box());
    const check = () => {
      const alpha = burnThrough(burn.s);
      const at = (x: number, y: number) => alpha[(y / CELL) * burn.s.cols + x / CELL]!;
      expect(at(width - 24, 48) / 255).toBeCloseTo(0.47);
      expect(at(width / 2, 16) / 255).toBeCloseTo(0.47);
      expect(at(12, 32) / 255).toBeGreaterThan(0.8);
    };
    check();
    engine["scan"](1240, 940);
    expect(label).toHaveBeenCalledOnce();
    width = 200;
    engine["surfaces"].invalidate();
    engine["scan"](1240, 940);
    expect(burn.s.width).toBe(width);
    check();
    engine.clear();
  });

  it("sears dry cells at once, while water and ice shield theirs", () => {
    const dry = new Scorch(120, 64);
    const wet = new Scorch(120, 64);
    const iced = new Scorch(120, 64);
    wet.soak(60, 32, 1000, 1);
    iced["ice"].fill(0.5);
    for (const s of [dry, wet, iced]) s.sear(60, 32, 30, 1);
    const at = (s: Scorch) => s["fuel"][(32 / CELL) * s.cols + 60 / CELL]!;
    expect(at(dry)).toBeLessThan(0.2);
    expect(at(wet)).toBe(1);
    expect(at(iced)).toBe(1);
  });
});

describe("the pointer", () => {
  it("keeps separate lightning taps between paints and their original positions", () => {
    vi.mocked(Math.random).mockReturnValue(0.47);
    const e = new PowerEngine();
    e.power = "lightning";
    e.beginPress(114, 79, 100);
    e.endPress(114, 79, 103);
    e.beginPress(170, 110, 105);
    e.endPress(170, 110, 108);
    e.track(200, 200, 110);
    e.step(1 / 60, 940, 660, 116);
    expect(e["landing"]).toHaveLength(2);
    expect(e.bolts.filter((b) => b.lead > 0).map((b) => b.path.slice(0, 2))).toEqual([
      [114, 79],
      [170, 110],
    ]);
    e.step(1 / 60, 940, 660, 132);
    expect(e["landing"]).toHaveLength(2);
  });

  it("never duplicates a strike that already started, or fires a cancelled tap", () => {
    vi.mocked(Math.random).mockReturnValue(0.47);
    const e = new PowerEngine();
    e.power = "lightning";
    e.beginPress(48, 35, 220);
    e.step(1 / 60, 940, 660, 233);
    e.endPress(48, 35, 240);
    e.step(1 / 60, 940, 660, 250);
    expect(e["landing"]).toHaveLength(1);
    e.beginPress(80, 32, 255);
    e.cancelPress();
    e.endPress(80, 32, 257);
    e.step(1 / 60, 940, 660, 266);
    expect(e.bolts.filter((b) => b.lead > 0)).toHaveLength(1);
  });

  it("preserves flick velocity when the next paint is late", () => {
    const e = new PowerEngine();
    e.power = "fire";
    e.beginPress(100, 140, 250);
    e.track(162, 140, 340);
    e.endPress(225, 140, 355);
    e.track(225, 170, 395);
    e.step(1 / 60, 940, 660, 410);
    expect(e.shots).toHaveLength(1);
    expect(e.shots[0]!.vx).toBeGreaterThan(0);
    expect(e.shots[0]!.vy).toBe(0);
  });
  it("reads its true speed at any event rate, and none once the hand stops", () => {
    for (const gap of [1, 4, 16]) {
      const engine = new PowerEngine();
      let t = 1000;
      for (; t <= 1200; t += gap) engine.track(t - 1000, 50, t);
      t -= gap;
      engine["clock"](t);
      expect(engine.pointer.vx).toBeCloseTo(1000);
      engine["clock"](t + 60);
      expect(engine.pointer.vx).toBe(0);
    }
  });

  it("turns the aim right round when the hand doubles back", () => {
    const engine = new PowerEngine();
    engine.pointer.down = true;
    engine["heading"] = [1, 0];
    engine.pointer.vx = -800;
    for (let i = 0; i < 12; i++) engine["steer"](1 / 60);
    expect(engine["heading"]![0]).toBeLessThan(-0.95);
  });
});

// Three separated controls. The jet points down, so the two side controls
// can only be hit by the second power or material thrown out of the column.
function playground() {
  let seed = 43;
  vi.mocked(Math.random).mockImplementation(
    () => (seed = (seed * 16807) % 2147483647) / 2147483647,
  );
  vi.stubGlobal("getComputedStyle", () => ({ borderTopLeftRadius: "12px" }));
  vi.stubGlobal("NodeFilter", { SHOW_TEXT: 4 });
  const tile = (left: number) =>
    ({
      isConnected: true,
      style: { filter: "" },
      offsetWidth: 120,
      offsetHeight: 120,
      getBoundingClientRect: () => ({
        left,
        right: left + 120,
        width: 120,
        height: 120,
        top: 140,
        bottom: 260,
      }),
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    }) as unknown as HTMLElement;
  const center = tile(200),
    side = tile(344),
    outside = tile(700);
  Object.assign(document, {
    querySelectorAll: () => [center, side, outside],
    createTreeWalker: () => ({ nextNode: () => null }),
    createRange: () => ({}),
  });
  const e = new PowerEngine();
  e.theme = "aurora";
  let now = 1000;
  const frames = (n: number) => {
    for (let i = 0; i < n; i++) e.step(1 / 60, 940, 660, (now += 1000 / 60));
  };
  const pick = (power: PowerEngine["power"]) => e.selectPower(power, now);
  const hold = (power: PowerEngine["power"], n: number) => {
    pick(power);
    e.beginPress(260, 200, now);
    frames(n);
  };
  return {
    e,
    pick,
    hold,
    frames,
    center,
    side,
    outside,
    release: () => e.endPress(260, 200, now),
    mark: (el: HTMLElement) => e.burns.get(el)?.s,
  };
}

it("shares measurements, moves hit boxes on invalidation and keeps cached radii", () => {
  const { e, center } = playground();
  const measure = vi.spyOn(center, "getBoundingClientRect");
  const style = vi.fn(() => ({ borderTopLeftRadius: "12px" }));
  vi.stubGlobal("getComputedStyle", style);
  const surfaces = e["surfaces"];
  const ambient = surfaces.read(940, 660).ambient;
  e["scan"](940, 660);
  expect(e.boxes[0]?.box).toBe(ambient[0]);
  expect(e["under"](260, 200)?.el).toBe(center);
  e["scan"](940, 660);
  expect(measure).toHaveBeenCalledOnce();
  const box = ambient[0]!;
  measure.mockReturnValue({ ...box, left: 20, right: 140 });
  surfaces.invalidate();
  e["scan"](940, 660);
  expect(e["under"](260, 200)).toBeNull();
  expect(e["under"](80, 200)?.el).toBe(center);
  expect(style).toHaveBeenCalledTimes(3);
  e.clear();
});

describe("water on glass", () => {
  function glass() {
    const play = playground();
    const { e, center } = play;
    e["scan"](940, 660);
    const surface = e["burnOf"](center, center.getBoundingClientRect());
    return {
      ...play,
      surface,
      bead: (x: number, y: number, r: number) => {
        e["addBead"](surface, x, y, r, 0);
        return e.bits.at(-1)!;
      },
    };
  }

  it("routes runoff from both curved corners along the straight lip", () => {
    const s = new Scorch(107, 60, false, 18);
    for (let i = 0; i < 80; i++) {
      s.soak(0, 59, 16, 1);
      s.soak(106, 59, 16, 1);
      s.step(1 / 60);
    }
    expect(s.drips.length).toBeGreaterThan(1);
    expect(s.drips.every((d) => d.x >= 18 && d.x <= 89)).toBe(true);
    const { e } = glass();
    expect(e["under"](201, 259)).toBeNull();
    expect(e["under"](212, 260)).not.toBeNull();
  });

  it("pins small beads, conserves merged volume, then speeds up downhill", () => {
    const { e, bead, frames } = glass();
    const small = bead(228, 180, 2);
    frames(20);
    expect([small.x, small.y]).toEqual([228, 180]);
    const a = bead(260, 160, 4.8);
    bead(265, 160, 4.8);
    frames(1);
    expect(e["beads"].size).toBe(2);
    expect(a.size ** 3).toBeCloseTo(2 * (4.8 - 0.04 / 60) ** 3);
    expect(a.x).toBeCloseTo(262.5, 0);
    const speed = a.vy;
    frames(6);
    expect(a.vy).toBeGreaterThan(speed);
    expect(a.y).toBeGreaterThan(165);
  });

  it("waits on the lip until fed, then necks, pinches, recoils and falls 100px in 9-11 frames", () => {
    const { e, bead, frames, surface } = glass();
    const b = bead(260, 258, 2);
    frames(90);
    expect(b.kind).toBe(Kind.Hang);
    expect(e.bits.some((q) => q.kind === Kind.Drop)).toBe(false);
    for (let i = 0; i < 19; i++) e["gather"](surface, 264, 0);
    expect(e["hangs"].size).toBe(1);
    frames(1);
    expect(b.turn).toBe(2);
    const start = e.pendant(b).neck;
    frames(6);
    expect(e.pendant(b).neck).toBeLessThan(start / 2);
    const radius = b.size;
    frames(2);
    const drip = e.bits.find((q) => q.kind === Kind.Drop)!;
    expect(drip.turn).toBe(RUNS);
    expect(drip.size / radius).toBeCloseTo(Math.cbrt(0.85));
    expect(b.size / radius).toBeCloseTo(Math.cbrt(0.15));
    const y = drip.y;
    frames(8);
    expect(drip.y - y).toBeLessThan(100);
    frames(3);
    expect(drip.y - y).toBeGreaterThan(100);
  });

  it("sweeps long steps for hits and never splashes at a drip's mid-air expiry", () => {
    const { e } = glass();
    const drip = { kind: Kind.Drop, turn: RUNS, x: 250, y: 125, vx: 0, vy: 2300, life: 3, size: 4 };
    e["emit"](drip);
    e["move"](0.05, 660, false);
    const hit = e.bits.find((b) => b.kind === Kind.Bead)!;
    expect(hit.y).toBeGreaterThanOrEqual(140);
    expect(hit.y).toBeLessThanOrEqual(152);
    expect(hit.size).toBe(4);
    const n = e.bits.length;
    e["emit"]({ ...drip, x: 600, life: 0.01 });
    e["move"](0.02, 660, false);
    expect(e.bits.length).toBe(n);
  });

  it("accelerates fine spray first, keeps the reach and leaves still-air trajectories alone", () => {
    const { e } = glass();
    e.selectPower("wind", 1000);
    Object.assign(e.pointer, { x: 510, y: 180, down: true });
    e["heading"] = [1, 0];
    e["blowing"] = true;
    const spray = (size: number, x = 530) =>
      e["emit"]({ kind: Kind.Drop, x, y: 180, vx: 0, vy: 0, size, life: 2 })!;
    const fine = spray(1),
      heavy = spray(4),
      outside = spray(2, 730);
    fine.seed = heavy.seed = 50;
    e["move"](1 / 60, 660, true);
    expect(fine.vx).toBeGreaterThan(heavy.vx);
    expect(heavy.vx).toBeGreaterThan(0);
    expect(outside.vx).toBe(0);
    expect(outside.vy).toBeCloseTo(760 / 60);
    e["blowing"] = false;
    const before = fine.vx;
    for (let i = 0; i < 30; i++) e["move"](1 / 60, 660, false);
    expect(fine.vx).toBeLessThan(before * 0.05);
  });

  it("only strips a bead when the gust overcomes retention, keeping its sideways velocity", () => {
    const { e, bead, frames } = glass();
    vi.spyOn(e as unknown as { windAt: () => number[] }, "windAt").mockReturnValue([500, 0]);
    e["blowing"] = true;
    const tiny = bead(290, 200, 1.4);
    const large = bead(316, 200, 4);
    e["move"](1 / 60, 660, true);
    expect(tiny.x).toBe(290);
    expect(large.kind).toBe(Kind.Drop);
    expect(large.vx).toBeCloseTo(0.25 * (500 - windThreshold(large.size)));
    frames(1);
    expect(large.x).toBeGreaterThan(320);
  });

  it("bends Storm rain in depth order and relaxes the gust after it passes", () => {
    const sim = ambientFor("storm", [1, 1, 1]);
    const streak = (depth: number) => ({
      x: 300,
      y: 300,
      speed: 1000,
      vx: 420,
      depth,
      len: 20,
      alpha: 0.1,
    });
    const far = streak(0.2),
      near = streak(1);
    Object.assign(sim, { streaks: [far, near] });
    sim.touch({ kind: "wind", x: 300, y: 300, vx: 900, vy: 0, reach: 180, strength: 1 }, 1 / 60);
    sim.step(1 / 60, 0, 1200, 2000);
    expect(far.vx).toBeGreaterThan(near.vx);
    expect(near.vx).toBeGreaterThan(420);
    for (let i = 0; i < 30; i++) sim.step(1 / 60, 0, 1200, 2000);
    expect(Reflect.get(sim, "gusts")).toHaveLength(0);
  });

  it("lets the heavier glass drop respond without teleporting either drop", () => {
    const sim = ambientFor("rain", [1, 1, 1]);
    const drop = (x: number, r: number) => ({ x, y: 300, r, wx: 0, wy: 0, hold: 1 });
    const tiny = drop(295, 1),
      large = drop(305, 6);
    Object.assign(sim, { items: [tiny, large] });
    sim.touch({ kind: "wind", x: 300, y: 300, vx: 500, vy: 0, reach: 180, strength: 1 }, 1 / 60);
    expect(tiny.wx).toBe(0);
    expect(tiny.hold).toBe(1);
    expect(large.x).toBe(305);
    expect(large.wx).toBeGreaterThan(0);
    expect(large.hold).toBe(0);
  });

  it("moves film downwind without lifting it and sheds drops from the downwind side", () => {
    const s = new Scorch(80, 84, false, 10);
    const middle = 10 * s.cols + 10;
    s["wet"][middle] = 1;
    s.damp = 0.1;
    s.blow(42, 42, 100, 0.01, 900, -900);
    s.step(1 / 60);
    const wet = s["wet"];
    const mass = wet.reduce((a, b) => a + b, 0);
    expect(wet.reduce((a, b, i) => a + b * (i % s.cols), 0) / mass).toBeGreaterThan(10);
    expect(wet.slice(0, middle).some((w) => w > 0)).toBe(false);
    for (let i = 0; i < 120; i++) {
      s.soak(78, 42, 12, 1);
      s.blow(70, 42, 100, 0.01, 900, 0);
      s.step(1 / 60);
    }
    expect(s.drips.some((d) => d.side === 1 && d.ux > 0)).toBe(true);
    expect(s.drips.some((d) => d.side === -1)).toBe(false);
  });
});

describe("power combinations", () => {
  it("charges the closest of overlapping steam clouds once and catches a crossing sky bolt", () => {
    const { e, pick, frames } = playground();
    pick("lightning");
    frames(1);
    e["cloudAdd"](204, 75, 3);
    e["cloudAdd"](310, 75, 3);
    e.altFire(260, 255);
    frames(9);
    expect(e.combos.thunder).toBe(1);
    expect(e["traces"].clouds.filter((c) => c.storm)).toHaveLength(1);
  });

  it("stops the fast freeze at a dry channel even when more water lies beyond", () => {
    const s = new Scorch(160, 80);
    s.soak(35, 40, 30, 1);
    s.soak(125, 40, 30, 1);
    s.flashFreeze(35, 40, 1, 0, true);
    expect(s.iceDepth(35, 40, 10)).toBeGreaterThan(0.8);
    expect(s.iceDepth(125, 40, 10)).toBe(0);
    expect(s.wetAt(125, 40)).toBeGreaterThan(0.8);
  });

  it("keeps shot aim after a switch, then clears traces when switched off", () => {
    const { e, pick, frames } = playground();
    pick("wind");
    frames(1);
    e["heading"] = [1, 0];
    e.altFire(260, 200);
    pick("water");
    e["heading"] = [0, -1];
    frames(8);
    expect(e["traces"].gust.dx).toBe(1);
    expect(e.drift.x).toBeGreaterThan(0);
    pick(null);
    frames(2);
    expect(e.drift).toEqual({ x: 0, y: 0 });
    expect(e["traces"].gust.t).toBeLessThan(-100);
  });

  it("moves steam and smoke with an upward gust and sends screen coordinates to the GPU", () => {
    const { e, pick, frames } = playground();
    pick("wind");
    e["heading"] = [0, -1];
    e.beginPress(260, 200, 1000);
    frames(16);
    e["cloudAdd"](580, 300, 2);
    const bit = e["emit"]({ kind: Kind.Smoke, x: 580, y: 300, vx: 0, vy: 0, size: 10, life: 1 })!;
    frames(1);
    expect(bit.vy).toBeLessThan(-50 / 60);
    expect(e["traces"].clouds[0]!.y).toBeLessThan(300 - 25 / 60);
    e.bits = [];
    e.cancelPress();
    pick("rewind");
    e.paused = true;
    const render = vi.fn();
    const paint = new PowerPaint(e, { render, glows: { count: 0 } } as unknown as PowerGpu);
    paint.draw({} as CanvasRenderingContext2D, 1 / 60, 1);
    const wind = render.mock.calls[0]![1].wind;
    expect(wind[1]).toBeLessThan(0);
    expect(wind[1]).toBe(e.drift.y);
  });

  it("recalls the original bolts newest first with at least .34 s between replays", () => {
    const { e, pick, frames, center, mark } = playground();
    pick("lightning");
    frames(1);
    for (const x of [260, 390, 260]) {
      e.altFire(x, 200);
      frames(11);
    }
    const paths = e["traces"].strikes.map((s) => s.bolt.path).reverse();
    expect(paths).toHaveLength(3);
    const before = mark(center)!.char;
    pick("rewind");
    e.altFire(300, 200);
    const seen: number[] = [];
    for (let i = 0; i < 70; i++) {
      frames(1);
      for (const b of e.bolts)
        if (b.retract && b.age < 0.025) {
          expect(b.path).toBe(paths[seen.length]);
          seen.push(e.time);
        }
    }
    expect(seen).toHaveLength(3);
    expect(seen[1]! - seen[0]!).toBeGreaterThanOrEqual(0.34);
    expect(seen[2]! - seen[1]!).toBeGreaterThanOrEqual(0.34);
    expect(e["traces"].strikes).toHaveLength(0);
    expect(mark(center)?.char ?? 0).toBeLessThan(before);
  });

  it("returns only the newest swallowed card under a held brush every .6 seconds", () => {
    const { e, hold, frames, center, side } = playground();
    for (const el of [center, side]) {
      Object.assign(el, { setAttribute: vi.fn(), removeAttribute: vi.fn(), animate: vi.fn() });
      Object.assign(el.style, {
        getPropertyValue: () => "",
        removeProperty: vi.fn(),
        setProperty: vi.fn(),
      });
      e["take"](el);
      e["swallowed"](el, 260, 200);
    }
    hold("rewind", 34);
    expect(e["gone"].size).toBe(2);
    frames(4);
    expect(e.combos.giveback).toBe(1);
    expect(e["gone"].size).toBe(1);
    expect(e["gone"].has(center)).toBe(true);
    expect(side.animate).toHaveBeenCalledOnce();
    frames(38);
    expect(e["gone"].size).toBe(0);
  });

  it("winds dust into a vortex only over a recent gust", () => {
    const { e, hold, pick, frames } = playground();
    hold("wind", 12);
    hold("void", 44);
    expect(e.combos.vortex).toBe(1);
    expect(e.spun).toBeGreaterThan(0.75);
    expect(e.bits.some((b) => b.orbit === "dust")).toBe(true);
    pick("ice");
    e.cancelPress();
    frames(245);
    hold("void", 24);
    expect(e.spun).toBe(0);
    expect(e.combos.vortex).toBe(1);
  });

  it("shares one sliding three-event budget across discharges, clouds and impacts", () => {
    const { e, hold, frames, pick } = playground();
    hold("fire", 24);
    hold("lightning", 9);
    hold("water", 85);
    hold("ice", 8);
    hold("wind", 24);
    pick("lightning");
    const times = new Set<number>();
    for (let i = 0; i < 180; i++) {
      if (i % 12 === 0) {
        e["cloudAdd"](260, 190, 2);
        e.altFire(260, 200);
      }
      frames(1);
      e["localLight"](260, 200, 130, 0.55, 0.5);
      for (const t of e["flashes"]) times.add(t);
    }
    expect(times.size).toBeGreaterThan(5);
    for (const t of times)
      expect([...times].filter((x) => x >= t && x < t + 1).length).toBeLessThanOrEqual(3);
    e.calm = true;
    expect(e["lightOnce"](1e5, 1)).toBe(false);
  });

  it("applies calm reactions in place without moving or lighting the scene", () => {
    const { e, hold, pick, frames, center, mark } = playground();
    e.calm = true;
    hold("fire", 24);
    hold("lightning", 9);
    expect(e.combos.ball).toBe(1);
    expect(e.orbs).toHaveLength(0);
    e["cloudAdd"](260, 180, 3);
    e.altFire(260, 200);
    frames(10);
    expect(e.combos.thunder).toBeGreaterThan(0);
    expect(e.bits.some((b) => b.rain)).toBe(false);
    expect(e.lights).toHaveLength(0);
    expect(e["flashes"]).toHaveLength(0);
    pick("rewind");
    frames(1);
    expect(e["traces"].strikes).toHaveLength(0);
    expect(e.bolts.some((b) => b.retract)).toBe(false);
    hold("water", 96);
    hold("ice", 2);
    expect(mark(center)!.icy).toBeGreaterThan(0.05);
    expect(e.bits.some((b) => b.locked)).toBe(false);
    hold("void", 45);
    expect(e.bits.some((b) => b.orbit)).toBe(false);
  });

  it("drains liquid without counting its own spray as fresh water", () => {
    const { e, hold, mark, center } = playground();
    hold("water", 78);
    const before = mark(center)!.damp;
    hold("void", 60);
    expect(e.combos.maelstrom).toBe(1);
    expect(mark(center)!.damp).toBeLessThan(before);
  });

  it("strips an icy card into orbit and respects the shard cap", () => {
    const { e, hold, center, mark } = playground();
    hold("ice", 114);
    const before = mark(center)!.icy;
    hold("void", 46);
    expect(e.combos.halo).toBe(1);
    expect(mark(center)!.icy).toBeLessThan(before);
    const shards = e.bits.filter((b) => b.orbit === "ice" && b.kind === Kind.Shard);
    expect(shards.length).toBeGreaterThan(0);
    expect(shards.length).toBeLessThanOrEqual(120);
  });

  it.each([0, 1])("collapses a live whirl after %i intervening frames", (gap) => {
    const { e, hold, release, frames, pick } = playground();
    hold("fire", 24);
    release();
    frames(gap);
    hold("wind", 45);
    expect(e.whirl).not.toBeNull();
    release();
    frames(gap);
    hold("void", 75);
    expect(e.combos.collapse).toBe(1);
    expect(e.fed).toBeGreaterThan(1.2);
    expect(e.whirl).toBeNull();
    pick(null);
    expect(e["traces"].gust.t).toBeLessThan(-100);
  });

  it.each([0, 1])("spalls a frozen water sheet onto the next tile after %i frames", (gap) => {
    const { e, hold, release, frames, side, mark } = playground();
    hold("water", 95);
    release();
    frames(gap);
    hold("ice", 58);
    expect(e.combos.freeze).toBe(1);
    release();
    frames(gap);
    e["heading"] = [1, 0];
    hold("wind", 0);
    release();
    frames(3);
    expect(e.combos.spall).toBe(1);
    expect(e.bits.some((b) => b.plate)).toBe(true);
    frames(24);
    expect(mark(side)?.["snow"].some((n) => n > 0)).toBe(true);
  });

  it("carries ball lightning off a burning tile and sears the next one", () => {
    const { e, hold, pick, frames, side, mark } = playground();
    hold("fire", 24);
    e.cancelPress();
    pick("lightning");
    e.altFire(260, 200);
    frames(10);
    expect(e.orbs).toHaveLength(1);
    expect(e.combos.ball).toBe(1);
    pick("ice");
    frames(58);
    expect(mark(side)?.char).toBeGreaterThan(0);
    pick("rewind");
    expect(e.orbs).toHaveLength(0);
  });

  it.each([0, 1])(
    "charges steam and rains onto a lower card after %i frames between powers",
    (gap) => {
      const { e, hold, pick, release, frames, side, mark } = playground();
      side.getBoundingClientRect = () =>
        ({
          ...e.boxes[0]?.box,
          left: 200,
          right: 320,
          top: 300,
          bottom: 420,
          width: 120,
          height: 120,
        }) as DOMRect;
      hold("fire", 24);
      release();
      frames(gap);
      hold("water", 15);
      release();
      frames(gap);
      expect(e["traces"].clouds.length).toBeGreaterThan(0);
      pick("lightning");
      e.altFire(260, 200);
      frames(18);
      expect(e.combos.thunder).toBeGreaterThan(0);
      expect(e["crawls"].some((c) => c.box.top === 300)).toBe(true);
      const before = mark(side)?.damp ?? 0;
      frames(52);
      expect(mark(side)!.damp).toBeGreaterThan(before);
      pick(null);
      expect(e["traces"].strikes).toHaveLength(0);
      expect(e["traces"].clouds).toHaveLength(0);
    },
  );

  it("locks airborne drops and propagates flash freeze only through touching wet tiles", () => {
    const { e, hold, center, side, outside, frames, mark } = playground();
    const rect = side.getBoundingClientRect();
    side.getBoundingClientRect = () => ({ ...rect, left: 332, right: 452 }) as DOMRect;
    outside.getBoundingClientRect = () => ({ ...rect, left: 464, right: 584 }) as DOMRect;
    hold("water", 1);
    for (const el of [center, side])
      e["burnOf"](el, el.getBoundingClientRect()).s.soak(60, 60, 200, 1);
    frames(3);
    const bit = e["emit"]({ kind: Kind.Drop, x: 260, y: 200, vx: 0, vy: 10, size: 3, life: 0.12 })!;
    hold("ice", 15);
    expect(e.combos.freeze).toBe(1);
    expect(bit.kind).toBe(Kind.Frost);
    expect(mark(side)!.icy).toBeGreaterThan(0.04);
    expect(mark(outside)?.icy ?? 0).toBe(0);
    frames(17);
    expect(bit.kind).toBe(Kind.Shard);
  });

  it("carries fresh charge through air trails and lets it expire after five seconds", () => {
    const { e, hold, frames } = playground();
    hold("lightning", 8);
    e["heading"] = [1, 0];
    hold("wind", 85);
    expect(e.combos.static).toBe(1);
    expect(e["crawls"].length).toBeGreaterThan(0);
    expect(e.drift.x).toBeGreaterThan(90);
    frames(300);
    expect(e["crawls"]).toHaveLength(0);
  });

  it("keeps a held press across switches, restarts charge, and cancels on off", () => {
    const { e, hold, pick, frames } = playground();
    hold("fire", 30);
    pick("wind");
    frames(1);
    expect(e.pointer.down).toBe(true);
    expect(e["heldT"]).toBeLessThan(0.03);
    pick(null);
    frames(1);
    expect(e.pointer.down).toBe(false);
    expect(e.whirl).toBeNull();
  });

  it("throws fire that lights a neighbouring tile and stops on rewind", () => {
    const { e, hold, pick, frames, side, outside, mark } = playground();
    hold("fire", 24);
    expect(mark(side)).toBeUndefined();
    pick("wind");
    frames(10);
    expect(e.shots.some((s) => s.cinderLife)).toBe(true);
    frames(16);
    expect(mark(side)?.hottest).toBeGreaterThan(0.5);
    expect(mark(side)?.char).toBeGreaterThan(0);
    expect(mark(outside)).toBeUndefined();
    pick("rewind");
    expect(e.shots.some((s) => s.cinderLife)).toBe(false);
  });

  it("quenches the hot spot under the cursor with visible steam", () => {
    const { e, hold, pick, frames, center, mark } = playground();
    hold("fire", 22);
    pick("water");
    frames(13);
    expect(e.bits.some((b) => b.kind === Kind.Steam)).toBe(true);
    expect(mark(center)?.heatAt(60, 60)).toBeLessThan(0.3);
  });

  it("cracks a glowing surface with ice", () => {
    const { hold, pick, frames, center, mark } = playground();
    hold("fire", 22);
    pick("ice");
    frames(14);
    expect(mark(center)?.cracked).toBeGreaterThan(0);
  });

  it("freezes the jet quickly, then deposits snow on a second tile only with wind", () => {
    const { hold, pick, frames, center, side, outside, mark } = playground();
    hold("ice", 22);
    expect(mark(center)?.["ice"].some((v) => v > 0.1)).toBe(true);
    expect(mark(side)).toBeUndefined();
    pick("wind");
    frames(42);
    expect(mark(side)?.icy).toBeGreaterThan(0.01);
    expect(mark(outside)).toBeUndefined();
  });

  it("conducts a strike through two soaked controls", () => {
    const { e, hold, pick, frames, center, side, mark } = playground();
    hold("water", 22);
    expect(mark(center)?.conductive).toBe(true);
    const box = side.getBoundingClientRect();
    e["burnOf"](side, box).s.soak(22, 60, 26, 0.8);
    frames(2);
    pick("lightning");
    frames(12);
    expect(mark(side)?.cracked).toBeGreaterThan(0);
    expect(e["crawls"].some((c) => c.box.left === box.left)).toBe(true);
  });

  it("lets a fire-fed void burn a previously clean neighbour", () => {
    const { e, hold, pick, frames, side, mark } = playground();
    hold("fire", 24);
    pick("void");
    frames(45);
    expect(e.fed).toBeGreaterThan(0.6);
    expect(mark(side)?.char).toBeGreaterThan(0);
  });

  it.each([0, 1])("keeps lightning through a switch after %i frames and charges Void", (steps) => {
    const { e, hold, release, frames, side, mark } = playground();
    hold("lightning", steps);
    release();
    hold("void", 60);
    expect(e.current).toBeGreaterThan(0.5);
    expect(mark(side)?.cracked).toBeGreaterThan(0);
    expect(new Set(e["crawls"].map((c) => c.box.left)).size).toBe(2);
    expect(e["struck"].t).toBeLessThan(1.3);
    frames(302);
    expect(e.current).toBeLessThan(0.7);
  });
});

describe("surface textures", () => {
  it("keeps ember heat in the GPU texture and cools it faster under water", () => {
    const dry = new Scorch(52, 40),
      wet = new Scorch(52, 40);
    for (const s of [dry, wet]) {
      s.sear(26, 20, 1000, 1);
      s.heat(26, 20, 1000, 2);
      s.step(0.25);
      expect(s.embers).toBeGreaterThan(0.5);
    }
    wet.soak(26, 20, 1000, 2);
    dry.step(0.9);
    wet.step(0.9);
    const texture = (s: Scorch) => {
      const a = new Uint8Array(s.cols * s.rows * 4);
      expect(s.send(a, new Uint8Array(a.length), 1)).toBe(true);
      return a;
    };
    expect(texture(dry)[2]).toBeGreaterThan(texture(wet)[2]!);
    expect(wet.embers).toBeLessThan(dry.embers);
  });

  it("records thermal shock on ice and removes it on rewind", () => {
    const s = new Scorch(48, 32);
    s["ice"].fill(0.6);
    s.heat(24, 16, 100, 1);
    s.step(1 / 60);
    const b = new Uint8Array(s.cols * s.rows * 4),
      a = new Uint8Array(b.length);
    expect(s.send(a, b, 0.1)).toBe(true);
    expect(b[3]).toBeGreaterThan(0);
    expect(s.send(a, b, 0.001)).toBe(false);
    s.rewind(24, 16, 100, 3);
    s.send(a, b, 0.12);
    expect(b[3]).toBe(0);
  });
});
