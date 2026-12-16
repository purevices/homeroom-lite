import type { ReactNode } from "react";
import styles from "./Badge.module.css";

type Props = {
  /** live: the LIVE tag. count: a small number over an icon. neutral: a quiet label. */
  variant?: "live" | "count" | "neutral";
  children: ReactNode;
  /** Read out instead of the visible text, e.g. "3 classes without a link". */
  label?: string;
  className?: string;
};

/** A small status tag. Never interactive; put it inside the button it describes. */
export function Badge({ variant = "neutral", children, label, className }: Props) {
  return (
    <span
      className={[styles.badge, styles[variant], className].filter(Boolean).join(" ")}
      aria-label={label}
      role={label ? "img" : undefined}
    >
      {children}
    </span>
  );
}
