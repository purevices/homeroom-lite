import { useRef } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, CornerUpLeft, Link2Off, Play } from "lucide-react";
import { classesOn, type ClassItem } from "../components/classbell/data";
import type { DesktopState } from "../components/classbell/desktop";
import { Badge } from "../components/hr/Badge";
import { Button } from "../components/hr/Button";
import { Glass } from "../components/hr/Glass";
import { EmptyState } from "../components/hr/EmptyState";
import { Equalizer } from "./Equalizer";
import { Scene } from "./scenes/Scene";
import { DAY_NAMES, fromNow, weekday, type Slot } from "./schedule";
import { hhmm, type Page } from "./status";
import type { ThemeId } from "./themes";
import styles from "./Home.module.css";

type Props = {
  now: Date;
  live: Slot | null;
  desktop: DesktopState | null;
  theme: ThemeId;
  day: number;
  shown: Slot;
  mode: "live" | "next" | "picked";
  joining: string | null;
  onJoin: (name: string) => void;
  onPick: (day: number, item: ClassItem) => void;
  onBack: () => void;
  onNavigate: (page: Page) => void;
};

export function Home(props: Props) {
  const {
    now,
    live,
    desktop,
    theme,
    day,
    shown,
    mode,
    joining,
    onJoin,
    onPick,
    onBack,
    onNavigate,
  } = props;
  const reduceMotion = useReducedMotion();
  const textRef = useRef<HTMLDivElement>(null);
  const hasLink = (name: string) => desktop?.linkedSubjects.includes(name) ?? false;
  const today = weekday(now);
  const time = hhmm(now);
  const items = classesOn(day);
  const linked = hasLink(shown.item.name);

  return (
    <div className={styles.home}>
      <section
        className={styles.hero}
        data-live={mode === "live" || undefined}
        aria-label={mode === "live" ? "Live now" : mode === "next" ? "Up next" : "Selected class"}
      >
        <Scene theme={theme} shadeRef={textRef} />
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={shown.item.id + mode}
            className={styles.cover}
            data-glass-host=""
            initial={reduceMotion ? false : { opacity: 0, scale: 0.86, rotate: -4 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            exit={reduceMotion ? {} : { opacity: 0, scale: 0.92 }}
            transition={{ type: "spring", stiffness: 260, damping: 22 }}
          >
            <Glass still />
            <shown.item.icon aria-hidden />
          </motion.div>
        </AnimatePresence>

        <div className={styles.heroText} ref={textRef}>
          <p className={styles.eyebrow}>
            {mode === "live" && <Equalizer />}
            {mode === "live" ? "Live now" : mode === "next" ? "Up next" : "Selected"}
          </p>
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={shown.item.id}
              className={styles.title}
              initial={reduceMotion ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? {} : { opacity: 0, y: -8 }}
              transition={{ duration: 0.26, ease: [0.2, 0, 0, 1] }}
            >
              {shown.item.name}
            </motion.p>
          </AnimatePresence>
          <p className={styles.meta}>
            <span className={styles.strong}>{DAY_NAMES[shown.day]}</span>
            <span>
              {shown.item.start}–{shown.item.end}
            </span>
            <span>
              {mode === "live"
                ? `ends ${fromNow(shown.end.getTime() - now.getTime())}`
                : `starts ${fromNow(shown.start.getTime() - now.getTime())}`}
            </span>
          </p>
          <div className={styles.actions}>
            <span className={mode === "live" ? styles.playLive : undefined}>
              <Button
                variant="primary"
                size="lg"
                shape="round"
                aria-label={`Join ${shown.item.name} in Teams`}
                title={linked ? `Join ${shown.item.name} now` : "No link saved for this class"}
                icon={<Play fill="currentColor" aria-hidden />}
                isLoading={joining === shown.item.name}
                isDisabled={!desktop || !linked}
                onClick={() => onJoin(shown.item.name)}
              />
            </span>
            {linked ? (
              <span className={styles.chip}>
                <Check aria-hidden /> Link saved
              </span>
            ) : (
              <Button
                size="sm"
                variant="quiet"
                isLoading={!desktop}
                onClick={() => onNavigate("teams")}
              >
                {desktop ? "Add a Teams link" : "Checking links…"}
              </Button>
            )}
            {mode === "picked" && (
              <Button
                variant="ghost"
                size="sm"
                icon={<CornerUpLeft aria-hidden />}
                onClick={onBack}
                className={styles.back}
              >
                Back to {live ? "live" : "up next"}
              </Button>
            )}
          </div>
        </div>
      </section>

      {items.length === 0 ? (
        <EmptyState
          heading="No classes"
          line="Nothing on this day. Pick a school day on the left."
        />
      ) : (
        <ul className={styles.tiles} aria-label={`${DAY_NAMES[day]} classes`}>
          {items.map((item, index) => {
            const Icon = item.icon;
            const isLive = live?.item.id === item.id;
            const isShown = shown.item.id === item.id && shown.day === day;
            const isPast = !isLive && day === today && item.end <= time;
            const itemLinked = !desktop || hasLink(item.name);
            return (
              <motion.li
                key={`${day}-${item.id}`}
                initial={reduceMotion ? false : { opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: index * 0.02, duration: 0.2 }}
              >
                <button
                  type="button"
                  className={styles.tile}
                  data-live={isLive || undefined}
                  data-past={isPast || undefined}
                  aria-pressed={isShown}
                  aria-label={`${item.name}, ${item.start} to ${item.end}${isLive ? ", live now" : ""}${itemLinked ? "" : ", no Teams link"}`}
                  onClick={() => onPick(day, item)}
                >
                  <span className={styles.tileTop}>
                    {isLive ? (
                      <Badge variant="live">Live</Badge>
                    ) : (
                      <span className={styles.tileTime}>{item.start}</span>
                    )}
                    {!itemLinked && <Link2Off className={styles.noLink} aria-hidden />}
                  </span>
                  <span className={styles.tileIcon} data-glass-host="">
                    <Glass trigger="button" blur={4} />
                    <Icon aria-hidden />
                  </span>
                  <span className={styles.tileName}>{item.name}</span>
                </button>
              </motion.li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
