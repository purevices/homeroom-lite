import type { ReactNode } from "react";
import styles from "./EmptyState.module.css";

type Props = { icon?: ReactNode; heading: string; line: string; action?: ReactNode };

/** Zero data: a heading, one line, at most one action. */
export function EmptyState({ icon, heading, line, action }: Props) {
  return (
    <div className={styles.empty}>
      {icon && (
        <span className={styles.icon} aria-hidden>
          {icon}
        </span>
      )}
      <p className={styles.heading}>{heading}</p>
      <p className={styles.line}>{line}</p>
      {action}
    </div>
  );
}
