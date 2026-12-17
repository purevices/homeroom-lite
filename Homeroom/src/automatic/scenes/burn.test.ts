import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CELL, Scorch } from "./burn";
import { PowerEngine } from "./PowerEngine";

vi.mock("../audio/sounds", () => ({ powerSound: {} }));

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
    engine["scan"](0, 940, 1240);
    expect(label).toHaveBeenCalledOnce();
    width = 200;
    engine["scan"](2100, 940, 1240);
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
