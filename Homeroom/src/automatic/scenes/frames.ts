const pending = new Map<number, FrameRequestCallback>();
const samples: number[] = [];
let id = 0,
  timer = 0,
  frame = 0,
  deadline = 0,
  previous = 0,
  refresh = 1000 / 60;
/** How many screen refreshes to time before trusting the estimate. */
const ENOUGH = 24;
export function interval() {
  return refresh * Math.max(1, Math.round(1000 / (document.hasFocus() ? 60 : 30) / refresh));
}
function schedule() {
  if (timer || frame || !pending.size || document.hidden) return;
  const delay = deadline - performance.now() - refresh;
  if (samples.length < ENOUGH || delay < 1) frame = requestAnimationFrame(run);
  else
    timer = window.setTimeout(() => {
      timer = 0;
      frame = requestAnimationFrame(run);
    }, delay);
}
function run(now: number) {
  frame = 0;
  if (document.hidden) return;
  if (samples.length < ENOUGH && previous && now > previous) {
    // The lower quartile: a late frame reads long and the one after it short, and neither is the screen.
    samples.push(now - previous);
    const sorted = [...samples].sort((a, b) => a - b);
    refresh = Math.max(1000 / 360, Math.min(1000 / 60, sorted[Math.floor(sorted.length / 4)]!));
  }
  previous = now;
  if (now >= deadline - refresh * 0.45) {
    // Counted from this refresh, not from the last deadline: the estimate is never exact, and a deadline
    // kept apart from the screen drifts until a frame comes a refresh early or late, a few times a second.
    deadline = now + interval();
    for (const [key, fn] of [...pending]) {
      if (pending.delete(key))
        try {
          fn(now);
        } catch (error) {
          console.error(error);
        }
    }
  }
  schedule();
}
function stop() {
  clearTimeout(timer);
  cancelAnimationFrame(frame);
  timer = frame = 0;
}
if (typeof document !== "undefined")
  document.addEventListener("visibilitychange", () => {
    stop();
    schedule();
  });
export function nextFrame(fn: FrameRequestCallback) {
  pending.set(++id, fn);
  schedule();
  return id;
}
export function cancelFrame(key: number) {
  pending.delete(key);
  if (!pending.size) stop();
}
/** Runs fn when the page is idle, or shortly after where the browser has no idle callback (WebKit on Mac). Returns a cancel. */
export function whenIdle(fn: () => void, timeout: number) {
  if (typeof window.requestIdleCallback !== "function") {
    const timer = window.setTimeout(fn, 50);
    return () => window.clearTimeout(timer);
  }
  const id = window.requestIdleCallback(fn, { timeout });
  return () => window.cancelIdleCallback(id);
}
