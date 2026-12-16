import { describe, expect, it } from "vitest";
import { dateOf } from "./schedule";

// The Qatar clock keeps local time in the UTC fields, so these are written as UTC.
const at = (iso: string) => new Date(`${iso}Z`);

describe("dateOf", () => {
  it("gives this week's dates on a school day", () => {
    const wed = at("2027-04-14T09:00:00");
    expect(dateOf(wed, 0)).toEqual({ month: "Apr", date: 12 });
    expect(dateOf(wed, 4)).toEqual({ month: "Apr", date: 16 });
  });

  it("gives next week's dates on the weekend", () => {
    expect(dateOf(at("2027-04-17T10:00:00"), 0)).toEqual({ month: "Apr", date: 19 });
    expect(dateOf(at("2027-04-18T23:59:00"), 4)).toEqual({ month: "Apr", date: 23 });
  });

  it("crosses months, years and leap days", () => {
    expect(dateOf(at("2026-12-31T08:00:00"), 4)).toEqual({ month: "Jan", date: 1 });
    expect(dateOf(at("2028-03-01T08:00:00"), 1)).toEqual({ month: "Feb", date: 29 });
    expect(dateOf(at("2029-01-01T08:00:00"), 4)).toEqual({ month: "Jan", date: 5 });
  });
});
