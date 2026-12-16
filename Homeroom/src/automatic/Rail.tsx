import { motion } from "motion/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { clock } from "./schedule";
import { PAGES, type Page } from "./status";
import styles from "./Rail.module.css";

type Props = {
  page: Page;
  onNavigate: (page: Page) => void;
  now: Date;
  isListOpen: boolean;
  onToggleList: () => void;
};

/** The thin column of page icons on the left, with the class list toggle on top. */
export function Rail({ page, onNavigate, now, isListOpen, onToggleList }: Props) {
  return (
    <aside className={styles.rail}>
      <button
        type="button"
        className={styles.toggle}
        aria-label={isListOpen ? "Hide class list" : "Show class list"}
        aria-expanded={isListOpen}
        aria-controls="class-list"
        title={isListOpen ? "Hide class list" : "Show class list"}
        onClick={onToggleList}
      >
        {isListOpen ? <ChevronLeft aria-hidden /> : <ChevronRight aria-hidden />}
      </button>

      <span className={styles.rule} aria-hidden />

      <nav aria-label="Pages" className={styles.nav}>
        {PAGES.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={styles.item}
            aria-current={page === id ? "page" : undefined}
            aria-label={label}
            title={label}
            onClick={() => onNavigate(id)}
          >
            {page === id && (
              <motion.span
                layoutId="rail-active"
                className={styles.marker}
                transition={{ type: "spring", stiffness: 520, damping: 40 }}
              />
            )}
            <Icon aria-hidden />
          </button>
        ))}
      </nav>

      <time className={styles.clock} title="Qatar time" dateTime={now.toISOString()}>
        {clock(now)}
      </time>
    </aside>
  );
}
