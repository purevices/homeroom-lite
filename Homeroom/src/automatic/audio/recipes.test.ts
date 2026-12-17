import { describe, expect, it } from "vitest";
import type { PowerKind } from "../scenes/powers";
import { Bank } from "./bank";
import { clips, type Clip } from "./clips";
import { compose, holdCrackle, loudness, matter, type Cue } from "./recipes";

const powers = Object.keys(matter) as PowerKind[];
const stages = ["", "-hit", "-cast", "-ready", "-rise", "-land"] as const;
const cues: Cue[] = [
  ...(["tap", "step", "on", "off", "open", "theme"] as const),
  ...powers.flatMap((p) => stages.map((s): Cue => `${p}${s}`)),
];

describe("sound recipes", () => {
  it.each(cues)("%s starts at once, from real takes, and is over soon", (cue) => {
    for (let i = 0; i < 40; i++) {
      const layers = compose(cue);
      for (const l of layers) {
        expect(clips[l.clip].length).toBeGreaterThan(1);
        expect(l.gain).toBeGreaterThan(0);
        expect(l.gain).toBeLessThan(1.8);
        expect(Math.abs(l.pan)).toBeLessThanOrEqual(0.45);
        expect(l.at).toBeLessThan(1.15);
      }
      if (!cue.endsWith("-rise")) expect(Math.min(...layers.map((l) => l.at))).toBe(0);
    }
  });

  it("never plays the same thing twice", () => {
    expect(JSON.stringify(compose("fire"))).not.toBe(JSON.stringify(compose("fire")));
  });

  it("crackles unevenly: mostly faint, with a few loud snaps", () => {
    const levels = Array.from({ length: 4000 }, () => loudness(Math.random)).sort((a, b) => a - b);
    expect(levels[2000]).toBeLessThan(0.3);
    expect(levels[3960]).toBeGreaterThan(0.9);
  });

  it.each(powers)("%s crackles faster as the hold charges", (power) => {
    const count = (charge: number) => {
      let n = 0;
      for (let i = 0; i < 6000; i++) n += holdCrackle(power, 1 / 60, charge, Math.random).length;
      return n / 100;
    };
    const [slow, fast] = matter[power].rush;
    expect(count(0)).toBeGreaterThan(slow * 0.6);
    expect(count(0)).toBeLessThan(slow * 1.6);
    expect(count(1)).toBeGreaterThan(fast * 0.6);
    expect(count(1)).toBeLessThan(fast * 1.6);
  });
});

describe("sound bank", () => {
  it("keeps every take inside the file, and apart from the next", () => {
    const all = Object.values(clips)
      .flat()
      .sort((a, b) => a[0]! - b[0]!);
    for (let i = 1; i < all.length; i++)
      expect(all[i]![0]).toBeGreaterThan(all[i - 1]![0]! + all[i - 1]![1]! + 1000);
  });

  it("finds the recordings behind a decoder delay and never repeats a take back to back", () => {
    const bank = new Bank();
    const samples = new Float32Array(8000);
    samples[1000 + 1105] = 0.8;
    bank.use({ sampleRate: 44100, getChannelData: () => samples } as unknown as AudioBuffer);
    for (const clip of Object.keys(clips) as Clip[]) {
      const starts = clips[clip].map(([start]) => start);
      let last = NaN;
      for (let i = 0; i < 60; i++) {
        const at = Math.round(bank.draw(clip)!.start * 44100) - 1105;
        expect(starts).toContain(at);
        if (starts.length > 1) expect(at).not.toBe(last);
        last = at;
      }
    }
  });
});
