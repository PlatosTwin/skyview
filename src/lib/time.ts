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

/**
 * Inverse of `toJD`: converts a Julian Date back to a civil calendar date.
 * Standard Meeus (ch. 7) algorithm. Picks the Julian or Gregorian calendar
 * automatically at the historical reform (JD 2299161 = 1582-10-15
 * Gregorian = 1582-10-04 Julian), matching `toJD`'s own two-calendar
 * convention. `day` carries a fractional part encoding time of day, same
 * as `CivilDate.day`.
 */
export function fromJD(jd: number): CivilDate {
  const z = Math.floor(jd + 0.5);
  const f = jd + 0.5 - z;
  let a: number;
  if (z < 2299161) {
    a = z;
  } else {
    const alpha = Math.floor((z - 1867216.25) / 36524.25);
    a = z + 1 + alpha - Math.floor(alpha / 4);
  }
  const b = a + 1524;
  const c = Math.floor((b - 122.1) / 365.25);
  const d = Math.floor(365.25 * c);
  const e = Math.floor((b - d) / 30.6001);
  const day = b - d - Math.floor(30.6001 * e) + f;
  const month = e < 14 ? e - 1 : e - 13;
  const year = month > 2 ? c - 4716 : c - 4715;
  return { year, month, day, calendar: z < 2299161 ? "julian" : "gregorian" };
}

/**
 * Inverse of `lightYearsSince`: the Julian Date at which light now arriving
 * from `distanceLy` away departed its source, given the current Julian Date
 * `jdNow`. By construction, `lightYearsSince(jdOfDeparture(d, jdNow), jdNow) === d`.
 */
export function jdOfDeparture(distanceLy: number, jdNow: number): number {
  return jdNow - distanceLy * 365.25;
}

export interface SeenYear {
  /** Best-estimate calendar year the light departed (astronomical year numbering). */
  year: number;
  /** Low end of the year range implied by the distance's uncertainty, or
   * null when no uncertainty was supplied, or it isn't large enough to
   * actually change the calendar year. */
  yearLow: number | null;
  /** High end of the same range. `yearLow` and `yearHigh` are either both
   * null or both set, and yearLow <= year <= yearHigh. */
  yearHigh: number | null;
}

/**
 * The calendar year a star `distanceLy` light-years away is "currently
 * seeing" on Earth — this site's central metaphor run backwards. A star's
 * arriving light left Earth `distanceLy` years ago, so that's the year of
 * Earth's history the star is, right now, "seeing."
 *
 * `distErrLy`, when given, is the catalog's 1-sigma distance uncertainty in
 * light-years. One light-year of distance is exactly one Julian year of
 * light-travel time, so a distance error of a few light-years can shift the
 * answer by a few years — sometimes tens of years for a poorly-measured
 * star (see SPEC.md / docs/census-model.md). Rather than always reporting a
 * single, falsely precise year, this evaluates the year at distance +/-
 * distErrLy and only returns a range when that actually lands on a
 * different calendar year; a star with a tiny, sub-year error still gets a
 * single clean answer.
 */
export function yearStarIsSeeing(
  distanceLy: number,
  distErrLy: number | null | undefined,
  jdNow: number,
): SeenYear {
  const year = fromJD(jdOfDeparture(distanceLy, jdNow)).year;
  if (distErrLy === null || distErrLy === undefined || !Number.isFinite(distErrLy) || distErrLy <= 0) {
    return { year, yearLow: null, yearHigh: null };
  }
  const nearYear = fromJD(jdOfDeparture(Math.max(0, distanceLy - distErrLy), jdNow)).year;
  const farYear = fromJD(jdOfDeparture(distanceLy + distErrLy, jdNow)).year;
  const yearLow = Math.min(nearYear, farYear);
  const yearHigh = Math.max(nearYear, farYear);
  if (yearLow === yearHigh) return { year, yearLow: null, yearHigh: null };
  return { year, yearLow, yearHigh };
}
