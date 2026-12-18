import { useSyncExternalStore } from "react";
import type { ThemeId } from "../themes";

// Powers: picked from the right-click wheel (Powers.tsx), played on the window by PowerLayer.tsx,
// and felt by the theme's ambient layer (particles.ts Sim.touch) through the hook Ambient sets.

export type PowerKind = "fire" | "water" | "ice" | "wind" | "lightning" | "void" | "rewind";

/** How a power reaches the theme's own layer. Lightning touches it as a small fire and a blast of air;
 *  rewind leaves it alone. */
export type TouchKind = "fire" | "water" | "wind" | "ice" | "void";

/** Smaller drops need faster air to pull their contact line free. */
export const windThreshold = (radius: number) => 520 * Math.sqrt(2 / radius);

/** A power reaching into the scene at one spot this frame. */
export type Touch = {
  kind: TouchKind;
  x: number;
  y: number;
  /** How far it reaches, CSS px. */
  reach: number;
  /** 0..1: a pilot light or a breath is weak, a held blast is 1. */
  strength: number;
  /** Which way it blows, px/s (the cursor's motion, or straight up for a still flame). */
  vx: number;
  vy: number;
};

/** How much stronger each power is in the themes that suit it: lightning in a storm, ice in snow,
 *  water in rain and the sea, and so on. 1 elsewhere. */
const AFFINITY: Record<PowerKind, Partial<Record<ThemeId, number>>> = {
  fire: { fire: 1.9, desert: 1.35 },
  water: { ocean: 1.9, rain: 1.7, storm: 1.35 },
  ice: { snow: 1.9, aurora: 1.4 },
  wind: { sakura: 1.6, desert: 1.6, storm: 1.4 },
  lightning: { storm: 2.1, rain: 1.35, fireflies: 1.3 },
  void: { "night-sky": 1.9, aurora: 1.35 },
  rewind: { fireflies: 1.5, sakura: 1.35 },
};

export function affinity(power: PowerKind | null, theme: ThemeId) {
  return power ? (AFFINITY[power][theme] ?? 1) : 1;
}

/** The theme a power is strongest in. */
export function homeOf(power: PowerKind): ThemeId {
  const best = Object.entries(AFFINITY[power]).sort((a, b) => b[1] - a[1])[0];
  return (best?.[0] ?? "rain") as ThemeId;
}

let current: PowerKind | null = null;
/** Awakened (G while a power is on): twice as strong, with its own cursor. */
let awake = false;
const listeners = new Set<() => void>();

export function getPower() {
  return current;
}

export function setPower(power: PowerKind | null) {
  if (power === current) return;
  current = power;
  // Awakened stays awakened from power to power, until G calms it or the powers go off.
  if (!power) awake = false;
  for (const f of listeners) f();
}

export function getAwake() {
  return awake;
}

export function setAwake(on: boolean) {
  const next = on && current !== null;
  if (next === awake) return;
  awake = next;
  for (const f of listeners) f();
}

/** The awakened power has finished waking (its charge-up is over): set by the engine. */
let risen = false;

export function getRisen() {
  return risen;
}

export function setRisen(on: boolean) {
  if (on === risen) return;
  risen = on;
  for (const f of listeners) f();
}

export function useRisen() {
  return useSyncExternalStore(subscribe, getRisen, getRisen);
}

export function useAwake() {
  return useSyncExternalStore(subscribe, getAwake, getAwake);
}

function subscribe(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

export function usePower() {
  return useSyncExternalStore(subscribe, getPower, getPower);
}

/** What the theme layer does with a touch; returns how much steam it gave off (water met heat). */
type Toucher = (t: Touch, dt: number) => number;
let toucher: Toucher | null = null;

export function setToucher(f: Toucher | null) {
  toucher = f;
}

let gust: { touch: Touch; at: number } | undefined;

/** Horizontal air at the hero, read only while its rain event is playing. */
export function sceneWind(box: DOMRect, now: number) {
  if (!gust || now - gust.at > 120) return 0;
  const t = gust.touch;
  const d = Math.hypot(
    Math.max(0, box.left - t.x, t.x - box.right),
    Math.max(0, box.top - t.y, t.y - box.bottom),
  );
  return Math.max(-1, Math.min(1, (t.vx * t.strength) / 900)) * Math.max(0, 1 - d / t.reach);
}

export function touchScene(t: Touch, dt: number) {
  if (t.kind === "wind") gust = { touch: t, at: performance.now() };
  return toucher?.(t, dt) ?? 0;
}

/** Alt-fire (a right-click tap while a power is on, Powers.tsx): played by the layer that set it. */
type AltFire = (x: number, y: number) => void;
let altFirer: AltFire | null = null;

export function setAltFire(f: AltFire | null) {
  altFirer = f;
}

export function altFire(x: number, y: number) {
  altFirer?.(x, y);
}

/** The theme's own fire setting the UI alight (the fire theme's event, particles.ts): played by the
 *  powers' layer, which keeps every element's burn. */
type Igniter = (x: number, y: number, reach: number, dose: number) => void;
let igniter: Igniter | null = null;

export function setIgniter(f: Igniter | null) {
  igniter = f;
}

export function igniteUI(x: number, y: number, reach: number, dose: number) {
  igniter?.(x, y, reach, dose);
}

/** Marks the power wheel and its hint, so powers never burn their own controls. */
export const POWER_UI = "data-power-ui";
