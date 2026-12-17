import { describe, expect, it } from "vitest";
import type { PowerKind } from "../scenes/powers";
import { RATE, renderCue, type Cue } from "./foley";

const powers: PowerKind[] = ["fire", "lightning", "water", "ice", "rewind", "wind", "void"];
const cues: Cue[] = [
  "tap",
  "step",
  "on",
  "off",
  "open",
  "theme",
  "cast",
  "ready",
  "rise",
  "land",
  ...powers,
];

describe("sound bank", () => {
  it.each(cues)("%s has a quiet attack and tail and leaves headroom for other layers", (cue) => {
    const pcm = renderCue(cue);
    const peak = pcm.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    expect(peak).toBeGreaterThan(0.18);
    expect(peak).toBeLessThan(0.56);
    expect(Math.abs(pcm[0]!)).toBeLessThan(0.001);
    expect(pcm.at(-1)).toBeCloseTo(0);
    expect(pcm.length).toBeLessThan(RATE);
  });

  it.each(powers)("%s can be held without a gap or a sharp loop seam", (power) => {
    const pcm = renderCue(power, true);
    expect(pcm.length).toBeGreaterThan(2 * RATE);
    expect(Math.abs(pcm[0]! - pcm.at(-1)!)).toBeLessThan(0.05);
    const frames = RATE / 10;
    for (let i = 0; i + frames <= pcm.length; i += frames) {
      const section = pcm.subarray(i, i + frames);
      const rms = Math.sqrt(section.reduce((sum, v) => sum + v * v, 0) / frames);
      expect(rms).toBeGreaterThan(0.005);
      expect(rms).toBeLessThan(0.21);
    }
  });
});
