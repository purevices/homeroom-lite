import { useEffect, useState } from "react";
import { RangeSlider } from "../liquid-glass/controls/RangeSlider";
import "../liquid-glass/glass.css";
import styles from "./Slider.module.css";

type Props = {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** A word or two under the label, e.g. what the ends of the track mean. */
  helper?: string;
};

/** The fill colour from tokens.css (the glass needs a real colour, not a variable). */
function useFill() {
  const [color, setColor] = useState<string>();
  useEffect(() => {
    const value = getComputedStyle(document.documentElement).getPropertyValue("--switch-on");
    setColor(value.trim() || undefined);
  }, []);
  return color;
}

/**
 * A value on a range, applied as it moves: a liquid-glass slider (components/liquid-glass, MIT)
 * whose thumb opens into a lens while held. Arrow keys, Page Up/Down and Home/End work.
 */
export function Slider({ label, value, onChange, min = 0, max = 100, step = 1, helper }: Props) {
  const fill = useFill();
  return (
    <div className={styles.slider}>
      <RangeSlider
        label={label}
        value={value}
        onChange={onChange}
        min={min}
        max={max}
        step={step}
        theme="dark"
        size="sm"
        {...(fill ? { color: fill } : {})}
      />
      {helper && <p className={styles.helper}>{helper}</p>}
    </div>
  );
}
