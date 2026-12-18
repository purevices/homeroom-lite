import { nextFrame, cancelFrame } from "./frames";
import { useEffect, useRef } from "react";
import { useReducedMotion } from "motion/react";
import type { ThemeId } from "../themes";
import { accentOf } from "./renderer";
import { EVENT_SECONDS } from "./shaders";
import { ambientFor, type Sim } from "./particles";
import { effectsFor, onEffects } from "./effects";
import { onSceneEvent } from "./triggers";
import { dashboardSurfaces } from "./surfaces";
import { setToucher } from "./powers";
import styles from "./Ambient.module.css";

/**
 * The theme's layer over the whole window: drops on the glass, a low fire, a petal now and then.
 * It never takes clicks, but it does feel the cursor (drops burst, petals blow off, fireflies
 * startle) and knows where the buttons and icons are (snow and petals settle on them, rain
 * leaves wet marks). When nothing is on screen it sleeps until the next one is due; a
 * scene event makes it busier for the length of that event. Off under reduced motion.
 */
export function Ambient({ theme }: { theme: ThemeId }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const canvas = ref.current;
    const g = canvas?.getContext("2d");
    if (!canvas || !g) return;
    if (reduceMotion) {
      g.reset();
      return;
    }

    let sim: Sim | null = null;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let frame = 0;
    let sleep = 0;
    let last = 0;
    let visibility: number | undefined;
    let event: number | null = null;
    const length = EVENT_SECONDS[theme] * 1000;
    const level = (now: number) => {
      if (event === null) return 0;
      const u = (now - event) / length;
      return smooth(0, 0.12, u) * (1 - smooth(0.7, 1, u));
    };

    // The cursor, shared with the simulation (it reads it every frame).
    const pointer = { x: -1e5, y: -1e5, vx: 0, vy: 0, seen: -1e9 };
    let pointerAt = 0;
    const onPointer = (e: PointerEvent) => {
      const now = performance.now();
      const gap = now - pointerAt;
      if (gap > 120) {
        pointer.vx = pointer.vy = 0;
      } else {
        const dt = Math.max(8, gap) / 1000;
        const clampV = (v: number) => Math.max(-4000, Math.min(4000, v));
        pointer.vx = pointer.vx * 0.5 + clampV((e.clientX - pointer.x) / dt) * 0.5;
        pointer.vy = pointer.vy * 0.5 + clampV((e.clientY - pointer.y) / dt) * 0.5;
      }
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.seen = pointerAt = now;
    };
    const onPointerOut = () => {
      pointer.seen = -1e9;
    };
    const fit = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    };
    const halt = () => {
      cancelFrame(frame);
      window.clearTimeout(sleep);
      frame = sleep = 0;
    };
    const queue = () => {
      const fps = event === null ? (sim?.idleFps ?? 60) : 60;
      frame = nextFrame(tick, fps < 60 ? last + 1000 / fps : 0);
    };
    const run = () => {
      halt();
      last = performance.now();
      queue();
    };
    const rest = () => {
      if (!sim) return;
      const delay = sim.idleDelay();
      if (!Number.isFinite(delay)) return;
      sleep = window.setTimeout(() => {
        sleep = 0;
        sim?.spawnOne(width, height);
        run();
      }, delay * 1000);
    };
    const tick = (now: number) => {
      frame = 0;
      if (!sim) return;
      if (!sim.ready()) {
        frame = nextFrame(tick);
        return;
      }
      if (!width) fit();
      if (event !== null && now - event >= length) event = null;
      const dt = Math.max(0, Math.min((now - last) / 1000, 0.05));
      last = now;
      const boost = level(now);
      sim.tune = effectsFor(theme);
      if (visibility !== sim.tune.visibility) {
        visibility = sim.tune.visibility;
        canvas.style.opacity = String(visibility / 100);
      }
      if (sim.tune.visibility <= 0) {
        // Turned all the way down: nothing to see, so nothing to work out. Look again in a moment.
        g.clearRect(0, 0, canvas.width, canvas.height);
        sleep = window.setTimeout(() => {
          sleep = 0;
          run();
        }, 500);
        return;
      }
      if (sim.wantsSurfaces) sim.surfaces = dashboardSurfaces.read(width, height).ambient;
      sim.step(dt, boost, width, height);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, width, height);
      sim.draw(g, width, height, boost);
      g.globalAlpha = 1;
      if (event !== null || sim.busy()) queue();
      else rest();
    };

    // The accent comes from tokens.css; read it once styles for the new theme are in.
    const first = nextFrame(() => {
      sim = ambientFor(theme, accentOf(theme));
      sim.pointer = pointer;
      if (document.visibilityState === "visible") run();
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") run();
      else halt();
    };
    window.addEventListener("resize", fit);
    window.addEventListener("pointermove", onPointer, { passive: true });
    document.documentElement.addEventListener("pointerleave", onPointerOut);
    document.addEventListener("visibilitychange", onVisible);
    // A settings change wakes a sleeping layer, so more (or bigger) shows at once.
    const unwatch = onEffects(() => {
      if (sim && document.visibilityState === "visible") run();
    });
    // A power at the cursor reaches into the layer, and wakes it if it was asleep.
    setToucher((touch, dt) => {
      if (!sim) return 0;
      const steam = sim.touch(touch, dt);
      if (!frame && document.visibilityState === "visible") run();
      return steam;
    });
    const unsubscribe = onSceneEvent(() => {
      if (!sim || document.visibilityState === "hidden") return false;
      event = performance.now();
      run();
      return true;
    });

    return () => {
      setToucher(null);
      unsubscribe();
      unwatch();
      cancelFrame(first);
      halt();
      sim?.dispose();
      window.removeEventListener("resize", fit);
      window.removeEventListener("pointermove", onPointer);
      document.documentElement.removeEventListener("pointerleave", onPointerOut);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [theme, reduceMotion]);

  // Over the app: the glass must not picture it as if it lay behind (and it is costly to draw).
  return <canvas ref={ref} className={styles.ambient} aria-hidden data-glass-skip="" />;
}

function smooth(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
