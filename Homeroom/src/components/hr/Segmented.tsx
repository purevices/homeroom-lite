import { motion } from "motion/react";
import styles from "./Segmented.module.css";

type Option<T extends string> = { value: T; label: string };

type Props<T extends string> = {
  label: string;
  options: readonly Option<T>[];
  value: T;
  onSelect: (value: T) => void;
  /** Unique per screen so the sliding pill does not jump between groups. */
  id: string;
  isDisabled?: boolean;
};

/** One choice from two to four, applied right away. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onSelect,
  id,
  isDisabled,
}: Props<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={styles.group}
      data-disabled={isDisabled || undefined}
    >
      {options.map((option) => {
        const isActive = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={isActive}
            disabled={isDisabled}
            onClick={() => !isActive && onSelect(option.value)}
            className={styles.option}
          >
            {isActive && (
              <motion.span
                layoutId={id}
                className={styles.pill}
                transition={{ type: "spring", stiffness: 500, damping: 38 }}
              />
            )}
            <span className={styles.text}>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
