import { nextFrame, cancelFrame } from "./frames";
import { useEffect, useRef, type RefObject } from "react";
import { useReducedMotion } from "motion/react";
import type { ThemeId } from "../themes";
import { SceneRenderer, STILL_TIME, accentOf } from "./renderer";
import { EVENT_SECONDS } from "./shaders";
import { onSceneEvent } from "./triggers";
import styles from "./Scene.module.css";

type Props = {
  theme: ThemeId;
  /** Text over the scene. The scene darkens softly behind it. */
  shadeRef?: RefObject<HTMLElement | null>;
};

/**
 * A theme's scene, filling its parent. It sits still until a trigger plays an event, animates
 * for the length of that event, and settles back to a still frame. Nothing runs while idle.
 */
export function Scene({ theme, shadeRef }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let renderer: SceneRenderer;
    try {
      renderer = new SceneRenderer(canvas, theme);
    } catch (error) {
      console.error(`Scene ${theme}:`, error);
      canvas.hidden = true;
      return;
    }
    canvas.hidden = false;
    let time = STILL_TIME[theme];
    let frame = 0;
    let event: { start: number; last: number } | null = null;
    const length = EVENT_SECONDS[theme] * 1000;
    const level = (now: number) => {
      if (!event) return 0;
      const u = (now - event.start) / length;
      return smooth(0, 0.12, u) * (1 - smooth(0.7, 1, u));
    };

    const draw = (now = performance.now()) => ready && renderer.render(time, level(now));
    let ready = false;
    const fit = () => {
      if (!ready) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const box = canvas.getBoundingClientRect();
      const width = Math.max(1, Math.round(box.width * dpr));
      const height = Math.max(1, Math.round(box.height * dpr));
      const text = shadeRef?.current?.getBoundingClientRect();
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      renderer.shade = text
        ? {
            x: (text.left - box.left) * dpr,
            y: (text.top - box.top) * dpr,
            width: text.width * dpr,
            height: text.height * dpr,
          }
        : null;
      draw();
    };
    const loop = (now: number) => {
      if (!event) return;
      time += Math.min((now - event.last) / 1000, 0.05);
      event.last = now;
      if (now - event.start >= length) {
        event = null;
        draw(now);
        return;
      }
      draw(now);
      frame = nextFrame(loop);
    };

    // Children commit before the parent sets data-theme, so read the accent a frame later.
    let first = 0;
    const prepare = () => {
      try {
        ready = renderer.ready();
      } catch (error) {
        console.error(error);
        return;
      }
      if (!ready) {
        first = nextFrame(prepare);
        return;
      }
      renderer.accent = accentOf(theme);
      fit();
    };
    first = nextFrame(prepare);
    const observer = new ResizeObserver(fit);
    observer.observe(canvas);
    if (shadeRef?.current) observer.observe(shadeRef.current);
    const stop = onSceneEvent(() => {
      if (reduceMotion || event || document.visibilityState === "hidden") return false;
      const now = performance.now();
      event = { start: now, last: now };
      frame = nextFrame(loop);
      return true;
    });

    return () => {
      stop();
      observer.disconnect();
      cancelFrame(first);
      cancelFrame(frame);
      renderer.dispose();
      // A theme change keeps the canvas and its context. Leaving Home does not, and Chrome
      // starts killing live contexts after 16.
      queueMicrotask(() => {
        if (!canvas.isConnected) renderer.release();
      });
    };
  }, [theme, reduceMotion, shadeRef]);

  return <canvas ref={ref} className={styles.scene} aria-hidden />;
}

function smooth(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
