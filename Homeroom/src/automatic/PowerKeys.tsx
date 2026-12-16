import styles from "./Powers.module.css";

/** Every power control, in the order you learn them. Shown once when a power is first picked (and on
 *  H), and in Settings. */
const KEYS: { keys: string[]; what: string }[] = [
  {
    keys: ["Hold click"],
    what: "Use the power. Hold longer to charge it; let go when the ring is full to burst.",
  },
  {
    keys: ["Right-click"],
    what: "Alt-fire: a fireball, a bolt from above, an ice lance, and more.",
  },
  {
    keys: ["Hold right-click"],
    what: "Open the wheel. Flick toward a power and let go to pick it.",
  },
  { keys: ["1–7"], what: "Pick a power. Q swaps back to the last one." },
  {
    keys: ["G"],
    what: "Awaken the power; it stays awake as you switch. In the Fire theme, the window burns. G again calms it.",
  },
  { keys: ["Alt"], what: "Hold to click the app under the power." },
  { keys: ["0", "Esc"], what: "Turn the power off." },
  { keys: ["H"], what: "Show these controls." },
];

export function PowerKeys() {
  return (
    <dl className={styles.keys}>
      {KEYS.map((k) => (
        <div key={k.what} className={styles.keyRow}>
          <dt className={styles.keyCaps}>
            {k.keys.map((key) => (
              <kbd key={key} className={styles.key}>
                {key}
              </kbd>
            ))}
          </dt>
          <dd className={styles.keyWhat}>{k.what}</dd>
        </div>
      ))}
    </dl>
  );
}
