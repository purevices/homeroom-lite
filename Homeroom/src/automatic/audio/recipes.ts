import type { PowerKind } from "../scenes/powers";
import type { Clip } from "./clips";

// Every sound is a handful of real recordings thrown together at the moment it plays:
// a contact, a body under it, and loose crackle after it. Nothing here is a pitched note.
export type UiCue = "tap" | "step" | "on" | "off" | "open" | "theme";
type Stage = "hit" | "cast" | "ready" | "rise" | "land";
export type Combo =
  | "ball"
  | "thunder"
  | "freeze"
  | "static"
  | "maelstrom"
  | "halo"
  | "collapse"
  | "spall"
  | "recall"
  | "giveback"
  | "vortex";
/** Fire's own moments beyond the shared stages: thrown, let go, steam, a crack in hot ice, blown out. */
export type FireFx =
  "throw" | "out" | "steam" | "sizzle" | "shock" | "snuff" | "whirl" | "pop" | "fly" | "burn";
export type Cue = UiCue | PowerKind | `${PowerKind}-${Stage}` | `combo-${Combo}` | `fire-${FireFx}`;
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
    body: "whoosh",
    bodyRate: 1,
    weight: 0.34,
    crash: "pop",
    bed: "fire-bed",
    bedGain: 0.8,
    rush: [7, 24],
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

/** Fire nobody is holding: how much of it to let through, by how long ago the fire was last used.
 *  Full for a few seconds, then a murmur, then gone, so a burning page never fills a classroom. */
export function attention(since: number) {
  if (since > 60 || since < 0) return since < 0 ? 1 : 0;
  const a = since < 4 ? 1 : 0.25 + 0.75 * Math.exp(-(since - 4) / 5);
  return since > 40 ? a * Math.exp(-(since - 40) / 6) : a;
}

/** The loudest the background fire may get, against a full hold's beds (about -12 dB). */
export const AMBIENT_MOST = 0.25;

/** What the cards still burning and smouldering sound like. burn and ember are the scene's totals. */
export function fireAmbience(burn: number, ember: number, since: number) {
  const k = (v: number) => Math.max(0, Math.min(1, v));
  const b = k(burn / 10);
  const e = k((ember * 14) / 10);
  const a = attention(since);
  return {
    /** Gains for the paper-burning bed and the ember bed. */
    bed: 0.032 * Math.sqrt(b) * a,
    embers: 0.03 * Math.sqrt(e) * a,
    /** Crackles and ember ticks a second, and how loud. */
    crackles: b > 0 ? 0.5 + 6 * b : 0,
    ticks: e > 0 ? 0.3 + 1.2 * e : 0,
    burns: b > 0 ? 0.2 + 1.2 * b : 0,
    level: 0.3 * a,
  };
}

