import { nextFrame, cancelFrame, interval, whenIdle } from "./frames";
import { useEffect, useRef } from "react";
import { PowerEngine } from "./PowerEngine";
import { powerSound } from "../audio/sounds";
import { warmIce } from "./burn";
import { setAltFire, setIgniter, useAwake, usePower } from "./powers";
import type { ThemeId } from "../themes";
import styles from "./PowerLayer.module.css";

// The powers' canvas over the window (what each power does is in PowerEngine.ts). While a power is on,
// a clear sheet over the app takes the cursor so a press plays the power instead of clicking. Hold Alt
// and the sheet lets clicks through to the app (the power rests until Alt comes up).

/** The powers' canvas over the window, and the sheet that takes the cursor while one is on. */
export function PowerLayer({ theme }: { theme: ThemeId }) {
  const power = usePower();
  const awake = useAwake();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const softRef = useRef<HTMLCanvasElement>(null);
  const cursorRef = useRef<HTMLCanvasElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const engine = useRef<PowerEngine | null>(null);
  const wake = useRef<() => void>(() => {});

  useEffect(() => {
    const canvas = canvasRef.current;
    const sheet = sheetRef.current;
    const g = canvas?.getContext("2d");
    const soft = softRef.current?.getContext("2d");
    const art = cursorRef.current?.getContext("2d");
    if (!canvas || !sheet || !g || !soft || !art) return;
    const e = new PowerEngine();
    engine.current = e;
    let dpr = 1;
    let w = 0;
    let h = 0;
    let frame = 0;
    let timer = 0;
    let last = performance.now();
    // Whether the last tick came from an animation frame, and how long frames have been running slow
    // or fast (s), to turn the quality down on a slow machine and back up when it keeps up.
    let animating = false;
    let slow = 0;
    let fast = 0;
    const fit = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      soft.canvas.width = Math.ceil(canvas.width / 2);
      soft.canvas.height = Math.ceil(canvas.height / 2);
    };
    // Half the cursor canvas, in screen pixels: the pointer sits on its middle pixel.
    let half = 0;
    /** Puts the cursor's canvas under the pointer, on whole screen pixels so it stays sharp. */
    const place = () => {
      const x = Math.round(e.pointer.x * dpr) - half;
      const y = Math.round(e.pointer.y * dpr) - half;
      art.canvas.style.transform = `translate(${x / dpr}px, ${y / dpr}px)`;
    };
    const drawCursor = () => {
      const want = Math.ceil(e.cursorReach() * dpr);
      if (want !== half) {
        half = want;
        art.canvas.width = art.canvas.height = half * 2;
        art.canvas.style.width = art.canvas.style.height = `${(half * 2) / dpr}px`;
      } else {
        art.setTransform(1, 0, 0, 1, 0, 0);
        art.clearRect(0, 0, half * 2, half * 2);
      }
      art.setTransform(dpr, 0, 0, dpr, half - e.pointer.x * dpr, half - e.pointer.y * dpr);
      e.drawPointer(art);
      place();
    };
    const tune = (gap: number) => {
      if (gap > interval() * 0.00144) {
        slow += gap;
        fast = 0;
      } else if (gap < interval() * 0.00114) {
        fast += gap;
        slow = Math.max(0, slow - gap * 0.5);
      }
      if (slow > 1) {
        e.quality = Math.max(0.4, e.quality - 0.15);
        slow = 0;
      } else if (fast > 4) {
        e.quality = Math.min(1, e.quality + 0.1);
        fast = 0;
      }
    };
    const tick = (at = performance.now()) => {
      const wasAnimating = animating && frame !== 0;
      frame = timer = 0;
      animating = false;
      if (document.visibilityState !== "visible") return;
      // Timed by the screen's own clock: when the script gets round to it varies by a few ms.
      const gap = Math.max(0, at - last) / 1000;
      const dt = Math.min(gap, 0.25);
      last = at;
      const now = performance.now();
      if (wasAnimating && gap < 0.25) tune(gap);
      try {
        // Big steps only happen while just the char is fading; the particles take small ones.
        e.step(e.lively() ? Math.min(dt, 0.05) : dt, w, h, now);
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.globalAlpha = 1;
        g.globalCompositeOperation = "source-over";
        g.filter = "none";
        g.clearRect(0, 0, w, h);
        e.draw(g, dpr, soft);
        drawCursor();
      } catch (err) {
        // One bad frame must not stop the layer for good.
        console.error(err);
        // And must not leave a clip or transform behind for the next.
        g.reset();
        art.reset();
      }
      if (e.lively()) {
        if (e.quiet()) {
          // A power on and nothing moving but the cursor art: 30 frames a second is plenty until the
          // cursor moves again (which asks for a frame at once).
          timer = window.setTimeout(() => tick(), 33);
        } else {
          animating = true;
          frame = nextFrame(tick);
        }
      } else if (e.charred()) timer = window.setTimeout(() => tick(), 500);
    };
    const start = () => {
      if (frame) return;
      // Cutting a slow tick short: the time since the last one still counts. Only a layer that had
      // stopped starts its clock over.
      if (!timer) last = performance.now();
      window.clearTimeout(timer);
      timer = 0;
      animating = false;
      frame = nextFrame(tick);
    };
    wake.current = start;
    const cancel = () => {
      e.cancelPress();
      powerSound.cancel();
    };
    // Alt held: clicks go through to the app, and the power rests.
    const pass = (on: boolean) => {
      if (e.paused === on) return;
      e.paused = on;
      if (on) {
        cancel();
        sheet.dataset["pass"] = "";
      } else delete sheet.dataset["pass"];
      start();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== "Alt" || !e.power) return;
      // Alt alone would otherwise move focus to the window's menu.
      ev.preventDefault();
      pass(true);
    };
    const onKeyUp = (ev: KeyboardEvent) => {
      if (ev.key !== "Alt") return;
      ev.preventDefault();
      pass(false);
    };
    const onBlur = () => {
      cancel();
      pass(false);
    };
    setIgniter((x, y, reach, dose) => {
      e.ignite(x, y, reach, dose);
      start();
    });
    setAltFire((x, y) => {
      e.track(x, y, performance.now());
      e.altFire(x, y);
      start();
    });
    const onMove = (ev: PointerEvent) => {
      // An Alt let go while another window had the keys.
      if (e.paused && !ev.altKey) pass(false);
      // The mouse reports several times a refresh; they come in one event, each with its own time.
      for (const p of ev.getCoalescedEvents?.() ?? []) e.track(p.clientX, p.clientY, p.timeStamp);
      e.track(ev.clientX, ev.clientY, ev.timeStamp);
      if (!e.power) return;
      place();
      start();
    };
    const onDown = (ev: PointerEvent) => {
      if (ev.button !== 0 || e.paused || !e.power) return;
      powerSound.press(e.power, ev.clientX);
      const c = e.pointer;
      c.down = true;
      e.track(ev.clientX, ev.clientY, ev.timeStamp);
      place();
      sheet.setPointerCapture(ev.pointerId);
      start();
    };
    const onUp = () => {
      e.pointer.down = false;
      powerSound.release();
    };
    const onCancel = () => {
      // Browsers also release capture after a normal pointerup. Keep that burst.
      if (e.pointer.down) cancel();
    };
    // Out of the window: the power is not held, and its cursor is not drawn at the edge.
    const onLeave = () => {
      onCancel();
      e.pointer.x = e.pointer.y = -1e5;
      start();
    };
    const onResize = () => {
      fit();
      start();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") start();
      else onBlur();
    };
    fit();
    window.addEventListener("resize", onResize);
    window.addEventListener("pointermove", onMove, { passive: true });
    sheet.addEventListener("pointerdown", onDown);
    sheet.addEventListener("pointercancel", onCancel);
    sheet.addEventListener("lostpointercapture", onCancel);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    document.documentElement.addEventListener("pointerleave", onLeave);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      setAltFire(null);
      setIgniter(null);
      cancelFrame(frame);
      window.clearTimeout(timer);
      cancel();
      e.clear();
      engine.current = null;
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onMove);
      sheet.removeEventListener("pointerdown", onDown);
      sheet.removeEventListener("pointercancel", onCancel);
      sheet.removeEventListener("lostpointercapture", onCancel);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    if (e.power !== power) powerSound.choose(power);
    e.power = power;
    e.cancelPress();
    if (!power) {
      e.paused = false;
      if (sheetRef.current) delete sheetRef.current.dataset["pass"];
    }
    wake.current();
    // The first freeze would stall a frame building the ice textures: build them while idle instead.
    if (power === "ice") return whenIdle(warmIce, 1000);
    return undefined;
  }, [power]);

  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    e.setAwake(awake);
    wake.current();
  }, [awake, power]);

  useEffect(() => {
    if (engine.current) engine.current.theme = theme;
  }, [theme]);

  return (
    <>
      {/* Over the app: the glass must not picture these as if they lay behind it (and redrawing
          the whole window into every moving glass is what stalled the awakenings). */}
      <canvas ref={canvasRef} className={styles.layer} aria-hidden data-glass-skip="" />
      <canvas ref={cursorRef} className={styles.cursor} aria-hidden data-glass-skip="" />
      <canvas ref={softRef} className={styles.layer} aria-hidden data-glass-skip="" />
      <div
        ref={sheetRef}
        className={styles.sheet}
        data-on={power ? "" : undefined}
        aria-hidden
        data-glass-skip=""
      />
    </>
  );
}
