import { POWER_UI } from "./powers";

const SURFACES =
  'button, input, textarea, a[href], [data-glass-host], [role="radio"], [role="switch"], [role="slider"]';
/** Marks what the void swallowed, including everything inside it. */
export const GONE = "data-power-gone";

type Control = { el: HTMLElement; outer: HTMLElement | null; skip: boolean };
type Snapshot = {
  width: number;
  height: number;
  ambient: DOMRect[];
  targets: Map<HTMLElement, DOMRect>;
};

const geometry = ["transform", "translate", "scale", "rotate", "height"];
function movesSurface({ effect }: Animation) {
  if (!(effect instanceof KeyframeEffect) || effect.getTiming().iterations === Infinity)
    return false;
  return effect.getKeyframes().some((frame) => geometry.some((key) => key in frame));
}

function positionOf({ style }: HTMLElement) {
  return style.transform + style.height;
}

/** Both layers read the same measurements, and only when a simulation needs them. */
export class SurfaceMap {
  private controls: Control[] | undefined;
  private snapshot: Snapshot | undefined;
  private resize?: ResizeObserver;
  private styles?: MutationObserver;
  private animations: Animation[] = [];
  private measuredAt: CSSNumberish | null = null;
  private checkMotion = true;
  private radii = new WeakMap<HTMLElement, number>();
  private positions = new WeakMap<HTMLElement, string>();

  radiusOf(el: HTMLElement) {
    const cached = this.radii.get(el);
    if (cached !== undefined) return cached;
    const r = parseFloat(getComputedStyle(el).borderTopLeftRadius);
    const radius = Number.isFinite(r) ? r : 10;
    this.radii.set(el, radius);
    return radius;
  }

  invalidate = () => {
    this.snapshot = undefined;
  };

  // Transforms don't trigger ResizeObserver. Follow finite animations until the last
  // frame, ignoring looping decoration such as the equalizer and status spinner.
  motion = () => {
    this.checkMotion = true;
    this.invalidate();
  };

  observe() {
    this.resize = new ResizeObserver(this.invalidate);
    // Motion also animates page transforms and panel heights with inline styles.
    // Watch just those fields, ignoring canvas movement and per-frame burn filters.
    this.styles = new MutationObserver((records) => {
      for (const { target } of records) {
        const el = target as HTMLElement;
        const position = positionOf(el);
        if (position === this.positions.get(el)) continue;
        this.positions.set(el, position);
        this.invalidate();
      }
    });
    const observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.attributeName === "class") this.radii.delete(r.target as HTMLElement);
        else if (r.attributeName !== "hidden") this.controls = undefined;
      }
      this.motion();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributeFilter: ["class", "hidden", "role", "href", "data-glass-host", POWER_UI, GONE],
    });
    const transition = (e: TransitionEvent) => {
      if (geometry.includes(e.propertyName)) this.motion();
    };
    window.addEventListener("scroll", this.invalidate, true);
    window.addEventListener("resize", this.invalidate);
    window.addEventListener("pointerup", this.motion);
    window.addEventListener("transitionrun", transition);
    window.addEventListener("animationstart", this.motion);
    return () => {
      observer.disconnect();
      this.resize?.disconnect();
      delete this.resize;
      this.styles?.disconnect();
      delete this.styles;
      this.controls = undefined;
      this.animations = [];
      this.motion();
      window.removeEventListener("scroll", this.invalidate, true);
      window.removeEventListener("resize", this.invalidate);
      window.removeEventListener("pointerup", this.motion);
      window.removeEventListener("transitionrun", transition);
      window.removeEventListener("animationstart", this.motion);
    };
  }

  read(width: number, height: number): Snapshot {
    if (this.checkMotion) {
      this.checkMotion = false;
      this.animations = document.getAnimations?.().filter(movesSurface) ?? [];
    }
    if (this.animations.length && this.measuredAt !== document.timeline.currentTime) {
      this.invalidate();
      this.measuredAt = document.timeline.currentTime;
      this.animations = this.animations.filter((a) => a.playState === "running" || a.pending);
    }
    if (this.snapshot?.width === width && this.snapshot.height === height) return this.snapshot;
    if (!this.controls) {
      this.resize?.disconnect();
      this.styles?.disconnect();
      const watched = new Set<HTMLElement>();
      this.controls = Array.from(document.querySelectorAll<HTMLElement>(SURFACES), (el) => {
        let node: HTMLElement | null = el;
        while (this.styles && node && !watched.has(node)) {
          watched.add(node);
          this.resize?.observe(node);
          this.positions.set(node, positionOf(node));
          this.styles.observe(node, { attributeFilter: ["style"] });
          node = node.parentElement;
        }
        return {
          el,
          outer: el.parentElement?.closest<HTMLElement>(SURFACES) ?? null,
          skip: !!el.closest(`[${POWER_UI}], [${GONE}]`),
        };
      });
    }
    const targets = new Map<HTMLElement, DOMRect>();
    const ambient: DOMRect[] = [];
    for (const { el, outer, skip } of this.controls) {
      const box = el.getBoundingClientRect();
      if (box.width < 8 || box.height < 8 || box.width > 520 || box.height > 260) continue;
      if (box.bottom < 0 || box.top > height || box.right < 0 || box.left > width) continue;
      if (el.tagName !== "TEXTAREA" && ambient.length < 240) ambient.push(box);
      // Only the outermost eligible control takes a hit.
      if (!skip && !(outer && targets.has(outer))) targets.set(el, box);
    }
    return (this.snapshot = { width, height, ambient, targets });
  }
}

export const dashboardSurfaces = new SurfaceMap();
