import styles from "./Equalizer.module.css";

/** The "playing" bars, shown next to whatever class is live. */
export function Equalizer({ label = "Live now" }: { label?: string }) {
  return (
    <span role="img" aria-label={label} className={styles.eq}>
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}
