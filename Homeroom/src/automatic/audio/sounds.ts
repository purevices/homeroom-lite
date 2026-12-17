import { useSyncExternalStore } from "react";
import type { PowerKind } from "../scenes/powers";
import { Player, type Levels, type Voice } from "./player";
import { holdCrackle, type UiCue } from "./recipes";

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
  if (!muted) void player.bank.load().then(() => uiSound("on"));
}

export function previewPower(power: PowerKind) {
  if (due("preview", 125)) player.play("powers", power, 0.8);
}

const last = new Map<string, number>();
let held: Voice | undefined;
let crackled = 0;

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
  player.play("ui", cue, cue === "step" ? 0.8 : 1.2, pitch);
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
    player.play("powers", power ? `${power}-cast` : "off", 0.7);
  },
  press(power: PowerKind, x: number) {
    release();
    if (due("press", 48))
      player.play("powers", power, power === "lightning" ? 0.35 : 0.8, 1, position(x));
  },
  charge(power: PowerKind, x: number, fraction: number, awake: boolean) {
    if (fraction < 0.08 || !due("hold", 32)) return;
    const clock = performance.now();
    if (!held) {
      held = player.hold(power, position(x));
      crackled = clock;
    }
    if (!held) return;
    const now = held.gain.context.currentTime;
    const strength = (0.22 + 0.5 * fraction) * (awake ? 1.18 : 1);
    held.gain.gain.setTargetAtTime(strength, now, 0.055);
    held.pan.pan.setTargetAtTime(position(x), now, 0.055);
    // After a stall, carry on from here instead of catching up all at once.
    const passed = Math.min(0.1, (clock - crackled) / 1000);
    crackled = clock;
    player.add(held, holdCrackle(power, passed, fraction, Math.random));
  },
  ready(power: PowerKind, x: number) {
    player.play("powers", `${power}-ready`, 0.7, 1, position(x));
  },
  strike(x: number) {
    if (due("bolt", 155)) player.play("powers", "lightning-hit", 0.85, 0.95, position(x));
  },
  launch(power: PowerKind, x: number) {
    if (due("cast", 75)) player.play("powers", `${power}-cast`, 0.75, 1, position(x));
  },
  impact(power: PowerKind, x: number, big: boolean) {
    if (!big && !due("hit", 82)) return;
    player.play("powers", `${power}-${big ? "land" : "hit"}`, big ? 0.95 : 0.75, 1, position(x));
  },
  rise(power: PowerKind, x: number) {
    player.play("powers", `${power}-rise`, 0.8, 1, position(x));
  },
  calm() {
    player.stop("powers", "-rise");
    player.play("powers", "off", 0.7, 0.83);
  },
  awake(power: PowerKind, x: number) {
    player.stop("powers", "-rise");
    this.impact(power, x, true);
  },
};

/** Only real input arms playback. Startup, tray automation and status updates stay silent. */
export function attachSounds() {
  // Decode the recordings once the dashboard has painted, so the first click has its sound.
  const warm = window.setTimeout(() => {
    if (player.levels.enabled) void player.bank.load();
  }, 600);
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
    clearTimeout(warm);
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
