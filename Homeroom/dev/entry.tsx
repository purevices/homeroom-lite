// Mock bridge first, then the automatic dashboard. #page=… opens a page directly.
import { createRoot } from "react-dom/client";
import { App } from "../src/automatic/App";
import type { Page } from "../src/automatic/status";
import { installMock } from "./mock-webview";
import { SceneRenderer, STILL_TIME, accentOf } from "../src/automatic/scenes/renderer";
import type { ThemeId } from "../src/automatic/themes";
import { playSceneForPreview } from "../src/automatic/scenes/triggers";
import { ambientFor } from "../src/automatic/scenes/particles";
import { PowerEngine } from "../src/automatic/scenes/PowerEngine";
import { setPower, type PowerKind } from "../src/automatic/scenes/powers";

installMock();
// #scene=<theme>&i=<0..1>&t=<seconds> draws one scene full window, for tuning the shaders.
const sceneHash = new URLSearchParams(location.hash.slice(1));
const sceneId = sceneHash.get("scene") as ThemeId | null;
if (sceneId) {
  const canvas = document.createElement("canvas");
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh";
  document.body.append(canvas);
  const renderer = new SceneRenderer(canvas, sceneId);
  renderer.accent = accentOf(sceneId);
  renderer.render(
    Number(sceneHash.get("t") ?? STILL_TIME[sceneId]),
    Number(sceneHash.get("i") ?? 1),
  );
  throw new Error("scene preview only");
}
// #power=fire&x=…&y=…&hold=<s>&t=<s> puts six real buttons where Home’s class tiles are, holds the
// power at (x, y) for `hold` seconds (fire throws straight up), runs on to t seconds and draws.
// seq=<power>:<x>:<y>:<start s>:<held s>[:<dx>:<dy>]|… plays several in turn instead ("off" for
// none), moving the cursor the way (dx, dy) if given; the last stays picked, so its cursor shows.
// alt=<s>:<x>:<y>|… fires the power's alt-fire (a right-click tap) at (x, y) at s seconds.
const powerKind = sceneHash.get("power") as PowerKind | null;
if (powerKind) {
  document.body.style.cssText = "margin:0;background:#000";
  // tiles=<n> lays n tiles over the window instead (for bench=1, which draws every frame and times it).
  const many = Number(sceneHash.get("tiles") ?? 0);
  for (let i = 0; i < (many || 6); i++) {
    const tile = document.createElement("button");
    const left = many ? 40 + (i % 6) * 195 : 370 + (i % 3) * 185;
    const top = many ? 60 + Math.floor(i / 6) * 130 : 390 + Math.floor(i / 3) * 120;
    tile.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:170px;height:106px;border:0;border-radius:18px;background:rgb(40,40,44)`;
    document.body.append(tile);
  }
  const bench = sceneHash.get("bench") !== null;
  const times = { step: [] as number[], draw: [] as number[], bits: 0, burns: 0 };
  const canvas = document.createElement("canvas");
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  canvas.style.cssText = `position:fixed;left:0;top:0;width:${innerWidth}px;height:${innerHeight}px;pointer-events:none`;
  document.body.append(canvas);
  const e = new PowerEngine();
  // theme=<id> sets the window theme (powers are stronger in their own); awake=<s> presses G then.
  e.theme = (sceneHash.get("theme") ?? "rain") as typeof e.theme;
  const awakeAt = sceneHash.get("awake") === null ? -1 : Number(sceneHash.get("awake"));
  const hold = Number(sceneHash.get("hold") ?? 2);
  const steps = Number(sceneHash.get("t") ?? 4) * 60;
  const start = performance.now();
  const seq = (
    sceneHash.get("seq") ??
    `${powerKind}:${sceneHash.get("x") ?? 455}:${sceneHash.get("y") ?? 640}:0:${hold}|off:0:0:${hold}:0`
  )
    .split("|")
    .map((part) => {
      const [kind, x, y, from, held, dx, dy] = part.split(":");
      return {
        power: kind === "off" ? null : (kind as PowerKind),
        x: Number(x),
        y: Number(y),
        from: Number(from),
        held: Number(held),
        vx: Number(dx ?? 0) * 400,
        vy: Number(dy ?? 0) * 400,
      };
    });
  const alts = (sceneHash.get("alt") ?? "")
    .split("|")
    .filter(Boolean)
    .map((part) => part.split(":").map(Number) as [number, number, number]);
  for (let s = 0; s < steps; s++) {
    const now = start + (s * 1000) / 60;
    const t = s / 60;
    for (const [at, ax, ay] of alts) if (Math.abs(t - at) < 0.5 / 60) e.altFire(ax, ay);
    // ignite=x,y heats (x, y) four times a second, as the fire theme's event does.
    const ign = sceneHash.get("ignite")?.split(",").map(Number);
    if (ign && s % 15 === 0) e.ignite(ign[0]!, ign[1]!, 12, 0.6);
    const on = seq.filter((q) => q.from <= t).pop();
    if (on) {
      e.power = on.power;
      // Moving the given way for the first moment, then still: the aim has to hold.
      const moving = t < on.from + 0.2;
      if (on.power)
        Object.assign(e.pointer, {
          x: on.x,
          y: on.y,
          vx: moving ? on.vx : 0,
          vy: moving ? on.vy : 0,
        });
      e.pointer.down = t < on.from + on.held;
    }
    e.pointer.at = now;
    if (awakeAt >= 0 && Math.abs(t - awakeAt) < 0.5 / 60) e.setAwake(true);
    const t0 = performance.now();
    e.step(1 / 60, innerWidth, innerHeight, now);
    if (bench) {
      const t1 = performance.now();
      const bg = canvas.getContext("2d")!;
      bg.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
      bg.clearRect(0, 0, innerWidth, innerHeight);
      e.draw(bg, devicePixelRatio);
      times.step.push(t1 - t0);
      times.draw.push(performance.now() - t1);
      const peek = e as unknown as { bits: unknown[]; burns: Map<unknown, unknown> };
      times.bits = Math.max(times.bits, peek.bits.length);
      times.burns = Math.max(times.burns, peek.burns.size);
    }
  }
  if (bench) {
    const stat = (a: number[]) => {
      const sorted = [...a].sort((x, y) => x - y);
      const avg = a.reduce((x, y) => x + y, 0) / (a.length || 1);
      return `avg ${avg.toFixed(2)} p95 ${(sorted[Math.floor(sorted.length * 0.95)] ?? 0).toFixed(2)} max ${(sorted[sorted.length - 1] ?? 0).toFixed(2)}`;
    };
    document.title = `step ${stat(times.step)} | draw ${stat(times.draw)} | bits ${times.bits} burns ${times.burns}`;
    const info = document.createElement("pre");
    info.style.cssText =
      "position:fixed;left:8px;top:8px;margin:0;padding:6px;background:#000;color:#ff0;font:16px monospace;z-index:9";
    info.textContent = document.title.replaceAll(" | ", "\n");
    document.body.append(info);
  }
  const g = canvas.getContext("2d")!;
  g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  e.draw(g, devicePixelRatio);
  if (sceneHash.get("debug")) {
    const peek = e as unknown as {
      boxes: unknown[];
      burns: Map<unknown, { s: { hottest: number; char: number; marks: number } }>;
      bits: unknown[];
    };
    const info = document.createElement("pre");
    info.style.cssText = "position:fixed;left:8px;top:8px;color:#fff;font:14px monospace";
    info.textContent =
      `boxes ${peek.boxes.length} burns ${peek.burns.size} bits ${peek.bits.length} h=${innerHeight}\n` +
      [...peek.burns.values()]
        .map(
          (b) =>
            `hot ${b.s.hottest.toFixed(2)} char ${b.s.char.toFixed(3)} marks ${b.s.marks.toFixed(3)}`,
        )
        .join("\n");
    document.body.append(info);
  }
  throw new Error("power preview only");
}
// #amb=<theme>&b=<boost 0..1>&t=<seconds>&zoom=<n>&ui=1 runs the window-wide layer for t seconds on
// the page background and draws one frame, zoomed in from the top left if asked. ui=1 adds a few
// stand-in controls (Home's class tiles) for layers that land on or collect under them.
const ambId = sceneHash.get("amb") as ThemeId | null;
if (ambId) {
  const zoom = Number(sceneHash.get("zoom") ?? 1);
  const boost = Number(sceneHash.get("b") ?? 0);
  const canvas = document.createElement("canvas");
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;background:var(--bg)";
  document.documentElement.setAttribute("data-theme", ambId);
  document.body.append(canvas);
  const sim = ambientFor(ambId, accentOf(ambId));
  const w = innerWidth / zoom;
  const h = innerHeight / zoom;
  const tiles =
    sceneHash.get("ui") === "1"
      ? [0, 1, 2, 3, 4, 5].map(
          (i) => new DOMRect(370 + (i % 3) * 185, 390 + Math.floor(i / 3) * 120, 170, 106),
        )
      : [];
  sim.surfaces = tiles;
  // touch=<fire|water|wind>,x,y,reach holds a power there for the last 2 s (powers.ts).
  const touch = sceneHash.get("touch")?.split(",");
  const steps = Number(sceneHash.get("t") ?? 8) * 60;
  for (let s = 0; s < steps; s++) {
    sim.step(1 / 60, boost, w, h);
    if (touch && s > steps - 120) {
      const [kind, x, y, reach] = touch;
      sim.touch(
        {
          kind: kind as "fire",
          x: Number(x),
          y: Number(y),
          reach: Number(reach),
          strength: 1,
          vx: 0,
          vy: -200,
        },
        1 / 60,
      );
    }
  }
  const g = canvas.getContext("2d")!;
  g.setTransform(devicePixelRatio * zoom, 0, 0, devicePixelRatio * zoom, 0, 0);
  g.fillStyle = "rgb(40,40,44)";
  for (const t of tiles) {
    g.beginPath();
    g.roundRect(t.x, t.y, t.width, t.height, 18);
    g.fill();
  }
  sim.draw(g, w, h, boost);
  throw new Error("ambient preview only");
}
// theme=<id> opens the dashboard in that theme.
const appTheme = sceneHash.get("theme");
if (appTheme) localStorage.setItem("homeroom.automatic.theme", appTheme);
const page = (new URLSearchParams(location.hash.slice(1)).get("page") ?? "home") as Page;
createRoot(document.getElementById("root")!).render(<App initialPage={page} />);
// wheel=x,y opens the power wheel there, as a right-click would.
const wheelAt = sceneHash.get("wheel");
if (wheelAt) {
  const [x, y] = wheelAt.split(",").map(Number);
  setTimeout(() => {
    document.body.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y }),
    );
  }, 600);
}

// use=<power>,x,y[,g] turns a power on with the cursor at (x, y), and with g presses G to wake it.
const use = sceneHash.get("use");
if (use) {
  const [kind, x, y, wake] = use.split(",");
  setTimeout(() => {
    setPower(kind as PowerKind);
    setTimeout(() => {
      window.dispatchEvent(
        new PointerEvent("pointermove", { clientX: Number(x), clientY: Number(y) }),
      );
      if (wake) window.dispatchEvent(new KeyboardEvent("keydown", { key: "g" }));
      // probe=1 times the frames for 4 s from here (real time: run without a virtual-time budget).
      if (sceneHash.get("probe")) probeFrames(Number(x), Number(y));
    }, 100);
  }, 500);
}

/** Moves the cursor round in a circle for 4 s and writes how the frames went over the page. */
function probeFrames(x: number, y: number) {
  const from = performance.now();
  let last = from;
  let worst = 0;
  let frames = 0;
  let late = 0;
  const step = (now: number) => {
    const gap = now - last;
    last = now;
    frames++;
    worst = Math.max(worst, gap);
    if (gap > 50) late++;
    const a = (now - from) / 300;
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        clientX: x + Math.cos(a) * 120,
        clientY: y + Math.sin(a) * 120,
      }),
    );
    if (now - from < 4000) requestAnimationFrame(step);
    else {
      const info = document.createElement("pre");
      info.style.cssText =
        "position:fixed;left:8px;top:8px;margin:0;padding:6px;background:#000;color:#ff0;font:16px monospace;z-index:99999";
      info.textContent = `frames ${frames} in 4 s, worst ${worst.toFixed(0)} ms, ${late} over 50 ms`;
      document.title = info.textContent;
      document.body.append(info);
    }
  };
  requestAnimationFrame(step);
}

// #click=<css selector> clicks something after the first paint, e.g. to open a floating panel.
const click = new URLSearchParams(location.hash.slice(1)).get("click");
if (click) window.setTimeout(() => document.querySelector<HTMLElement>(click)?.click(), 600);
// #fx=1 plays the theme's scene event right away, so a screenshot catches it mid-effect.
if (new URLSearchParams(location.hash.slice(1)).get("fx"))
  window.setTimeout(playSceneForPreview, 300);
