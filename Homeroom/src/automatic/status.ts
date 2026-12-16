import { useEffect, useState } from "react";
import { House, Settings, Video, type LucideIcon } from "lucide-react";
import { SCHEDULE } from "../components/classbell/data";
import { sendDesktopRequest, type DesktopState } from "../components/classbell/desktop";
import { DAY_NAMES, weekday, type Slot } from "./schedule";

/** Every subject once, A to Z. */
export const CLASSES = [
  ...new Map(
    SCHEDULE.flat()
      .filter((c) => c.kind === "class")
      .map((c) => [c.name, c]),
  ).values(),
].sort((a, b) => a.name.localeCompare(b.name));

export type Page = "home" | "teams" | "settings";

export const PAGES: { id: Page; label: string; icon: LucideIcon }[] = [
  { id: "home", label: "Home", icon: House },
  { id: "teams", label: "Teams", icon: Video },
  { id: "settings", label: "Settings", icon: Settings },
];

/** What is selected in the list and on Home. null follows the live or next class. */
export type Selection = { day: number; itemId: string | null } | null;

export function hhmm(now: Date) {
  return `${String(now.getUTCHours()).padStart(2, "0")}:${String(now.getUTCMinutes()).padStart(2, "0")}`;
}

export function dayLabel(now: Date, day: number) {
  const today = weekday(now);
  return day === today ? "today" : day === (today + 1) % 7 ? "tomorrow" : DAY_NAMES[day];
}

/** One sentence on what Homeroom will do next. */
export function plan(desktop: DesktopState | null, next: Slot, now: Date) {
  if (!desktop) return "Connecting to Homeroom…";
  if (desktop.status) return desktop.status;
  if (!desktop.autoJoin) return "Auto-join is paused. Classes won't open by themselves.";
  if (!desktop.linkedSubjects.includes(next.item.name))
    return `No Teams link for ${next.item.name} yet. Add one in Teams.`;
  const sameDay = weekday(now) === next.day;
  const when = sameDay
    ? `at ${next.item.start}`
    : `${dayLabel(now, next.day)} at ${next.item.start}`;
  return `Opens ${next.item.name} in Teams ${when}, mic and camera off.`;
}

/** Join a class now. The spinner clears after a few seconds; the host reports the result in status. */
export function useJoin(desktop: DesktopState | null) {
  const [joining, setJoining] = useState<string | null>(null);
  useEffect(() => {
    if (!joining) return;
    const timer = window.setTimeout(() => setJoining(null), 4000);
    return () => window.clearTimeout(timer);
  }, [joining]);
  const join = (name: string) => {
    if (!desktop) return;
    setJoining(name);
    sendDesktopRequest({ action: "joinClass", value: name, micOn: false, cameraOn: false });
  };
  return { joining, join };
}

export function useMedia(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);
  return matches;
}
