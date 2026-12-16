import { SCHEDULE, classesOn, nextStart, type ClassItem } from "../components/classbell/data";

/** A class pinned to a real start and end on the Qatar clock (UTC getters, see qatarClock). */
export type Slot = { item: ClassItem; day: number; start: Date; end: Date };

export function weekday(now: Date) {
  return (now.getUTCDay() + 6) % 7; // 0 = Monday … 6 = Sunday
}

const MONTH = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" });

/**
 * The calendar date of a school day (0 = Monday) in the week on show: this week on school days,
 * next week on the weekend, when the list is about the coming week. Plain day arithmetic on the
 * Qatar clock (UTC getters), so it holds across months, years and leap days.
 */
export function dateOf(now: Date, day: number) {
  const today = weekday(now);
  const offset = day - today + (today > 4 ? 7 : 0);
  const date = new Date(now.getTime() + offset * 86_400_000);
  return { month: MONTH.format(date), date: date.getUTCDate() };
}

function minutes(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

function slotAt(item: ClassItem, day: number, start: Date): Slot {
  const end = new Date(start.getTime() + (minutes(item.end) - minutes(item.start)) * 60000);
  return { item, day, start, end };
}

/** The class happening right now, if any. */
export function liveSlot(now: Date): Slot | null {
  const day = weekday(now);
  if (day > 4) return null;
  const clock = now.getUTCHours() * 60 + now.getUTCMinutes();
  const item = classesOn(day).find((c) => minutes(c.start) <= clock && clock < minutes(c.end));
  if (!item) return null;
  const start = new Date(now);
  start.setUTCHours(0, minutes(item.start), 0, 0);
  return slotAt(item, day, start);
}

/** The next class to start, across the whole week. */
export function nextSlot(now: Date): Slot {
  let best: Slot | null = null;
  SCHEDULE.forEach((_, day) =>
    classesOn(day).forEach((item) => {
      const start = nextStart(now, day, item.start);
      if (!best || start < best.start) best = slotAt(item, day, start);
    }),
  );
  return best ?? slotAt(classesOn(0)[0]!, 0, nextStart(now, 0, classesOn(0)[0]!.start));
}

/** The upcoming start of a given class on its day. */
export function slotFor(now: Date, item: ClassItem, day: number): Slot {
  const live = liveSlot(now);
  if (live && live.item.id === item.id) return live;
  return slotAt(item, day, nextStart(now, day, item.start));
}

export function fromNow(ms: number) {
  const total = Math.max(0, Math.round(ms / 60000));
  if (total < 1) return "now";
  if (total < 60) return `in ${total} min`;
  const days = Math.floor(total / 1440),
    hours = Math.floor((total % 1440) / 60),
    mins = total % 60;
  if (days >= 1) return `in ${days}d ${hours}h`;
  return `in ${hours}h${mins ? ` ${mins}m` : ""}`;
}

export function clock(date: Date) {
  return `${String(date.getUTCHours()).padStart(2, "0")}:${String(date.getUTCMinutes()).padStart(2, "0")}`;
}

export const DAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;
