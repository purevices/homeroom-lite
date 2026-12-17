import type { PowerKind } from "../scenes/powers";
import type { Clip } from "./clips";

// Every sound is a handful of real recordings thrown together at the moment it plays:
// a contact, a body under it, and loose crackle after it. Nothing here is a pitched note.
export type UiCue = "tap" | "step" | "on" | "off" | "open" | "theme";
type Stage = "hit" | "cast" | "ready" | "rise" | "land";
export type Cue = UiCue | PowerKind | `${PowerKind}-${Stage}`;
export type Layer = {
  clip: Clip;
  /** Seconds after the sound starts. */
  at: number;
  gain: number;
  rate: number;
  /** A little left or right of the sound itself. */
  pan: number;
};

type Matter = {
  /** The first contact. */
  strike: Clip;
  /** Crackle, loud and small. */
  grain: Clip;
  fine: Clip;
  body: Clip;
  bodyRate: number;
  /** How loud the body sits under the rest. */
  weight: number;
  /** What a full hit breaks with, on top of the strike. */
  crash: Clip;
  bed: Clip;
  bedGain: number;
  /** Crackles a second while held: at first, and fully charged. */
  rush: [number, number];
};

export const matter: Record<PowerKind, Matter> = {
  fire: {
    strike: "match",
    grain: "pop",
    fine: "snap",
    body: "flame",
    bodyRate: 1,
    weight: 0.34,
    crash: "pop",
    bed: "fire-bed",
    bedGain: 0.8,
    rush: [9, 30],
  },
  lightning: {
    strike: "arc",
    grain: "zap",
    fine: "snap",
    body: "thunder",
    bodyRate: 1.1,
    weight: 0.6,
    crash: "arc",
    bed: "lightning-bed",
    bedGain: 0.42,
    rush: [7, 24],
  },
  water: {
    strike: "splash",
    grain: "drop",
    fine: "drip",
    body: "splash",
    bodyRate: 0.62,
    weight: 0.6,
    crash: "splash",
    bed: "water-bed",
    bedGain: 1,
    rush: [4, 13],
  },
  ice: {
    strike: "ice",
    grain: "ice",
    fine: "shard",
    body: "lake",
    bodyRate: 0.8,
    weight: 0.5,
    crash: "ice",
    bed: "ice-bed",
    bedGain: 0.3,
    rush: [8, 26],
  },
  wind: {
    strike: "gust",
    grain: "crunch",
    fine: "grit",
    body: "gust",
    bodyRate: 0.7,
    weight: 0.75,
    crash: "crunch",
    bed: "wind-bed",
    bedGain: 1,
    rush: [2, 11],
  },
  void: {
    strike: "deep",
    grain: "dust",
    fine: "dust",
    body: "pull",
    bodyRate: 0.8,
    weight: 0.7,
    crash: "thunder",
    bed: "void-bed",
    bedGain: 0.6,
    rush: [10, 34],
  },
  rewind: {
    strike: "button",
    grain: "back",
    fine: "tick",
    body: "zip",
    bodyRate: 1,
    weight: 0.8,
    crash: "button",
    bed: "rewind-bed",
    bedGain: 0.55,
    rush: [5, 18],
  },
};

type Random = () => number;
const between = (random: Random, low: number, high: number) => low + (high - low) * random();

/** Mostly faint, now and then a loud one: that unevenness is what makes it crackle. */
export function loudness(random: Random) {
  return Math.min(1, 0.13 * (1 - random()) ** -0.72);
}

/** Bursts with gaps between them, not an even patter. `when` bends where they gather, 0..1. */
function crackle(
  random: Random,
  { grain, fine }: Pick<Matter, "grain" | "fine">,
  count: number,
  from: number,
  length: number,
  gain: number,
  when = (u: number) => u * u,
): Layer[] {
  const layers: Layer[] = [];
  let t = 0;
  for (let i = 0; i < count; i++) {
    if (!i || random() > 0.42) t = when(random()) * length;
    else t = Math.min(length, t + between(random, 0.006, 0.038));
    const loud = loudness(random);
    layers.push({
      clip: loud > 0.3 ? grain : fine,
      at: from + t,
      gain: gain * (loud > 0.3 ? loud : loud * 1.9),
      rate: between(random, 0.82, 1.2),
      pan: between(random, -0.45, 0.45),
    });
  }
  return layers;
}

