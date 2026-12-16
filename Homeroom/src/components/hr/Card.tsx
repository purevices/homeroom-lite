import type { ReactNode } from "react";
import styles from "./Card.module.css";

type Props = {
  title?: ReactNode;
  helper?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
};

/** Grouped content on a border. No shadow, never inside another Card. */
export function Card({ title, helper, actions, children, className }: Props) {
  return (
    <section className={[styles.card, className].filter(Boolean).join(" ")}>
      {(title || actions) && (
        <header className={styles.head}>
          <div>
            {title && <h2 className={styles.title}>{title}</h2>}
            {helper && <p className={styles.helper}>{helper}</p>}
          </div>
          {actions && <div className={styles.actions}>{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}
