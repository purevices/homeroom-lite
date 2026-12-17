import { useRef, type KeyboardEvent } from "react";
import { Check } from "lucide-react";
import { THEMES, type ThemeId } from "./themes";
import { uiSound } from "./audio/sounds";
import styles from "./ThemePicker.module.css";

type Props = { theme: ThemeId; onTheme: (theme: ThemeId) => void };

function Art({
  theme,
  width,
  height,
  className,
}: {
  theme: ThemeId;
  width: number;
  height: number;
  className: string;
}) {
  const url = new URL(`./stills/${theme}-${width}.png`, import.meta.url).href;
  return (
    <span className={className} data-theme={theme} data-state="ready">
      <img width={width} height={height} src={url} alt="" draggable={false} />
    </span>
  );
}

/** A big still of the chosen scene over a grid of every theme. Arrow keys move the choice. */
export function ThemePicker({ theme, onTheme }: Props) {
  const current = THEMES.find((t) => t.id === theme) ?? THEMES[0];
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const pick = (id: ThemeId) => {
    if (id !== theme) uiSound("theme");
    onTheme(id);
  };

  const onKey = (event: KeyboardEvent, index: number) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    event.preventDefault();
    const next = (index + step + THEMES.length) % THEMES.length;
    pick(THEMES[next]!.id);
    buttons.current[next]?.focus();
  };

  return (
    <div className={styles.picker}>
      <figure className={styles.preview}>
        <Art theme={current.id} width={1280} height={560} className={styles.previewArt} />
        <figcaption className={styles.caption}>
          <span className={styles.name}>{current.name}</span>
          <span className={styles.note}>{current.note}</span>
        </figcaption>
      </figure>

      <div className={styles.grid} role="radiogroup" aria-label="Theme">
        {THEMES.map((option, index) => {
          const selected = option.id === theme;
          return (
            <button
              key={option.id}
              ref={(node) => {
                buttons.current[index] = node;
              }}
              type="button"
              role="radio"
              data-own-sound=""
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              className={styles.option}
              onClick={() => pick(option.id)}
              onKeyDown={(event) => onKey(event, index)}
            >
              <span data-burn-shape="" className={styles.thumb}>
                <Art theme={option.id} width={384} height={216} className={styles.thumbArt} />
                {selected && (
                  <span className={styles.check} aria-hidden>
                    <Check />
                  </span>
                )}
              </span>
              <span className={styles.optionName}>{option.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
