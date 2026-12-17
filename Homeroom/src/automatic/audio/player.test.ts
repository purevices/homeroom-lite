import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Player } from "./player";
import { compose } from "./recipes";

/** A player whose recordings are already decoded. */
function loaded() {
  const p = new Player();
  const samples = new Float32Array(8000);
  samples[1000] = 0.9;
  p.bank.use({ sampleRate: 44100, getChannelData: () => samples } as unknown as AudioBuffer);
  return p;
}

// The webview supplies these nodes. Track routing and lifetime without an output device.
function device() {
  const param = () => ({ value: 1, setTargetAtTime: vi.fn() });
  const ctx = {} as Record<string, unknown> & { state: string };
  function node() {
    return {
      connect: (dest: unknown) => dest,
      disconnect: vi.fn(),
      gain: param(),
      pan: param(),
      playbackRate: param(),
      start: vi.fn(),
      stop: vi.fn(),
      context: ctx,
    };
  }
  Object.assign(ctx, {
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
    close: vi.fn(async () => {}),
    suspend: vi.fn(async () => {
      ctx.state = "suspended";
    }),
    resume: vi.fn(async () => {
      ctx.state = "running";
    }),
  });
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

  it("stays silent until the recordings are ready", () => {
    device();
    const p = new Player();
    vi.spyOn(p.bank, "load").mockResolvedValue();
    p.unlock();
    expect(p.bank.load).toHaveBeenCalled();
    expect(p.play("ui", "tap", 1)).toBeUndefined();
    p.close();
  });

  it("isolates the two volumes and fades held sounds on blur", () => {
    const { ctx, create } = device();
    const p = loaded();
    p.unlock();
    const tap = p.play("ui", "tap", 1)!;
    const [press] = tap.sources;
    expect(tap.sources.size).toBeGreaterThan(2);
    const hold = p.hold("fire", 0)!;
    const [bed] = hold.sources;
    p.configure({ enabled: true, ui: 0, powers: 30 });
    expect(press!.stop).toHaveBeenCalledOnce();
    expect(bed!.stop).not.toHaveBeenCalled();
    expect(p.play("ui", "tap", 1)).toBeUndefined();
    p.quiet();
    expect(bed!.stop).toHaveBeenCalledOnce();
    expect(p.play("powers", "fire", 1)).toBeUndefined();
    p.close();
    expect(create).toHaveBeenCalledOnce();
    expect(ctx["close"]).toHaveBeenCalledOnce();
  });

  it("frees a sound only when its last crackle has ended", () => {
    device();
    const p = loaded();
    p.unlock();
    const burst = p.play("powers", "fire-land", 1)!;
    const all = [...burst.sources];
    for (const source of all.slice(1)) source.onended!(new Event("ended"));
    expect(burst.gain.disconnect).not.toHaveBeenCalled();
    all[0]!.onended!(new Event("ended"));
    expect(burst.gain.disconnect).toHaveBeenCalledOnce();
    p.close();
  });

  it("sleeps after inactivity, wakes on input and caps bursts without cutting the hold", () => {
    vi.useFakeTimers();
    const { ctx } = device();
    const p = loaded();
    p.unlock();
    vi.advanceTimersByTime(6000);
    expect(ctx["suspend"]).toHaveBeenCalledOnce();
    p.unlock();
    expect(ctx["resume"]).toHaveBeenCalledOnce();
    ctx.state = "running";
    const hold = p.hold("ice", 0)!;
    const [bed] = hold.sources;
    const first = p.play("powers", "ice-land", 0.5)!;
    const [crack] = first.sources;
    for (let i = 0; i < 9; i++) p.play("powers", "ice-land", 0.5);
    expect(bed!.stop).not.toHaveBeenCalled();
    expect(crack!.stop).toHaveBeenCalledOnce();
    for (let i = 0; i < 80; i++) p.add(hold, compose("ice"));
    expect(hold.sources.size).toBeLessThanOrEqual(36);
    vi.advanceTimersByTime(6000);
    expect(ctx["suspend"]).toHaveBeenCalledOnce();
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