/** One small run of loose crackle, for fire that is burning by itself. */
export function looseCrackle(random: Random, gain: number): Layer[] {
  return crackle(random, matter.fire, 1 + Math.floor(random() ** 2 * 3), 0, 0.09, gain);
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
  const scatter = (clip: Clip, count: number, length: number, gain: number, from = 0) =>
    Array.from({ length: count }, (_, i) =>
      one(
        clip,
        gain * between(random, 0.7, 1),
        from + ((i + random()) * length) / count,
        between(random, 0.86, 1.16),
        between(random, -0.36, 0.36),
      ),
    );
  const wood2 = matter.fire;
  switch (cue) {
    case "fire":
      // A match struck, and the gas behind it catching.
      return [
        one("match", 0.85),
        one("ignite", 0.35, 0.03),
        one("pop", 0.55, 0.004, 0.9),
        ...crackle(random, wood2, 7, 0.03, 0.42, 0.75),
      ];
    case "fire-cast":
      return [
        one("match", 0.7),
        one("ignite", 0.3, 0.05),
        ...crackle(random, wood2, 4, 0.06, 0.25, 0.55, (u) => u),
      ];
    case "fire-throw":
      return [
        one("whoosh", 0.6, 0, between(random, 0.94, 1.0)),
        one("ignite", 0.25),
        ...crackle(random, wood2, 3, 0.02, 0.2, 0.5, (u) => u),
      ];
    case "fire-hit":
      return [
        one("pop", 0.9),
        one("ignite", 0.3, 0.004, 1.15),
        ...crackle(random, wood2, 9, 0.01, 0.36, 0.8),
      ];
    case "fire-land":
      // A big bloom of flame: the whoomph, the roar going up, then it settling.
      return [
        one("ignite", 0.8, 0, 0.88),
        one("match", 0.5, 0.006, 0.8),
        one("pop", 0.7, 0.024, 0.7, -0.25),
        one("surge", 0.4, 0.012),
        one("settle", 0.35, 0.6),
        ...crackle(random, wood2, 20, 0.04, 1, 0.9),
      ];
    case "fire-rise":
      return [
        one("surge", 0.5, 0.1, 0.85),
        ...crackle(random, wood2, 30, 0, 0.88, 0.85, (u) => u ** 0.5).map((layer) => ({
          ...layer,
          gain: layer.gain * (0.25 + 0.75 * (layer.at / 0.88)),
        })),
      ];
    case "fire-out":
      return [
        ...crackle(random, wood2, 2 + Math.floor(random() * 3), 0, 0.5, 0.5, (u) => u),
        one("ember", 0.3, 0.3, between(random, 0.9, 1.2)),
      ];
    case "fire-steam":
      return [
        one("steam", 0.55),
        one("sizzle", 0.3, 0.15),
        ...scatter("sizzle", 2, 0.5, 0.18, 0.35),
      ];
    case "fire-sizzle":
      return [one("sizzle", 0.4), ...scatter("ember", 2, 0.2, 0.22, 0.05)];
    case "fire-shock":
      return [
        one("shard", 0.5),
        one("shard", 0.42, 0.05, 1.1),
        one("shard", 0.36, 0.11, 0.9),
        one("ice", 0.45, 0.01),
        one("sizzle", 0.3, 0.02),
      ];
    case "fire-snuff":
      // A small fire blown out: a breath of air, a last hiss, ticks as it cools.
      return [
        one("gust", 0.28, 0, 1.25),
        one("sizzle", 0.16, 0.03, 0.8),
        one("ember", 0.3, 0.15, between(random, 0.9, 1.2)),
        one("ember", 0.2, 0.3, between(random, 0.9, 1.2)),
      ];
    case "fire-whirl":
      return [one("surge", 0.6), one("gust", 0.4, 0.05), one("whoosh", 0.3, 0.1, 0.85)];
    case "fire-pop":
      return [
        one("pop", 0.7),
        one("ignite", 0.25, 0.005, 1.1),
        ...scatter("snap", 3, 0.1, 0.4, 0.01),
      ];
    case "fire-burn":
      return [one("burn", between(random, 0.25, 0.5))];
    case "fire-fly":
      return [];
    case "combo-ball":
      return [
        one("arc", 0.55),
        one("ignite", 0.3, 0.02),
        ...scatter("zap", 6, 0.4, 0.32),
        one("pop", 0.6, 1.6),
        ...scatter("snap", 3, 0.1, 0.4, 1.6),
      ];
    case "combo-thunder":
      return [
        one("thunder", 0.45, 0, 0.8),
        ...scatter("zap", 5, 0.6, 0.36),
        ...scatter("drip", 8, 1.2, 0.38, 0.28),
        ...scatter("drop", 3, 1.2, 0.35, 0.36),
      ];
    case "combo-freeze":
      return [
        ...Array.from({ length: 6 }, (_, i) => one("ice", 0.4, i * 0.04, 1.1 - i * 0.04)),
        one("crunch", 0.5, 0.26),
      ];
    case "combo-static":
      return [...scatter("grit", 8, 0.5, 0.43), ...scatter("zap", 6, 0.5, 0.42)];
    case "combo-maelstrom":
      return [one("lake", 0.5, 0, 0.8), one("pull", 0.45, 0.05), one("splash", 0.3, 0.2)];
    case "combo-halo":
      return [one("ice", 0.5), ...scatter("shard", 10, 0.8, 0.38), one("deep", 0.2)];
    case "combo-collapse":
      return [
        one("surge", 0.5, 0, 0.8),
        one("pull", 0.5, 0.1),
        one("ignite", 0.7, 0.88, 0.85),
        one("pop", 0.7, 0.88),
        one("settle", 0.4, 1.4),
      ];
    case "combo-spall":
      return [
        one("crunch", 0.8),
        one("ice", 0.6, 0.01, 0.85),
        ...Array.from({ length: 4 }, (_, i) => one("shard", 0.38, 0.18 + i * 0.065)),
      ];
    case "combo-recall":
      return [
        one("back", 0.6),
        ...crackle(random, matter.lightning, 10, 0, 0.22, 0.85, Math.sqrt).map((l) => ({
          ...l,
          gain: l.gain * (0.25 + (0.75 * l.at) / 0.22),
        })),
        one("deep", 0.35, 0.22),
      ];
    case "combo-giveback":
      return [one("pull", 0.5, 0, 1.2), one("zip", 0.4, 0.3), one("button", 0.3, 0.6)];
    case "combo-vortex":
      return [one("gust", 0.5, 0, 0.85), one("deep", 0.3), ...scatter("dust", 8, 0.65, 0.35)];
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
