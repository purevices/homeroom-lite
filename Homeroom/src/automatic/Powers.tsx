import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Droplets, Flame, History, MousePointer2, Orbit, Snowflake, Wind, Zap } from "lucide-react";
import { Button } from "../components/hr/Button";
import { PowerKeys } from "./PowerKeys";
import { uiSound } from "./audio/sounds";
import {
  affinity,
  altFire,
  homeOf,
  POWER_UI,
  setAwake,
  setPower,
  useAwake,
  useRisen,
  usePower,
  type PowerKind,
} from "./scenes/powers";
import { playSceneNow } from "./scenes/triggers";
import { THEMES, type ThemeId } from "./themes";
import styles from "./Powers.module.css";

// The power wheel: right-click anywhere (outside a text field) and it opens round the cursor. Seven
// powers sit round the ring with Off at the bottom; the middle names the one under the cursor or
// keyboard and says how to use it. Hold the right button (or the middle one) and flick toward a
// power, and letting go picks it; let go in the middle and the wheel stays open.
// While a power is on, a right-click tap is its alt-fire (the wheel needs the button held), 1-7 pick
// a power, Q swaps back to the last, 0 or Esc stops it, H shows the controls (shown by itself the first
// time). A small hint at the bottom names the power. A badge rides beside the cursor with its icon,
// beeping until G wakes it (twice as strong, with a cursor of its own; it stays awake from power to
// power, and in the fire theme it sets the window alight); G again calms it.

type Choice = { power: PowerKind | null; label: string; how: string; icon: ReactNode };

/** Round the ring clockwise from the top, one every 45°: the four arrow keys land on Fire, Water,
 *  Off and Wind. */
const CHOICES: Choice[] = [
  { power: "fire", label: "Fire", how: "Hold to burn", icon: <Flame aria-hidden /> },
  { power: "lightning", label: "Lightning", how: "Click to strike", icon: <Zap aria-hidden /> },
  { power: "water", label: "Water", how: "Hold to spray", icon: <Droplets aria-hidden /> },
  { power: "ice", label: "Ice", how: "Hold to freeze", icon: <Snowflake aria-hidden /> },
  { power: null, label: "Off", how: "Click as usual", icon: <MousePointer2 aria-hidden /> },
  { power: "rewind", label: "Rewind", how: "Hold to undo marks", icon: <History aria-hidden /> },
  { power: "wind", label: "Wind", how: "Hold to blow", icon: <Wind aria-hidden /> },
  { power: "void", label: "Void", how: "Hold to pull in", icon: <Orbit aria-hidden /> },
];
const STEP = 360 / CHOICES.length;
/** The powers in number-key order: the wheel's, without Off. */
const PICKS = CHOICES.filter((c) => c.power !== null);
/** Held this long (ms) the right button opens the wheel; quicker, it is alt-fire. */
const HOLD_MS = 180;
/** Dragged this far (px) from where the wheel opened, letting go picks the power that way. */
const FLICK = 30;
/** Set once the controls have been seen. */
const SEEN = "homeroom.powers.controls-seen";

/** The wheel's slot toward (dx, dy): clockwise from the top, like CHOICES. */
const slotToward = (dx: number, dy: number) => {
  const deg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
  return Math.round(deg / STEP) % CHOICES.length;
};

/** A right or middle press: where, which button, whether it opened the wheel, and the slot it points
 *  at (flicked). */
type Press = {
  x: number;
  y: number;
  button: number;
  timer: number;
  opened: boolean;
  pick: number | null;
};

function seenBefore() {
  try {
    return localStorage.getItem(SEEN) !== null;
  } catch {
    return true;
  }
}

const themeName = (id: ThemeId) => THEMES.find((t) => t.id === id)?.name ?? id;

/** Right-click stays the browser's own in places that edit text. */
function wantsOwnMenu(target: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  if (target.closest("input, textarea, select, [contenteditable='true']")) return true;
  return (window.getSelection()?.toString() ?? "") !== "";
}

