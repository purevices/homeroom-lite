import { afterEach, expect, it, vi } from "vitest";
import { nextFrame } from "./frames";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("sleeps between idle frames while allowing full-speed work to wake it early", () => {
  let now = 0;
  vi.stubGlobal("document", { hidden: false, hasFocus: () => true });
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const raf = vi.fn<Window["requestAnimationFrame"]>().mockReturnValue(1);
  const timer = vi.fn().mockReturnValue(2);
  const clear = vi.fn();
  vi.stubGlobal("window", { setTimeout: timer, clearTimeout: clear });
  vi.stubGlobal("requestAnimationFrame", raf);
  const refresh = () => {
    now += 1000 / 60;
    raf.mock.calls.at(-1)![0](now);
  };
  // Let the scheduler measure the screen first.
  for (let i = 0; i < 25; i++) {
    nextFrame(() => {});
    refresh();
  }
  const idle = vi.fn();
  const active = vi.fn();
  nextFrame(idle, now + 1000 / 30);
  expect(timer).toHaveBeenCalledOnce();
  expect(raf).toHaveBeenCalledTimes(25);
  nextFrame(active);
  expect(clear).toHaveBeenCalledWith(2);
  refresh();
  expect(active).toHaveBeenCalledOnce();
  expect(idle).not.toHaveBeenCalled();
  refresh();
  expect(idle).toHaveBeenCalledOnce();
});
