import { useSyncExternalStore } from "react";
import type { PowerKind } from "../scenes/powers";
import { Player, type Levels, type Voice } from "./player";
import {
  compose,
  fireAmbience,
  holdCrackle,
  looseCrackle,
  type Combo,
  type FireFx,
  type UiCue,
} from "./recipes";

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

/** What the engine says is on fire, a few times a second. */
export type FireScene = {
  /** Totals over every card: how much is alight, and how much is glowing. */
  burn: number;
  ember: number;
  /** Where most of it is. */
  x: number;
  whirl: { k: number; x: number } | null;
  /** The fire left behind when a black hole eats the whirl. */
  inferno: boolean;
  /** Fireballs in the air, at most two heard. */
  shots: { key: object; x: number; size: number }[];
};

// The last time someone used fire: fire left burning is heard less and less after that.
let lastFire = -Infinity;
let ambient: Voice | undefined;
let whirled: Voice | undefined;
let wobble = 0;
let sceneAt = 0;
let steamed = 0;
let steamAt = 0;
let hushed = 0;
const flights = new Map<object, Voice>();

function touch(power: PowerKind) {
  if (power === "fire") lastFire = performance.now();
}

function release() {
  if (held) {
    const fire = held.cue === "fire";
    player.fade(held, fire ? 0.12 : undefined);
    if (fire && due("out", 200)) player.play("powers", "fire-out", 0.7, 1, held.pan.pan.value);
  }
  held = undefined;
}

function silence() {
  if (ambient) player.fade(ambient, 0.3);
  if (whirled) player.fade(whirled, 0.3);
  for (const v of flights.values()) player.fade(v, 0.04);
  ambient = whirled = undefined;
  flights.clear();
}

function cancel() {
  release();
  silence();
  player.stop("powers");
}

/** Adds a few one-shot layers into a running loop, as if the fire threw them off. */
function into(voice: Voice, layers: ReturnType<typeof compose>) {
  player.add(voice, layers);
}

function scene(s: FireScene | null) {
  const now = performance.now();
  if (!s) {
    if (ambient || whirled || flights.size) silence();
    return;
  }
  const dt = Math.min(0.15, (now - sceneAt) / 1000);
  if (dt < 0.05) return;
  sceneAt = now;
  const since = (now - lastFire) / 1000;
  const random = Math.random;

  // Fireballs: a torch roaring past, sliding down in pitch as it goes.
  for (const [key, v] of flights) {
    if (s.shots.some((shot) => shot.key === key)) continue;
    player.fade(v, 0.04);
    flights.delete(key);
  }
  for (const shot of s.shots) {
    let v = flights.get(shot.key);
    if (!v && flights.size < 2) {
      const gain = Math.min(0.3, 0.22 * shot.size);
      v = player.loop(
        "powers",
        "fire-fly",
        [{ clip: "fire-torch", gain, rate: 1.05, glide: 0.97 }],
        position(shot.x),
      );
      if (v) flights.set(shot.key, v);
    }
    v?.pan.pan.setTargetAtTime(position(shot.x), v.gain.context.currentTime, 0.03);
  }

  // The fire whirl: a roar that swells and sags, and the crackle it is made of.
  if (s.whirl || (whirled && s.inferno)) {
    const k = s.inferno ? 1 : Math.min(1, s.whirl?.k ?? 0);
    const x = s.whirl?.x ?? s.x;
    if (!whirled && s.whirl && due("whirl", 400)) {
      player.play("powers", "fire-whirl", 0.7, 1, position(x));
      whirled = player.loop(
        "powers",
        "fire-whirl",
        [
          { clip: "fire-roar", gain: 0, name: "roar" },
          { clip: "fire-bed", gain: 0, name: "bed", rate: 0.94 },
        ],
        position(x),
      );
    }
    if (whirled) {
      wobble += dt * Math.PI * 2 * (0.6 + 0.3 * random());
      const swell = (1 + 0.3 * Math.sin(wobble)) * (s.inferno ? 1.6 : 1);
      player.level(whirled, "roar", (0.08 + 0.12 * k) * swell, 0.12);
      player.level(whirled, "bed", (0.2 + 0.25 * k) * swell, 0.12);
      whirled.pan.pan.setTargetAtTime(position(x), whirled.gain.context.currentTime, 0.1);
      if (random() < dt * (3 + 9 * k)) into(whirled, looseCrackle(random, 0.5));
    }
  } else if (whirled) {
    player.fade(whirled, 0.3);
    whirled = undefined;
  }

  // Everything left burning or glowing: one quiet bed, fading as attention moves away.
  const a = fireAmbience(s.burn, s.ember, since);
  if (a.bed + a.embers > 0.002) {
    ambient ??= player.loop(
      "powers",
      "fire-burn",
      [
        { clip: "fire-burn", gain: 0, name: "bed" },
        { clip: "fire-embers", gain: 0, name: "embers" },
      ],
      position(s.x),
    );
    if (ambient) {
      // Out of the way of a live hold and of a steam burst.
      const duck = (held ? 0.5 : 1) * (now < hushed ? 0.5 : 1);
      player.level(ambient, "bed", a.bed * duck, 0.3);
      player.level(ambient, "embers", a.embers * duck, 0.3);
      ambient.pan.pan.setTargetAtTime(position(s.x), ambient.gain.context.currentTime, 0.3);
      const level = a.level * duck;
      if (random() < dt * a.crackles) into(ambient, looseCrackle(random, 0.85 * level));
      if (random() < dt * a.burns)
        into(
          ambient,
          compose("fire-burn", random).map((l) => ({ ...l, gain: l.gain * level })),
        );
      if (random() < dt * a.ticks)
        into(ambient, [
          {
            clip: "ember",
            at: 0,
            gain: Math.min(1, 0.13 * (1 - random()) ** -0.72) * 0.35 * level,
            rate: 0.9 + 0.4 * random(),
            pan: (random() - 0.5) * 0.6,
          },
        ]);
    }
  } else if (ambient) {
    player.fade(ambient, 0.4);
    ambient = undefined;
  }
}