export function Powers({ theme }: { theme: ThemeId }) {
  const power = usePower();
  const awake = useAwake();
  // Up once the engine says the charge-up is over (not on a timer that can run ahead of it).
  const risen = useRisen();
  const badge = useRef<HTMLDivElement>(null);
  /** The badge's size, measured when it changes rather than on every move. */
  const badgeSize = useRef({ w: 0, h: 0 });
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [focus, setFocus] = useState<number>(0);
  const highlighted = useRef<number | null>(null);
  useEffect(() => {
    if (at && highlighted.current !== null && focus !== highlighted.current)
      uiSound("step", 0.87 + focus * 0.045);
    highlighted.current = at ? focus : null;
  }, [at, focus]);
  const wheel = useRef<HTMLDivElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const opener = useRef<Element | null>(null);
  const press = useRef<Press | null>(null);
  /** Until when (ms) a context menu event belongs to a press already handled. */
  const menuUntil = useRef(0);
  /** The power before this one, for Q. */
  const prev = useRef<PowerKind | null>(null);
  const cur = useRef<PowerKind | null>(power);
  const [seen, setSeen] = useState(seenBefore);
  const [helpOpen, setHelpOpen] = useState(false);
  const help = power !== null && !at && (!seen || helpOpen);
  /** The latest of these, for listeners set once. */
  const live = useRef({ power, open: false, awake, help, theme });
  useLayoutEffect(() => {
    live.current = { power, open: at !== null, awake, help, theme };
    if (cur.current !== power) {
      if (cur.current) prev.current = cur.current;
      cur.current = power;
    }
  });

  const dismissHelp = () => {
    setHelpOpen(false);
    if (seen) return;
    setSeen(true);
    try {
      localStorage.setItem(SEEN, "1");
    } catch {
      // Private storage: it shows again next time.
    }
  };
  const dismiss = useRef(dismissHelp);
  useLayoutEffect(() => {
    dismiss.current = dismissHelp;
  });

  useEffect(() => {
    const openAt = (x: number, y: number) => {
      uiSound("open");
      highlighted.current = CHOICES.findIndex((choice) => choice.power === live.current.power);
      setFocus(highlighted.current);
      opener.current = document.activeElement;
      setAt({ x, y });
    };
    const onMenu = (e: MouseEvent) => {
      // Part of a press handled below (Windows sends it after the button comes up).
      if (press.current || performance.now() < menuUntil.current) {
        e.preventDefault();
        return;
      }
      if (wantsOwnMenu(e.target) && !live.current.power) return;
      e.preventDefault();
      // The keyboard's menu key fires with no position: open in the middle.
      const keyboard = e.clientX === 0 && e.clientY === 0;
      if (keyboard) openAt(innerWidth / 2, innerHeight / 2);
      // A right-click with another button held comes without a press: alt-fire if a power is on.
      else if (live.current.power && !live.current.open) altFire(e.clientX, e.clientY);
      else openAt(e.clientX, e.clientY);
    };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 2 && e.button !== 1) return;
      const { power: on, open } = live.current;
      // Right-click in a text field keeps its own menu while no power is on.
      if (e.button === 2 && !on && !open && wantsOwnMenu(e.target)) return;
      // Inside the wheel, a right press does nothing new.
      if (open && e.target instanceof Element && e.target.closest("[role='menu']")) return;
      // Keep the browser from moving keyboard focus back to the tile under the wheel.
      e.preventDefault();
      if (press.current) window.clearTimeout(press.current.timer);
      const p: Press = {
        x: e.clientX,
        y: e.clientY,
        button: e.button,
        timer: 0,
        opened: false,
        pick: null,
      };
      press.current = p;
      // With no power on, from the middle button, or over the open wheel: open at once. With a power
      // on, a quick tap is alt-fire, so the wheel waits for a hold.
      if (e.button === 1 || !on || open) {
        p.opened = true;
        openAt(p.x, p.y);
      } else {
        p.timer = window.setTimeout(() => {
          p.opened = true;
          openAt(p.x, p.y);
        }, HOLD_MS);
      }
    };
    const onMove = (e: PointerEvent) => {
      const p = press.current;
      if (!p?.opened) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      if (Math.hypot(dx, dy) < FLICK) {
        p.pick = null;
        return;
      }
      const i = slotToward(dx, dy);
      if (i === p.pick) return;
      p.pick = i;
      setFocus(i);
      items.current[i]?.focus();
    };
    const end = () => {
      const p = press.current;
      if (p) window.clearTimeout(p.timer);
      press.current = null;
      menuUntil.current = performance.now() + 400;
      return p;
    };
    const onUp = (e: PointerEvent) => {
      const p = press.current;
      if (!p || e.button !== p.button) return;
      end();
      if (!p.opened) {
        // A tap: alt-fire.
        if (live.current.power) altFire(e.clientX, e.clientY);
        return;
      }
      // Flicked: pick that way. Let go in the middle: the wheel stays open as a menu.
      if (p.pick !== null) {
        setPower(CHOICES[p.pick]!.power);
        setAt(null);
      }
    };
    const onCancel = () => {
      end();
    };
    const onAux = (e: MouseEvent) => {
      // The middle button opens the wheel, nothing else (no new window from a link, no autoscroll).
      if (e.button === 1) e.preventDefault();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      const { power: on, open, awake: up, help: shown, theme: now } = live.current;
      // Not while typing: Esc there belongs to the field, and the rest are letters and digits.
      const typing =
        e.target instanceof Element &&
        e.target.closest("input, textarea, select, [contenteditable='true']");
      if (typing) return;
      if (e.key === "Escape" && !open) {
        if (shown) dismiss.current();
        else if (on) setPower(null);
        return;
      }
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (/^[0-7]$/.test(key)) {
        // 1-7 in the wheel's order, 0 for off.
        e.preventDefault();
        const n = Number(key);
        setPower(n === 0 ? null : (PICKS[n - 1]?.power ?? null));
        setAt(null);
        return;
      }
      if (key === "q") {
        const back = prev.current;
        if (back && back !== on) {
          e.preventDefault();
          setPower(back);
          setAt(null);
        }
        return;
      }
      if (open) return;
      if (key === "h" && on) {
        e.preventDefault();
        uiSound(shown ? "off" : "open");
        if (shown) dismiss.current();
        else setHelpOpen(true);
        return;
      }
      // G wakes the power, or calms it. Woken in the fire theme, it sets the whole window alight.
      if (key === "g" && on) {
        e.preventDefault();
        setAwake(!up);
        if (!up && now === "fire") playSceneNow();
      }
    };
    const onBlur = () => {
      end();
    };
    window.addEventListener("contextmenu", onMenu);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("mousedown", onAux, true);
    window.addEventListener("auxclick", onAux, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      end();
      window.removeEventListener("contextmenu", onMenu);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("mousedown", onAux, true);
      window.removeEventListener("auxclick", onAux, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const state = awake ? (risen ? "awake" : "waking") : "calm";

  // Measure the badge when what it shows changes, so following the cursor never reads layout.
  useLayoutEffect(() => {
    const el = badge.current;
    if (el) badgeSize.current = { w: el.offsetWidth, h: el.offsetHeight };
  }, [state, power]);

  // The badge follows the cursor without re-rendering.
  useEffect(() => {
    if (!power) return;
    const onMove = (e: PointerEvent) => {
      const el = badge.current;
      if (!el) return;
      // Down and right of the cursor, flipped in near the right and bottom edges.
      const { w, h } = badgeSize.current;
      const x = e.clientX + (e.clientX > innerWidth - 200 ? -w - 24 : 24);
      const y = e.clientY + (e.clientY > innerHeight - 80 ? -h - 24 : 24);
      el.style.transform = `translate(${x}px, ${y}px)`;
      el.dataset["shown"] = "";
    };
    const onLeave = () => {
      if (badge.current) delete badge.current.dataset["shown"];
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [power]);

  // Keep the wheel inside the window, and start on the power that is on.
  useLayoutEffect(() => {
    if (!at || !wheel.current) return;
    const half = wheel.current.offsetWidth / 2;
    const margin = half + 8;
    const x = Math.min(Math.max(at.x, margin), innerWidth - margin);
    const y = Math.min(Math.max(at.y, margin), innerHeight - margin);
    if (x !== at.x || y !== at.y) setAt({ x, y });
    const current = Math.max(
      0,
      CHOICES.findIndex((c) => c.power === power),
    );
    setFocus(current);
    items.current[current]?.focus();
    // Only when it opens or moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at]);

  const close = () => {
    uiSound("off");
    setAt(null);
    if (opener.current instanceof HTMLElement) opener.current.focus();
  };

  const choose = (choice: Choice) => {
    setPower(choice.power);
    setAt(null);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Each arrow goes to the choice that way: up is Fire, right Water, down Off, left Wind.
    const byKey: Record<string, number> = { ArrowUp: 0, ArrowRight: 2, ArrowDown: 4, ArrowLeft: 6 };
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (byKey[e.key] !== undefined) {
      e.preventDefault();
      const i = byKey[e.key]!;
      setFocus(i);
      items.current[i]?.focus();
    } else if (e.key === "Tab") {
      e.preventDefault();
      const i = (focus + (e.shiftKey ? CHOICES.length - 1 : 1)) % CHOICES.length;
      setFocus(i);
      items.current[i]?.focus();
    }
  };

  const shown = CHOICES[focus] ?? CHOICES[0]!;
  const on = CHOICES.find((c) => c.power === power && power !== null);
  const boosted = power ? affinity(power, theme) > 1 : false;
  const best = (p: PowerKind | null) => (p ? `Strongest in ${themeName(homeOf(p))}` : "");

  return (
    <div {...{ [POWER_UI]: "" }}>
      {at && (
        <>
          <div
            className={styles.backdrop}
            onPointerDown={(e) => {
              if (e.button === 0) close();
            }}
          />
          <div
            ref={wheel}
            role="menu"
            aria-label="Powers"
            className={styles.wheel}
            style={{ left: at.x, top: at.y }}
            onKeyDown={onKeyDown}
          >
            {CHOICES.map((c, i) => (
              <div
                key={c.label}
                className={styles.slot}
                style={{ "--angle": `${i * STEP}deg` } as CSSProperties}
              >
                <Button
                  ref={(el) => {
                    items.current[i] = el;
                  }}
                  role="menuitemradio"
                  aria-checked={c.power === power}
                  aria-label={`${c.label}: ${c.how}`}
                  tabIndex={i === focus ? 0 : -1}
                  shape="round"
                  size="lg"
                  variant={c.power === power ? "primary" : "secondary"}
                  icon={c.icon}
                  onClick={() => choose(c)}
                  onPointerEnter={() => setFocus(i)}
                  onFocus={() => setFocus(i)}
                />
              </div>
            ))}
            <div className={styles.middle} aria-hidden>
              <span className={styles.label}>{shown.label}</span>
              <span className={styles.how}>{shown.how}</span>
              {shown.power && (
                <span className={styles.boost}>
                  {affinity(shown.power, theme) > 1
                    ? `Stronger in ${themeName(theme)}`
                    : best(shown.power)}
                </span>
              )}
            </div>
          </div>
        </>
      )}
      {on && !at && (
        <div className={styles.hint} role="status">
          <span className={styles.hintIcon}>{on.icon}</span>
          <span className={styles.label}>{awake ? `${on.label}, awakened` : on.label}</span>
          {boosted && <span className={styles.chip}>Stronger in {themeName(theme)}</span>}
          <span className={styles.how}>
            {on.how} · Right-click to alt-fire · {awake ? "G to calm" : "G to awaken"} · H for
            controls
          </span>
        </div>
      )}
      {help && on && (
        <section className={styles.controls} aria-labelledby="power-controls-title">
          <header className={styles.controlsHead}>
            <span className={styles.hintIcon}>{on.icon}</span>
            <h2 id="power-controls-title" className={styles.controlsTitle}>
              Power controls
            </h2>
          </header>
          <PowerKeys />
          <div className={styles.controlsFoot}>
            <Button size="sm" variant="secondary" onClick={dismissHelp}>
              Got it
            </Button>
          </div>
        </section>
      )}
      {on && (
        <div
          ref={badge}
          className={styles.badge}
          data-state={state}
          data-hidden={at ? "" : undefined}
          aria-hidden
        >
          <span className={styles.badgeIcon}>{on.icon}</span>
          {state === "calm" ? (
            <kbd className={styles.key}>G</kbd>
          ) : (
            <span className={styles.badgeText}>
              {state === "waking" ? "Awakening" : "Awakened"}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
