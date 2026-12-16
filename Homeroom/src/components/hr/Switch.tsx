import { useEffect, useId, useState, type ReactNode } from "react";
import { Switch as GlassSwitch } from "../liquid-glass/controls/Switch";
import "../liquid-glass/glass.css";
import styles from "./Switch.module.css";

type Props = {
  label: ReactNode;
  helper?: ReactNode;
  isChecked: boolean;
  onChange: (checked: boolean) => void;
  isDisabled?: boolean;
  /** Show the label small and dim, e.g. in the now bar. */
  isCompact?: boolean;
};

/** The track colour while on, from tokens.css (the glass needs a real colour, not a variable). */
function useOnColor() {
  const [color, setColor] = useState<string>();
  useEffect(() => {
    const value = getComputedStyle(document.documentElement).getPropertyValue("--switch-on");
    setColor(value.trim() || undefined);
  }, []);
  return color;
}

/**
 * Immediate on/off, as a liquid-glass switch (components/liquid-glass, MIT): the knob swells
 * into a clear lens as it crosses, and it can be dragged or flicked. Keyboard, role and focus
 * come from UI SDK underneath. Use a Checkbox for choices that wait for a Save button.
 */
export function Switch({ label, helper, isChecked, onChange, isDisabled, isCompact }: Props) {
  const helperId = useId();
  const color = useOnColor();
  return (
    // The row is the label: clicking the words flips the switch, and they name it.
    <label
      className={styles.row}
      data-compact={isCompact || undefined}
      data-disabled={isDisabled || undefined}
    >
      <span className={styles.text}>
        <span className={styles.label}>{label}</span>
        {helper && !isCompact && (
          <span id={helperId} className={styles.helper}>
            {helper}
          </span>
        )}
      </span>
      <GlassSwitch
        label=""
        theme="dark"
        size="md"
        checked={isChecked}
        onChange={onChange}
        disabled={!!isDisabled}
        {...(color ? { color } : {})}
      />
    </label>
  );
}
