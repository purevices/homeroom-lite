import { describe, expect, it } from "vitest";
import type { PowerKind } from "../scenes/powers";
import { Bank } from "./bank";
import { clips, type Clip } from "./clips";
import { statSync } from "node:fs";
import { join } from "node:path";
import {
  AMBIENT_MOST,
  attention,
  compose,
  fireAmbience,
  holdCrackle,
  loudness,
  looseCrackle,
  matter,
  type Cue,
  type FireFx,
} from "./recipes";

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

  it.each([
    "ball",
    "thunder",
    "freeze",
    "static",
    "maelstrom",
    "halo",
    "collapse",
    "spall",
    "recall",
    "giveback",
    "vortex",
  ] as const)("layers recorded clips for %s", (name) => {
    const layers = compose(`combo-${name}`);
    expect(layers.length).toBeGreaterThanOrEqual(3);
    for (const l of layers) {
      expect(clips[l.clip].length).toBeGreaterThan(0);
      expect(l.at).toBeGreaterThanOrEqual(0);
      expect(l.at).toBeLessThan(1.71);
      expect(l.rate).toBeGreaterThan(0);
      expect(l.gain).toBeGreaterThan(0);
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

describe("fire", () => {
  const fx: FireFx[] = [
    "throw",
    "out",
    "steam",
    "sizzle",
    "shock",
    "snuff",
    "whirl",
    "pop",
    "burn",
  ];
  it.each(fx)("fire-%s is made of real takes and starts soon", (name) => {
    for (let i = 0; i < 40; i++) {
      const layers = compose(`fire-${name}`);
      expect(layers.length).toBeGreaterThan(0);
      for (const l of layers) {
        expect(clips[l.clip].length).toBeGreaterThan(1);
        expect(l.gain).toBeGreaterThan(0);
        expect(l.gain).toBeLessThan(1.8);
        expect(Math.abs(l.pan)).toBeLessThanOrEqual(0.45);
        expect(l.at).toBeLessThan(1.71);
        expect(l.rate).toBeGreaterThan(0);
      }
    }
  });

  it("never speeds up the whoosh or puts thunder under a fireball", () => {
    for (const cue of ["fire-cast", "fire-throw", "fire-land", "combo-ball"] as const)
      for (let i = 0; i < 40; i++)
        for (const l of compose(cue)) {
          expect(l.clip).not.toBe("deep");
          if (l.clip === "whoosh") expect(l.rate).toBeLessThanOrEqual(1.05);
        }
  });

  it("is silent with nothing burning, and grows with the fire", () => {
    const none = fireAmbience(0, 0, 0);
    expect(none.bed + none.embers + none.crackles + none.ticks).toBe(0);
    const some = fireAmbience(3, 0.2, 0);
    const more = fireAmbience(8, 0.6, 0);
    expect(more.bed).toBeGreaterThan(some.bed);
    expect(more.embers).toBeGreaterThan(some.embers);
    expect(more.crackles).toBeGreaterThan(some.crackles);
  });

  it("stays well under a hold, and fades once nobody is using fire", () => {
    const full = fireAmbience(100, 100, 0);
    // A hold plays two beds at 0.8 x 0.7 each.
    expect(full.bed).toBeLessThanOrEqual(AMBIENT_MOST * 0.8 * 0.7);
    expect(attention(2)).toBe(1);
    expect(attention(15)).toBeLessThanOrEqual(0.35);
    expect(attention(70)).toBe(0);
    expect(fireAmbience(10, 1, 15).bed).toBeLessThan(fireAmbience(10, 1, 1).bed * 0.36);
  });

  it("throws off loose crackle in small runs", () => {
    for (let i = 0; i < 100; i++) {
      const run = looseCrackle(Math.random, 0.5);
      expect(run.length).toBeGreaterThanOrEqual(1);
      expect(run.length).toBeLessThanOrEqual(4);
    }
  });

  it("keeps the bank small enough to load quickly", () => {
    expect(statSync(join(process.cwd(), "src/automatic/audio/bank.mp3")).size).toBeLessThanOrEqual(
      2_500_000,
    );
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