/** The crackles for the next slice of a hold. They come in little runs. */
export function holdCrackle(power: PowerKind, seconds: number, charge: number, random: Random) {
  const m = matter[power];
  const [slow, fast] = m.rush;
  // Runs average 1.7 crackles.
  if (random() > ((slow + (fast - slow) * charge) * seconds) / 1.7) return [];
  return crackle(random, m, 1 + Math.floor(random() ** 2 * 3.4), 0, 0.09, 0.85);
}

export function compose(cue: Cue, random: Random = Math.random): Layer[] {
  const one = (clip: Clip, gain: number, at = 0, rate = 1, pan = 0): Layer => ({
    clip,
    at,
    gain: gain * between(random, 0.88, 1.06),
    rate: rate * between(random, 0.95, 1.05),
    pan,
  });
  const wood = { grain: "pop", fine: "snap" } as const;
  switch (cue) {
    case "tap":
      // Down, then the key coming back up.
      return [
        one("toggle", 0.8),
        one("key", 0.85, 0.002, 0.82),
        one("snap", 0.5, between(random, 0.008, 0.02)),
        one("tick", 0.4, between(random, 0.055, 0.08), 1.1),
      ];
    case "step":
      return [one("tick", 0.9), one("key", 0.3, 0.002, 1.2), one("snap", 0.35, 0.005)];
    case "on":
      return [
        one("key", 0.6, 0, 0.9),
        one("toggle", 0.95, 0.045, 1.08),
        ...crackle(random, wood, 3, 0.05, 0.07, 0.45),
      ];
    case "off":
      return [
        one("toggle", 0.75, 0, 0.88),
        one("key", 0.85, 0.042, 0.74),
        one("snap", 0.3, 0.05, 0.8),
      ];
    case "open":
      return [
        one("tick", 0.5),
        one("paper", 0.85, 0.006),
        ...crackle(random, wood, 4, 0.02, 0.16, 0.4),
      ];
    case "theme":
      return [
        one("paper", 0.9),
        one("paper", 0.6, 0.11, 1.15),
        ...crackle(random, wood, 8, 0.03, 0.26, 0.6, (u) => u),
        one("key", 0.8, 0.27, 0.85),
        one("toggle", 0.7, 0.285),
      ];
  }

  const [power, stage] = cue.split("-") as [PowerKind, Stage | undefined];
  const m = matter[power];
  switch (stage) {
    case undefined:
      return [
        one(m.strike, 0.85),
        one(m.grain, 0.55, 0.004, 0.9),
        ...crackle(random, m, 9, 0.03, 0.42, 0.75),
      ];
    case "hit":
      return [
        one(m.grain, 0.9),
        one(m.strike, 0.4, 0.004, 1.15),
        ...crackle(random, m, 9, 0.01, 0.36, 0.8),
      ];
    case "cast":
      return [
        one(m.fine, 0.8, 0, 1.1),
        one(m.body, m.weight * 0.6, 0, m.bodyRate * 1.5),
        ...crackle(random, m, 6, 0.01, 0.22, 0.6, (u) => u),
      ];
    case "ready":
      return [
        one(m.grain, 1, 0, 1.12),
        one(m.fine, 0.7, 0.028, 1.2, -0.3),
        one(m.fine, 0.5, 0.061, 1.3, 0.3),
      ];
    case "rise":
      // Scattered at first, then closing up into one continuous tear.
      return [
        one(m.body, m.weight * 0.7, 0.1, m.bodyRate * 0.8),
        ...crackle(random, m, 34, 0, 0.88, 0.85, (u) => u ** 0.5).map((layer) => ({
          ...layer,
          gain: layer.gain * (0.25 + 0.75 * (layer.at / 0.88)),
        })),
      ];
    case "land":
      return [
        one(m.crash, 1, 0, 0.92),
        one(m.strike, 0.85, 0.006, 0.8),
        one(m.crash, 0.7, 0.024, 0.68, -0.25),
        one(m.body, m.weight * 1.1, 0.012, m.bodyRate * 0.85),
        one("deep", power === "void" ? 0.2 : 0.5, 0.004),
        ...crackle(random, m, 24, 0.04, 1.05, 0.9),
      ];
  }
}
