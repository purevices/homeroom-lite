import { Button } from "../components/hr/Button";
import { Segmented } from "../components/hr/Segmented";
import { Slider } from "../components/hr/Slider";
import { RotateCcw } from "lucide-react";
import { THEMES, type ThemeId } from "./themes";
import { uiSound } from "./audio/sounds";
import {
  DEFAULT_EFFECTS,
  resetEffects,
  setEffects,
  useEffects,
  type Often,
} from "./scenes/effects";
import styles from "./Pages.module.css";

const OFTEN_OPTIONS: { value: Often; label: string }[] = [
  { value: "never", label: "Never" },
  { value: "rarely", label: "Rarely" },
  { value: "sometimes", label: "Sometimes" },
  { value: "often", label: "Often" },
];

/** The selected theme's effects, saved for that theme and applied as they change. */
export function EffectsSettings({ theme }: { theme: ThemeId }) {
  const fx = useEffects(theme);
  const name = THEMES.find((t) => t.id === theme)?.name ?? "Theme";
  const set = (change: Partial<typeof fx>) => {
    if (!("often" in change)) uiSound("step");
    setEffects(theme, change);
  };
  const isDefault = (Object.keys(DEFAULT_EFFECTS) as (keyof typeof fx)[]).every(
    (k) => fx[k] === DEFAULT_EFFECTS[k],
  );
  return (
    <div className={styles.effects}>
      <div className={styles.effectsHead}>
        <h3 className={styles.effectsTitle}>{name} effects</h3>
        <Button
          variant="ghost"
          size="sm"
          icon={<RotateCcw aria-hidden />}
          isDisabled={isDefault}
          onClick={() => resetEffects(theme)}
        >
          Reset
        </Button>
      </div>

      <div className={styles.effectsField}>
        <p className={styles.effectsLabel}>How often it comes alive</p>
        <Segmented
          id={`often-${theme}`}
          label="How often it comes alive"
          options={OFTEN_OPTIONS}
          value={fx.often}
          onSelect={(often) => set({ often })}
        />
        <p className={styles.effectsHelper}>
          Chances at class start, when you join, when the window opens, and now and then.
        </p>
      </div>

      <Slider
        label="Amount (%)"
        value={fx.amount}
        min={0}
        max={300}
        step={10}
        helper="How many across the window. 0 turns them off."
        onChange={(amount) => set({ amount })}
      />
      <Slider
        label="Size (%)"
        value={fx.size}
        min={50}
        max={250}
        step={10}
        onChange={(size) => set({ size })}
      />
      <Slider
        label="Speed (%)"
        value={fx.speed}
        min={25}
        max={250}
        step={5}
        onChange={(speed) => set({ speed })}
      />
      <Slider
        label="Randomness"
        value={fx.randomness}
        min={0}
        max={100}
        step={5}
        helper="0 makes them all alike, 100 very mixed."
        onChange={(randomness) => set({ randomness })}
      />
      <Slider
        label="Wind"
        value={fx.wind}
        min={-100}
        max={100}
        step={5}
        helper="Below 0 they drift left, above 0 right."
        onChange={(wind) => set({ wind })}
      />
      <Slider
        label="Visibility (%)"
        value={fx.visibility}
        min={0}
        max={100}
        step={5}
        onChange={(visibility) => set({ visibility })}
      />
    </div>
  );
}
