import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronDown, Link2Off } from "lucide-react";
import { classesOn, DAYS, type ClassItem } from "../components/classbell/data";
import type { DesktopState } from "../components/classbell/desktop";
import { Badge } from "../components/hr/Badge";
import { DAY_NAMES, dateOf, weekday, type Slot } from "./schedule";
import { hhmm } from "./status";
import styles from "./ClassList.module.css";

type Props = {
  id: string;
  now: Date;
  live: Slot | null;
  desktop: DesktopState | null;
  day: number;
  shownId: string;
  onSelectDay: (day: number) => void;
  onSelectClass: (day: number, item: ClassItem) => void;
};

/** The week as a list: one group per school day, classes inside. */
export function ClassList({
  id,
  now,
  live,
  desktop,
  day,
  shownId,
  onSelectDay,
  onSelectClass,
}: Props) {
  const today = weekday(now);
  const time = hhmm(now);
  const reduceMotion = useReducedMotion();
  const [open, setOpen] = useState<Set<number>>(() => new Set([day]));

  // The selected day is always unfolded.
  useEffect(() => {
    setOpen((current) => (current.has(day) ? current : new Set(current).add(day)));
  }, [day]);

  const toggle = (index: number) => {
    if (index !== day) {
      onSelectDay(index);
      return;
    }
    setOpen((current) => {
      const nextOpen = new Set(current);
      if (nextOpen.has(index)) nextOpen.delete(index);
      else nextOpen.add(index);
      return nextOpen;
    });
  };

  return (
    <aside id={id} className={styles.list} aria-label="This week">
      <h2 className={styles.heading}>This week</h2>
      <ul className={styles.days}>
        {DAYS.map((short, index) => {
          const items = classesOn(index);
          const isOpen = open.has(index);
          const unlinked = desktop
            ? items.filter((c) => !desktop.linkedSubjects.includes(c.name)).length
            : 0;
          const calendar = dateOf(now, index);
          return (
            <li key={short}>
              <button
                type="button"
                className={styles.day}
                aria-expanded={isOpen}
                aria-current={day === index ? "date" : undefined}
                onClick={() => toggle(index)}
              >
                <span className={styles.dayMark}>
                  <span className={styles.calMonth}>{calendar.month}</span>
                  <span className={styles.calDate}>{calendar.date}</span>
                </span>
                <span className={styles.dayName}>{DAY_NAMES[index]}</span>
                {index === today && <Badge>Today</Badge>}
                <span className={styles.dayCount}>
                  {items.length} classes
                  {unlinked > 0 ? `, ${unlinked} without a link` : ""}
                </span>
                <ChevronDown className={styles.chevron} aria-hidden />
              </button>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.ul
                    className={styles.classes}
                    initial={reduceMotion ? false : { height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={reduceMotion ? {} : { height: 0, opacity: 0 }}
                    transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
                  >
                    {items.map((item) => {
                      const Icon = item.icon;
                      const isLive = live?.item.id === item.id;
                      const isPast = !isLive && index === today && item.end <= time;
                      const hasLink = !desktop || desktop.linkedSubjects.includes(item.name);
                      const isShown = shownId === item.id && day === index;
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            className={styles.row}
                            aria-pressed={isShown}
                            data-past={isPast || undefined}
                            aria-label={`${item.name}, ${item.start} to ${item.end}${isLive ? ", live now" : ""}${hasLink ? "" : ", no Teams link"}`}
                            onClick={() => onSelectClass(index, item)}
                          >
                            <span className={styles.icon}>
                              <Icon aria-hidden />
                            </span>
                            <span className={styles.name}>{item.name}</span>
                            <span className={styles.time}>{item.start}</span>
                            {!hasLink && <Link2Off className={styles.noLink} aria-hidden />}
                            {isLive && <Badge variant="live">Live</Badge>}
                          </button>
                        </li>
                      );
                    })}
                  </motion.ul>
                )}
              </AnimatePresence>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
