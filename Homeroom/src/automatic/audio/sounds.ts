import { useSyncExternalStore } from "react";
import type { PowerKind } from "../scenes/powers";
import { Player, type Levels } from "./player";
import type { UiCue } from "./foley";

const player = new Player();
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => listeners.delete(notify);
};
const current = () => player.levels;
export function useSoundLevels() {
  return useSyncExternalStore(subscribe, current, current);
}

export function setSoundLevels(change: Partial<Levels>) {
  if (!player.levels.enabled || change.enabled === false || change.powers === 0) release();
  player.configure({ ...player.levels, ...change });
  listeners.forEach((notify) => notify());
}

export function muteSounds(muted: boolean) {
  setSoundLevels({ enabled: !muted });
  if (!muted) uiSound("on");
}

export function previewPower(power: PowerKind) {
  if (due("preview", 125)) player.play("powers", power, 0.8);
}

const last = new Map<string, number>();
let held: ReturnType<Player["play"]>;

// Sweeping the wheel, dragging a slider or hitting a chain of wet targets should
// make one soft sequence, even on high-refresh displays.
function due(name: string, interval: number) {
  const now = performance.now();
  if (now - (last.get(name) ?? -Infinity) < interval) return false;
  last.set(name, now);
  return true;
}

const position = (x: number) =>
  x < -1000 ? 0 : Math.max(-0.58, Math.min(0.58, (x / Math.max(innerWidth, 1) - 0.5) * 1.16));

export function uiSound(cue: UiCue, pitch = 1) {
  if (!due(cue, cue === "step" ? 68 : 36)) return;
  player.play("ui", cue, cue === "step" ? 0.38 : 0.72, pitch);
}

function release() {
  if (held) player.fade(held);
  held = undefined;
}

function cancel() {
  release();
  player.stop("powers");
}

export const powerSound = {
  release,
  cancel,
  choose(power: PowerKind | null) {
    cancel();
    player.play("powers", power ?? "off", 0.55, 1.15);
  },
  press(power: PowerKind, x: number) {
    release();
    if (due("press", 48))
      player.play("powers", power, power === "lightning" ? 0.35 : 0.8, 1, position(x));
  },
  charge(power: PowerKind, x: number, fraction: number, awake: boolean) {
    if (fraction < 0.08 || !due("hold", 32)) return;
    held ??= player.play("powers", power, 0, 1, position(x), true);
    if (!held) return;
    const now = held.source.context.currentTime;
    const strength = (0.15 + 0.46 * fraction) * (awake ? 1.18 : 1);
    held.gain.gain.setTargetAtTime(strength, now, 0.055);
    held.pan.pan.setTargetAtTime(position(x), now, 0.055);
    held.source.playbackRate.setTargetAtTime(
      0.84 + 0.25 * fraction + (awake ? 0.09 : 0),
      now,
      0.08,
    );
  },
  ready(x: number) {
    player.play("powers", "ready", 0.49, 1, position(x));
  },
  strike(x: number) {
    if (due("bolt", 155)) player.play("powers", "lightning", 0.73, 0.93, position(x));
  },
  launch(x: number) {
    if (due("cast", 75)) player.play("powers", "cast", 0.58, 1.08, position(x));
  },
  impact(power: PowerKind, x: number, big: boolean) {
    if (!big && !due("hit", 82)) return;
    const pan = position(x);
    player.play("powers", power, big ? 0.96 : 0.77, big ? 0.82 : 1, pan);
    if (big) player.play("powers", "land", 0.67, 1, pan);
  },
  rise(x: number) {
    player.play("powers", "rise", 0.62, 1, position(x));
  },
  calm() {
    player.stop("powers", "rise");
    player.play("powers", "off", 0.58, 0.83);
  },
  awake(power: PowerKind, x: number) {
    player.stop("powers", "rise");
    this.impact(power, x, true);
  },
};

/** Only real input arms playback. Startup, tray automation and status updates stay silent. */
export function attachSounds() {
  const arm = (event: Event) => {
    if (event.isTrusted) player.unlock();
  };
  const click = (event: MouseEvent) => {
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    const button = event.target.closest("button, a[href]");
    if (
      !button ||
      button.matches(
        ':disabled, [aria-disabled="true"], [aria-current], [aria-checked="true"], [role="switch"], [role="menuitemradio"], [data-own-sound]',
      )
    )
      return;
    player.unlock();
    if (button.closest("nav") || button.hasAttribute("aria-expanded")) uiSound("open");
    else if (button.matches('[role="radio"], [aria-pressed]')) uiSound("on");
    else uiSound("tap");
  };
  const quiet = () => {
    release();
    player.quiet();
    last.clear();
  };
  const visibility = () => {
    if (document.hidden) quiet();
  };
  window.addEventListener("pointerdown", arm, true);
  window.addEventListener("contextmenu", arm, true);
  window.addEventListener("keydown", arm, true);
  window.addEventListener("click", click, true);
  window.addEventListener("blur", quiet);
  window.addEventListener("pagehide", quiet);
  document.addEventListener("visibilitychange", visibility);
  return () => {
    window.removeEventListener("pointerdown", arm, true);
    window.removeEventListener("contextmenu", arm, true);
    window.removeEventListener("keydown", arm, true);
    window.removeEventListener("click", click, true);
    window.removeEventListener("blur", quiet);
    window.removeEventListener("pagehide", quiet);
    document.removeEventListener("visibilitychange", visibility);
    quiet();
    player.close();
  };
}
