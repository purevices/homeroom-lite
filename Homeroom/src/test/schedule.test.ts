import { describe, expect, it } from "vitest";

import { SCHEDULE, WEEKDAYS, classesOn, nextClass, qatarClock } from "@/components/classbell/data";

/** The timetable exactly as given: one column per weekday, "start-end Name" per row. */
const TIMETABLE: string[][] = [
  // Monday
  [
    "07:00-08:00 Homeroom",
    "08:00-09:00 Filipino",
    "09:00-09:10 Health break",
    "09:10-10:10 Values Education",
    "10:10-11:10 Math",
    "11:10-12:10 TLE",
    "12:10-12:40 Lunch break",
    "12:40-13:40 AP",
    "13:40-14:40 Science",
  ],
  // Tuesday
  [
    "07:00-08:00 English",
    "08:00-09:00 MAPEH",
    "09:00-09:10 Health break",
    "09:10-10:10 Filipino",
    "10:10-11:10 Science",
    "11:10-12:10 TLE",
    "12:10-12:40 Lunch break",
    "12:40-13:40 AP",
    "13:40-14:40 Math",
  ],
  // Wednesday
  [
    "07:00-08:00 Vacant",
    "08:00-09:00 Math",
    "09:00-09:10 Health break",
    "09:10-10:10 Science",
    "10:10-11:10 ICT",
    "11:10-12:10 English",
    "12:10-12:40 Lunch break",
    "12:40-13:40 MAPEH",
    "13:40-14:40 Filipino",
  ],
  // Thursday
  [
    "07:00-08:00 ICT",
    "08:00-09:00 Values Education",
    "09:00-09:10 Health break",
    "09:10-10:10 Vacant",
    "10:10-11:10 TLE",
    "11:10-12:10 Science",
    "12:10-12:40 Lunch break",
    "12:40-13:40 English",
    "13:40-14:40 MAPEH",
  ],
  // Friday
  [
    "07:00-08:00 ICT",
    "08:00-09:00 Filipino",
    "09:00-09:10 Health break",
    "09:10-10:10 AP",
    "10:10-11:10 Values Education",
    "11:10-12:10 MAPEH",
    "12:10-12:40 Lunch break",
    "12:40-13:40 English",
    "13:40-14:40 Math",
  ],
];

const asText = (dayIdx: number) => SCHEDULE[dayIdx]!.map((s) => `${s.start}-${s.end} ${s.name}`);

describe("Timetable", () => {
  it("lists the five weekdays", () => {
    expect([...WEEKDAYS]).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]);
  });

  it("shows the exact classes for every day", () => {
    TIMETABLE.forEach((column, dayIdx) => {
      expect(asText(dayIdx), WEEKDAYS[dayIdx]).toEqual(column);
    });
  });

  it("marks breaks and vacant periods so they cannot be joined", () => {
    SCHEDULE.forEach((rows, dayIdx) => {
      rows.forEach((slot) => {
        const expected = TIMETABLE[dayIdx]!.find((r) => r.startsWith(`${slot.start}-`))!.includes(
          "break",
        )
          ? "break"
          : slot.name === "Vacant"
            ? "vacant"
            : "class";
        expect(slot.kind, `${WEEKDAYS[dayIdx]} ${slot.name}`).toBe(expected);
        expect(slot).not.toHaveProperty("link");
      });
    });
  });

  it("picks the next class on a day, skipping breaks and vacant periods", () => {
    // Wednesday 2 Dec 2026 at 09:30 -> the next class that starts later is ICT at 10:10
    const wed = qatarClock(new Date("2026-12-02T06:30:00Z"));
    expect(nextClass(2, wed)?.name).toBe("ICT");
    expect(nextClass(2, qatarClock(new Date("2026-12-02T11:00:00Z")))?.name).toBe("Math");
    expect(classesOn(2).map((c) => c.name)).toEqual([
      "Math",
      "Science",
      "ICT",
      "English",
      "MAPEH",
      "Filipino",
    ]);
  });
});
