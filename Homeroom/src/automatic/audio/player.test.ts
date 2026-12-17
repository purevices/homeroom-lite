import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Player } from "./player";

// The webview supplies these nodes. Track routing and lifetime without an output device.
function device() {
  const param = () => ({ value: 1, setTargetAtTime: vi.fn() });
  function node() {
    return {
      connect: (dest: unknown) => dest,
      disconnect: vi.fn(),
      gain: param(),
      pan: param(),
      playbackRate: param(),
      start: vi.fn(),
      stop: vi.fn(),
      context: { currentTime: 0 },
    };
  }
  const ctx = {
    state: "running",
    currentTime: 0,
    createDynamicsCompressor: () => ({
      ...node(),
      threshold: param(),
      knee: param(),
      ratio: param(),
      attack: param(),
      release: param(),
    }),
    createGain: node,
    createStereoPanner: node,
    createBufferSource: node,
    createBuffer: vi.fn(() => ({ duration: 0.4, copyToChannel: vi.fn() })),
    close: vi.fn(async () => {}),
    suspend: vi.fn(async () => {
      ctx.state = "suspended";
    }),
    resume: vi.fn(async () => {
      ctx.state = "running";
    }),
  };
  const create = vi.fn(function () {
    return ctx;
  });
  vi.stubGlobal("AudioContext", create);
  return { ctx, create };
}

beforeEach(() => {
  // Lite runs the dashboard tests in Node. The main edition supplies a DOM.
  if (typeof window === "undefined") {
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("document", { hidden: false });
  }
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("dashboard sound", () => {
  it("does not open a device on startup, mute or a background update", () => {
    const { create } = device();
    const p = new Player();
    expect(p.play("ui", "tap", 1)).toBeUndefined();
    p.configure({ enabled: false, ui: 17, powers: 83 });
    p.unlock();
    expect(create).not.toHaveBeenCalled();
    expect(new Player().levels).toEqual({ enabled: false, ui: 17, powers: 83 });
  });

  it("caches samples, isolates the two volumes and fades held sounds on blur", () => {
    const { ctx, create } = device();
    const p = new Player();
    p.unlock();
    const tap = p.play("ui", "tap", 1)!;
    p.play("ui", "tap", 0.7);
    expect(ctx.createBuffer).toHaveBeenCalledTimes(1);
    const hold = p.play("powers", "fire", 0, 1, 0, true)!;
    p.configure({ enabled: true, ui: 0, powers: 30 });
    expect(tap.source.stop).toHaveBeenCalledOnce();
    expect(hold.source.stop).not.toHaveBeenCalled();
    expect(p.play("ui", "tap", 1)).toBeUndefined();
    p.quiet();
    expect(hold.source.stop).toHaveBeenCalledOnce();
    expect(p.play("powers", "fire", 1)).toBeUndefined();
    p.close();
    expect(create).toHaveBeenCalledOnce();
    expect(ctx.close).toHaveBeenCalledOnce();
  });

  it("sleeps after inactivity, wakes on input and caps bursts without cutting the loop", () => {
    vi.useFakeTimers();
    const { ctx } = device();
    const p = new Player();
    p.unlock();
    vi.advanceTimersByTime(6000);
    expect(ctx.suspend).toHaveBeenCalledOnce();
    p.unlock();
    expect(ctx.resume).toHaveBeenCalledOnce();
    const hold = p.play("powers", "ice", 0, 1, 0, true)!;
    const first = p.play("powers", "land", 0.5)!;
    for (let i = 0; i < 9; i++) p.play("powers", "land", 0.5);
    expect(hold.source.stop).not.toHaveBeenCalled();
    expect(first.source.stop).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(6000);
    expect(ctx.suspend).toHaveBeenCalledOnce();
    p.close();
  });

  it("handles damaged preferences and unavailable audio without interrupting the app", () => {
    localStorage.setItem("homeroom.automatic.sound.v1", '{"ui":200,"powers":-4}');
    expect(new Player().levels).toEqual({ enabled: true, ui: 100, powers: 0 });
    localStorage.setItem("homeroom.automatic.sound.v1", "{");
    vi.stubGlobal("AudioContext", undefined);
    const p = new Player();
    p.unlock();
    expect(p.levels).toEqual({ enabled: true, ui: 40, powers: 45 });
    expect(p.play("ui", "tap", 1)).toBeUndefined();
    vi.stubGlobal("localStorage", undefined);
    p.configure({ enabled: true, ui: 0, powers: 9 });
    expect(p.levels.powers).toBe(9);
  });
});
