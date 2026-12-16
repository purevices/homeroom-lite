import { useSyncExternalStore } from "react";
import type { ThemeId } from "../themes";

// How each theme's effects behave, set on the Settings page and kept per theme. The window-wide
// layer (Ambient) reads these on every frame, so a change shows at once; triggers.ts reads
// `often` to decide how readily a theme comes alive.

export type Often = "never" | "rarely" | "sometimes" | "often";

export type Effects = {
  /** How many, as % of the theme's own amount (0 = none across the window). */
  amount: number;
  /** Particle size, % of normal. */
  size: number;
  /** How fast they move, % of normal. */
  speed: number;
  /** How much one differs from the next: 0 = all alike, 100 = very mixed. */
  randomness: number;
  /** Where they drift: -100 = hard left, 0 = as the theme goes, 100 = hard right. */
  wind: number;
  /** How strongly they show, %. */
  visibility: number;
  /** How readily the theme comes alive (a class starts, you join, the window opens, now and then). */
  often: Often;
};

export const DEFAULT_EFFECTS: Effects = {
  amount: 100,
  size: 100,
  speed: 100,
  randomness: 50,
  wind: 0,
  visibility: 100,
  often: "sometimes",
};

/** Multiplier on the chance of each trigger, and divisor of the wait between two events. */
export const OFTEN: Record<Often, number> = { never: 0, rarely: 0.4, sometimes: 1, often: 4 };

const key = (theme: ThemeId) => `homeroom.automatic.effects.${theme}`;
const cache = new Map<ThemeId, Effects>();
const listeners = new Set<() => void>();

export function effectsFor(theme: ThemeId): Effects {
  const known = cache.get(theme);
  if (known) return known;
  let value = DEFAULT_EFFECTS;
  try {
    const saved = localStorage.getItem(key(theme));
    if (saved) value = { ...DEFAULT_EFFECTS, ...(JSON.parse(saved) as Partial<Effects>) };
  } catch {
    /* storage off or a bad value: defaults */
  }
  cache.set(theme, value);
  return value;
}

export function setEffects(theme: ThemeId, change: Partial<Effects>) {
  const next = { ...effectsFor(theme), ...change };
  cache.set(theme, next);
  try {
    localStorage.setItem(key(theme), JSON.stringify(next));
  } catch {
    /* still applies for this session */
  }
  listeners.forEach((listener) => listener());
}

export function resetEffects(theme: ThemeId) {
  setEffects(theme, DEFAULT_EFFECTS);
}

/** Called after any theme's settings change. */
export function onEffects(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useEffects(theme: ThemeId) {
  return useSyncExternalStore(onEffects, () => effectsFor(theme));
}
