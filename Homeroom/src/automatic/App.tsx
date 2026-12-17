import { useEffect, useLayoutEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronLeft, ChevronRight, Hash } from "lucide-react";
import { classesOn, qatarClock, type ClassItem } from "../components/classbell/data";
import { sendDesktopRequest, useDesktopState } from "../components/classbell/desktop";
import { Badge } from "../components/hr/Badge";
import { Button } from "../components/hr/Button";
import { DAY_NAMES, liveSlot, nextSlot, slotFor, weekday } from "./schedule";
import { PAGES, useJoin, useMedia, type Page, type Selection } from "./status";
import { useTheme } from "./themes";
import { attachSounds } from "./audio/sounds";
import { useSceneTriggers } from "./scenes/triggers";
import { Ambient } from "./scenes/Ambient";
import { PowerLayer } from "./scenes/PowerLayer";
import { Powers } from "./Powers";
import { TopBar } from "./TopBar";
import { Rail } from "./Rail";
import { ClassList } from "./ClassList";
import { SidePanel } from "./SidePanel";
import { Home } from "./Home";
import { TeamsPage } from "./TeamsPage";
import { SettingsPage } from "./SettingsPage";
import "../styles/tokens.css";
import "./base.css";
import styles from "./App.module.css";

function useQatarNow() {
  const [now, setNow] = useState(qatarClock);
  useEffect(() => {
    let timer = 0;
    const update = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      setNow(qatarClock());
      timer = window.setTimeout(update, 60000 - (Date.now() % 60000));
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return now;
}

/** Docked when the window is wide enough, floating over the main panel when it is not. */
function usePanel(query: string) {
  const wide = useMedia(query);
  const [open, setOpen] = useState(wide);
  useEffect(() => setOpen(wide), [wide]);
  const mode = !open ? "hidden" : wide ? "dock" : "overlay";
  return { open, mode, setOpen } as const;
}

const SCHOOL_DAYS = 5;

export function App({ initialPage = "home" }: { initialPage?: Page } = {}) {
  const desktop = useDesktopState();
  const now = useQatarNow();
  const [theme, setTheme] = useTheme();
  const [page, setPage] = useState<Page>(initialPage);
  const [selection, setSelection] = useState<Selection>(null);
  const { joining, join } = useJoin(desktop);
  const reduceMotion = useReducedMotion();
  const list = usePanel("(min-width: 900px)");
  const side = usePanel("(min-width: 1180px)");

  const live = liveSlot(now);
  const next = nextSlot(now);
  const featured = live ?? next;
  const today = weekday(now);
  const day = selection?.day ?? featured.day;
  const picked = selection?.itemId
    ? classesOn(selection.day).find((item) => item.id === selection.itemId)
    : undefined;
  const shown = picked ? slotFor(now, picked, day) : featured;
  const mode = picked ? "picked" : live ? "live" : "next";
  const current = PAGES.find((p) => p.id === page);
  useSceneTriggers(live?.item.id ?? null, desktop?.status ?? null, theme);
  // Arm sound before the wheel registers its window-level pointerdown handler.
  useLayoutEffect(attachSounds, []);

  // Tell the host the first frame is painted, so it can show the window without a blank flash.
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => sendDesktopRequest({ action: "ready" }));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, []);

  // A settings error belongs to the action that caused it; leaving the page drops it.
  useEffect(() => {
    sendDesktopRequest({ action: "clearError" });
  }, [page]);

  // Escape closes whichever panel is floating.
  const listFloating = list.mode === "overlay";
  const sideFloating = side.mode === "overlay";
  const { setOpen: setListOpen } = list;
  const { setOpen: setSideOpen } = side;
  useEffect(() => {
    if (!listFloating && !sideFloating) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (listFloating) setListOpen(false);
      if (sideFloating) setSideOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [listFloating, sideFloating, setListOpen, setSideOpen]);

  const navigate = (target: Page) => {
    setPage(target);
    if (sideFloating) side.setOpen(false);
  };
  const selectDay = (index: number) => {
    setSelection(index === featured.day ? null : { day: index, itemId: null });
    setPage("home");
  };
  const pick = (index: number, item: ClassItem) => {
    const same = picked?.id === item.id && day === index;
    setSelection(
      same
        ? index === featured.day
          ? null
          : { day: index, itemId: null }
        : { day: index, itemId: item.id },
    );
    setPage("home");
    if (listFloating) list.setOpen(false);
  };
  const stepDay = (delta: number) => selectDay((day + delta + SCHOOL_DAYS) % SCHOOL_DAYS);

  return (
    <div
      className={styles.shell}
      data-list={list.mode}
      data-side={side.mode}
      data-linked-subjects={desktop?.linkedSubjects.length}
    >
      <TopBar
        desktop={desktop}
        page={page}
        onNavigate={navigate}
        isSideOpen={side.open}
        onToggleSide={() => side.setOpen(!side.open)}
      />
      <Rail
        page={page}
        onNavigate={navigate}
        now={now}
        isListOpen={list.open}
        onToggleList={() => list.setOpen(!list.open)}
      />
      {list.open && (
        <ClassList
          id="class-list"
          now={now}
          live={live}
          desktop={desktop}
          day={day}
          shownId={shown.item.id}
          onSelectDay={selectDay}
          onSelectClass={pick}
        />
      )}

      <main className={styles.main} data-page={page}>
        <header className={styles.head}>
          {page === "home" ? (
            <>
              <Hash className={styles.headIcon} aria-hidden />
              <h1 className={styles.headTitle}>{DAY_NAMES[day]}</h1>
              {day === today && <Badge>Today</Badge>}
              <span className={styles.headActions}>
                <Button
                  variant="ghost"
                  size="sm"
                  shape="round"
                  aria-label="Previous day"
                  title="Previous day"
                  icon={<ChevronLeft aria-hidden />}
                  onClick={() => stepDay(-1)}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  shape="round"
                  aria-label="Next day"
                  title="Next day"
                  icon={<ChevronRight aria-hidden />}
                  onClick={() => stepDay(1)}
                />
              </span>
            </>
          ) : (
            <>
              {current && <current.icon className={styles.headIcon} aria-hidden />}
              <h1 className={styles.headTitle}>{current?.label ?? "Home"}</h1>
            </>
          )}
        </header>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={page}
            className={styles.page}
            initial={reduceMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? {} : { opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
          >
            {page === "home" && (
              <Home
                now={now}
                live={live}
                desktop={desktop}
                theme={theme}
                day={day}
                shown={shown}
                mode={mode}
                joining={joining}
                onJoin={join}
                onPick={pick}
                onBack={() => setSelection(null)}
                onNavigate={navigate}
              />
            )}
            {page === "teams" && <TeamsPage desktop={desktop} joining={joining} onJoin={join} />}
            {page === "settings" && (
              <SettingsPage desktop={desktop} theme={theme} onTheme={setTheme} />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {side.open && (
        <SidePanel
          id="status-panel"
          now={now}
          live={live}
          next={next}
          desktop={desktop}
          joining={joining}
          onJoin={join}
          onNavigate={navigate}
        />
      )}

      {(listFloating || sideFloating) && (
        <div
          className={styles.scrim}
          aria-hidden
          onClick={() => {
            list.setOpen(list.mode === "dock");
            side.setOpen(side.mode === "dock");
          }}
        />
      )}
      <Ambient theme={theme} />
      <PowerLayer theme={theme} />
      <Powers theme={theme} />
    </div>
  );
}
