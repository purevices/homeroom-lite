import {
  Users,
  BookOpen,
  Heart,
  Calculator,
  Wrench,
  Globe,
  FlaskConical,
  Languages,
  HeartPulse,
  Laptop,
  Apple,
  Utensils,
  CircleDashed,
  type LucideIcon,
} from "lucide-react";

export type SlotKind = "class" | "break" | "vacant";

export type ClassItem = {
  id: string;
  name: string;
  start: string;
  end: string;
  icon: LucideIcon;
  hue: number;
  kind: SlotKind;
};

type Subject = { name: string; icon: LucideIcon; hue: number; kind: SlotKind };

const SUBJECTS: Record<string, Subject> = {
  homeroom: { name: "Homeroom", icon: Users, hue: 40, kind: "class" },
  english: { name: "English", icon: Languages, hue: 205, kind: "class" },
  filipino: { name: "Filipino", icon: BookOpen, hue: 25, kind: "class" },
  mapeh: { name: "MAPEH", icon: HeartPulse, hue: 330, kind: "class" },
  math: { name: "Math", icon: Calculator, hue: 260, kind: "class" },
  values: { name: "Values Education", icon: Heart, hue: 165, kind: "class" },
  ict: { name: "ICT", icon: Laptop, hue: 190, kind: "class" },
  science: { name: "Science", icon: FlaskConical, hue: 145, kind: "class" },
  tle: { name: "TLE", icon: Wrench, hue: 300, kind: "class" },
  ap: { name: "AP", icon: Globe, hue: 85, kind: "class" },
  health: { name: "Health break", icon: Apple, hue: 150, kind: "break" },
  lunch: { name: "Lunch break", icon: Utensils, hue: 15, kind: "break" },
  vacant: { name: "Vacant", icon: CircleDashed, hue: 250, kind: "vacant" },
};

/** Time slot for each row, in order. */
const TIMES: [string, string][] = [
  ["07:00", "08:00"],
  ["08:00", "09:00"],
  ["09:00", "09:10"],
  ["09:10", "10:10"],
  ["10:10", "11:10"],
  ["11:10", "12:10"],
  ["12:10", "12:40"],
  ["12:40", "13:40"],
  ["13:40", "14:40"],
];

/** One column per day, one entry per row in TIMES. */
const GRID: string[][] = [
  // Monday
  ["homeroom", "filipino", "health", "values", "math", "tle", "lunch", "ap", "science"],
  // Tuesday
  ["english", "mapeh", "health", "filipino", "science", "tle", "lunch", "ap", "math"],
  // Wednesday
  ["vacant", "math", "health", "science", "ict", "english", "lunch", "mapeh", "filipino"],
  // Thursday
  ["ict", "values", "health", "vacant", "tle", "science", "lunch", "english", "mapeh"],
  // Friday
  ["ict", "filipino", "health", "ap", "values", "mapeh", "lunch", "english", "math"],
];

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"] as const;

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] as const;

/** SCHEDULE[dayIndex] is that day's rows, top to bottom. */
export const SCHEDULE: ClassItem[][] = GRID.map((column, dayIndex) =>
  column.map((key, rowIndex) => {
    const subject = SUBJECTS[key] ?? SUBJECTS["vacant"]!;
    const [start, end] = TIMES[rowIndex]!;
    return {
      id: `${DAYS[dayIndex]}-${key}-${start}`,
      name: subject.name,
      start,
      end,
      icon: subject.icon,
      hue: subject.hue,
      kind: subject.kind,
    } satisfies ClassItem;
  }),
);

/** The real classes on a day, breaks and vacant periods left out. */
export function classesOn(dayIdx: number): ClassItem[] {
  return (SCHEDULE[dayIdx] ?? []).filter((s) => s.kind === "class");
}

function clockOf(now: Date): string {
  return `${String(now.getUTCHours()).padStart(2, "0")}:${String(now.getUTCMinutes()).padStart(2, "0")}`;
}

// Represent the Qatar wall clock with UTC getters so the PC's time zone cannot shift it.
export function qatarClock(now = new Date()): Date {
  return new Date(now.getTime() + 3 * 60 * 60 * 1000);
}

/** The class that comes next on a day, or the first one if none is left. */
export function nextClass(dayIdx: number, now: Date | null): ClassItem | null {
  const list = classesOn(dayIdx);
  if (!list.length) return null;
  if (!now) return list[0]!;
  const today = (now.getUTCDay() + 6) % 7;
  if (today === dayIdx) {
    const upcoming = list.find((c) => c.start > clockOf(now));
    if (upcoming) return upcoming;
  }
  return list[0]!;
}

/** Next occurrence of a class start on the given weekday (0=Mon). */
export function nextStart(now: Date, dayIdx: number, hhmm: string): Date {
  const [h, m] = hhmm.split(":").map(Number);
  const d = new Date(now);
  const today = (now.getUTCDay() + 6) % 7;
  let add = dayIdx - today;
  d.setUTCHours(h ?? 0, m ?? 0, 0, 0);
  if (add < 0 || (add === 0 && d <= now)) add += 7;
  d.setUTCDate(d.getUTCDate() + add);
  return d;
}

export function isTeamsLink(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return u.protocol === "https:" && /(^|\.)teams\.(microsoft|live)\.com$/.test(u.hostname);
  } catch {
    return false;
  }
}
