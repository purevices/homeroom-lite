const pending = new Map<number, { fn: FrameRequestCallback; earliest: number }>();
const samples: number[] = [];
let id = 0,
  timer = 0,
  dispatching = false,
  wakingFor = 0,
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
  if (dispatching || !pending.size || document.hidden) return;
  let earliest = Infinity;
  for (const request of pending.values()) earliest = Math.min(earliest, request.earliest);
  const due = Math.max(deadline, earliest);
  if (frame) {
    wakingFor = due;
    return;
  }
  // A new full-speed request can arrive while only a slower layer is waiting.
  if (timer && wakingFor === due) return;
  if (timer) window.clearTimeout(timer);
  timer = 0;
  wakingFor = due;
  // For a slower layer, wait past the preceding refresh before requesting its frame.
  const delay = due - performance.now() - refresh * (earliest > deadline ? 0.75 : 1);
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
  const cutoff = now + refresh * 0.45;
  if (cutoff >= wakingFor) {
    // Counted from this refresh, not from the last deadline: the estimate is never exact, and a deadline
    // kept apart from the screen drifts until a frame comes a refresh early or late, a few times a second.
    deadline = now + interval();
    dispatching = true;
    for (const [key, { fn, earliest }] of [...pending]) {
      if (earliest <= cutoff && pending.delete(key))
        try {
          fn(now);
        } catch (error) {
          console.error(error);
        }
    }
    dispatching = false;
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
/** Earliest is on the same clock as the frame timestamp passed to fn. */
export function nextFrame(fn: FrameRequestCallback, earliest = 0) {
  pending.set(++id, { fn, earliest });
  schedule();
  return id;
}
export function cancelFrame(key: number) {
  if (!pending.delete(key)) return;
  if (!pending.size) stop();
  else schedule();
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