export const powerSound = {
  release,
  cancel,
  /** Fire burning, glowing, whirling and flying on its own. null when there is none to hear. */
  fireScene: scene,
  /** One of fire's own moments. amount is how much: of steam, say. */
  fire(fx: FireFx, x: number, amount = 1) {
    const at = position(x);
    switch (fx) {
      case "steam": {
        // A pour on a fire is one burst and a hiss, not a hiss for every drop.
        const clock = performance.now();
        steamed = Math.min(3, steamed * Math.exp(-(clock - steamAt) / 1500) + amount);
        steamAt = clock;
        if (!due("steam", 260)) return;
        lastFire = clock;
        if (steamed >= 0.3 && due("steam-burst", 900)) {
          hushed = clock + 1200;
          player.play("powers", "fire-steam", Math.min(0.9, 0.55 + 0.2 * steamed), 1, at);
          steamed = 0;
        } else if (due("sizzle", 420)) player.play("powers", "fire-sizzle", 0.55, 1, at);
        return;
      }
      case "shock":
        if (due("shock", 400)) player.play("powers", "fire-shock", 0.75, 1, at);
        return;
      case "snuff":
        if (due("snuff", 250)) player.play("powers", "fire-snuff", 0.7, 1, at);
        return;
      case "pop":
        if (due("fire-pop", 90)) player.play("powers", "fire-pop", 0.7, 1, at);
        return;
      default:
        return;
    }
  },
  combo(name: Combo, x: number, big = false) {
    if (!due("combo", 120) || !due(`combo-${name}`, big ? 300 : 450)) return;
    player.play("powers", `combo-${name}`, big ? 0.9 : 0.75, 1, position(x));
  },
  choose(power: PowerKind | null) {
    cancel();
    player.play("powers", power ? `${power}-cast` : "off", 0.7);
  },
  press(power: PowerKind, x: number) {
    release();
    touch(power);
    if (due("press", 48))
      player.play("powers", power, power === "lightning" ? 0.35 : 0.8, 1, position(x));
  },
  charge(power: PowerKind, x: number, fraction: number, awake: boolean) {
    if (fraction < 0.08 || !due("hold", 32)) return;
    touch(power);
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
    // The roar comes in past a third of the charge.
    if (power === "fire") {
      const u = Math.max(0, Math.min(1, (fraction - 0.35) / 0.65));
      player.level(held, "roar", 0.12 * Math.sin((Math.PI / 2) * u), 0.08);
    }
  },
  ready(power: PowerKind, x: number) {
    player.play("powers", `${power}-ready`, 0.7, 1, position(x));
  },
  strike(x: number) {
    if (due("bolt", 155)) player.play("powers", "lightning-hit", 0.85, 0.95, position(x));
  },
  launch(power: PowerKind, x: number) {
    touch(power);
    const cue = power === "fire" ? "fire-throw" : (`${power}-cast` as const);
    if (due("cast", 75)) player.play("powers", cue, 0.75, 1, position(x));
  },
  impact(power: PowerKind, x: number, big: boolean) {
    touch(power);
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
    silence();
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
