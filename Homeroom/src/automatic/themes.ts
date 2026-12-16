import { useEffect, useState } from "react";

// Colors live in styles/tokens.css under [data-theme="…"]; the scenes live in scenes/shaders.ts.
export const THEMES = [
  { id: "rain", name: "Rain", note: "Drops on the window, city lights behind" },
  { id: "fire", name: "Fire", note: "A low fire that sometimes roars" },
  { id: "snow", name: "Snow", note: "Quiet flakes over a sleeping town" },
  { id: "aurora", name: "Aurora", note: "Northern lights over the ridge" },
  { id: "fireflies", name: "Fireflies", note: "Summer dusk at the edge of the trees" },
  { id: "sakura", name: "Sakura", note: "Cherry petals on the spring wind" },
  { id: "ocean", name: "Ocean", note: "Sunlight through deep water" },
  { id: "storm", name: "Storm", note: "Heavy cloud and the odd lightning strike" },
  { id: "night-sky", name: "Night Sky", note: "The Milky Way, and a meteor if you're lucky" },
  { id: "desert", name: "Desert", note: "Dunes at dusk, sand on the wind" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

const key = "homeroom.automatic.theme";
const fallback: ThemeId = "rain";

function stored(): ThemeId {
  try {
    const saved = localStorage.getItem(key);
    return THEMES.find((t) => t.id === saved)?.id ?? fallback;
  } catch {
    return fallback; // storage can be off in embedded webviews
  }
}

export function useTheme() {
  const [theme, setTheme] = useState<ThemeId>(stored);
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem(key, theme);
    } catch {
      /* theme still applies for this session */
    }
  }, [theme]);
  return [theme, setTheme] as const;
}
