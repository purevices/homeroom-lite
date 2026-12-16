import { useEffect, useRef } from "react";
import type { ThemeId } from "../themes";
import { OFTEN, effectsFor } from "./effects";

// Scenes never replay on demand. Each moment below only gives the scene a chance to come alive,
// and after one plays the next has to wait out a cooldown. The theme's "how often" setting
// (effects.ts) scales both the chances and the cooldown.

const COOLDOWN_MS = 3 * 60_000;
export const CHANCE = {
  classStarts: 0.6,
  joined: 0.5,
  windowOpens: 0.25,
  idlePerMinute: 1 / 45,
} as const;

type Listener = () => boolean;
const listeners = new Set<Listener>();
let lastPlayed = -Infinity;

/** A mounted scene listens here; it returns false if it could not play (hidden, reduced motion). */
export function onSceneEvent(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function play() {
  let played = false;
  listeners.forEach((listener) => {
    played = listener() || played;
  });
  if (played) lastPlayed = Date.now();
}

export function maybePlay(chance: number, theme: ThemeId) {
  const often = OFTEN[effectsFor(theme).often];
  if (often === 0 || Date.now() - lastPlayed < COOLDOWN_MS / often) return;
  if (Math.random() >= Math.min(1, chance * often)) return;
  play();
}

/** Dev previews only: play now, ignoring chance and cooldown. */
export function playSceneForPreview() {
  play();
}

/** A power awakened in the fire theme sets its fire off now (G, Powers.tsx): asked for, so no
 *  chance or cooldown, and it counts as the theme's turn. */
export function playSceneNow() {
  play();
}

/** Rolls the dice at the moments that matter: a class starts, you get in, the window opens, and now and then. */
export function useSceneTriggers(liveId: string | null, status: string | null, theme: ThemeId) {
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const previousLive = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const before = previousLive.current;
    previousLive.current = liveId;
    if (before !== undefined && liveId && liveId !== before)
      maybePlay(CHANCE.classStarts, themeRef.current);
  }, [liveId]);

  const inMeeting = !!status?.includes("In meeting");
  const wasInMeeting = useRef(inMeeting);
  useEffect(() => {
    if (inMeeting && !wasInMeeting.current) maybePlay(CHANCE.joined, themeRef.current);
    wasInMeeting.current = inMeeting;
  }, [inMeeting]);

  useEffect(() => {
    const opened = window.setTimeout(() => maybePlay(CHANCE.windowOpens, themeRef.current), 1500);
    const onVisible = () => {
      if (document.visibilityState === "visible") maybePlay(CHANCE.windowOpens, themeRef.current);
    };
    document.addEventListener("visibilitychange", onVisible);
    const idle = window.setInterval(
      () => maybePlay(CHANCE.idlePerMinute, themeRef.current),
      60_000,
    );
    return () => {
      window.clearTimeout(opened);
      window.clearInterval(idle);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
}
