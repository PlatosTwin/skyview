/**
 * Julian Date conversions (Meeus, "Astronomical Algorithms", ch. 7).
 *
 * Conventions (see SPEC.md):
 * - Astronomical year numbering: 1 BCE = year 0, 2 BCE = year -1, etc.
 * - Dates before 1582-10-15 are Julian-calendar dates; on/after, Gregorian.
 *   Each stored event carries its own `calendar` tag rather than relying on
 *   an implicit cutover, since historical sources disagree at the seam.
 * - 1 light-year = distance travelled in one Julian year of 365.25 days.
 */

export type Calendar = "julian" | "gregorian";

export interface CivilDate {
  year: number; // astronomical year numbering (1 BCE = 0)
  month: number; // 1-12
  day: number; // 1-31, may carry a fractional part to encode time of day
  calendar: Calendar;
}

/**
 * Convert a civil calendar date to a Julian Date.
 * Meeus algorithm; valid for the whole astronomical year range we care about.
 */
export function toJD({ year, month, day, calendar }: CivilDate): number {
  let y = year;
  let m = month;
  if (m <= 2) {
    y -= 1;
    m += 12;
  }

  let b = 0;
  if (calendar === "gregorian") {
    const a = Math.floor(y / 100);
    b = 2 - a + Math.floor(a / 4);
  }

  return (
    Math.floor(365.25 * (y + 4716)) +
    Math.floor(30.6001 * (m + 1)) +
    day +
    b -
    1524.5
  );
}

/** JD for a JS Date's UTC instant (always Gregorian; valid for any modern date). */
export function jdFromDateUTC(date: Date): number {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const day =
    date.getUTCDate() +
    (date.getUTCHours() +
      date.getUTCMinutes() / 60 +
      (date.getUTCSeconds() + date.getUTCMilliseconds() / 1000) / 3600) /
      24;
  return toJD({ year, month, day, calendar: "gregorian" });
}

/** JD of "now" (or a supplied instant), UTC, Gregorian calendar. */
export function jdNowUTC(now: Date = new Date()): number {
  return jdFromDateUTC(now);
}

/** JD bounds of a UTC calendar day: [00:00:00 UTC, next day 00:00:00 UTC). */
export function dayBoundsUTC(date: Date): { start: number; end: number } {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const start = toJD({ year, month, day, calendar: "gregorian" });
  return { start, end: start + 1 };
}

/** Light-years of travel time between two Julian Dates (jdNow - jdEvent). */
export function lightYearsSince(jdEvent: number, jdNow: number): number {
  return (jdNow - jdEvent) / 365.25;
}
