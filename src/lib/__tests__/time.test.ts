import { test } from "node:test";
import assert from "node:assert/strict";
import { toJD, jdFromDateUTC, lightYearsSince, fromJD, jdOfDeparture, yearStarIsSeeing } from "../time.ts";

test("JD of 2000-01-01 12:00 UTC = 2451545.0", () => {
  const jd = jdFromDateUTC(new Date(Date.UTC(2000, 0, 1, 12, 0, 0)));
  assert.equal(jd, 2451545.0);
});

test("JD of 1582-10-04 (Julian) + 1 day == JD of 1582-10-15 (Gregorian)", () => {
  const julian = toJD({ year: 1582, month: 10, day: 4, calendar: "julian" });
  const gregorian = toJD({ year: 1582, month: 10, day: 15, calendar: "gregorian" });
  assert.equal(julian + 1, gregorian);
});

test("astronomical year 0 = 1 BCE (a leap year in the proleptic Julian calendar)", () => {
  // Jan 1 of year 1 minus Jan 1 of year 0 should span exactly the length of
  // year 0. Year 0 (1 BCE) is divisible by 4, so under astronomical year
  // numbering it is correctly a leap year: 366 days.
  const jan1Year0 = toJD({ year: 0, month: 1, day: 1, calendar: "julian" });
  const jan1Year1 = toJD({ year: 1, month: 1, day: 1, calendar: "julian" });
  assert.equal(jan1Year1 - jan1Year0, 366);

  // Cross-check against the classic reference point: JD 0.0 falls at
  // -4712-01-01 12:00 in the proleptic Julian calendar.
  const epoch = toJD({ year: -4712, month: 1, day: 1.5, calendar: "julian" });
  assert.equal(epoch, 0);
});

test("light-years since Apollo 11 landing (1969-07-20) as of 2026-07-20 ~= 57.0", () => {
  const jdEvent = toJD({ year: 1969, month: 7, day: 20, calendar: "gregorian" });
  const jdNow = toJD({ year: 2026, month: 7, day: 20, calendar: "gregorian" });
  const ly = lightYearsSince(jdEvent, jdNow);
  assert.ok(Math.abs(ly - 57.0) < 0.01, `expected ~57.0, got ${ly}`);
});

test("fromJD inverts jdFromDateUTC for 2000-01-01 12:00 UTC", () => {
  const cal = fromJD(2451545.0);
  assert.equal(cal.year, 2000);
  assert.equal(cal.month, 1);
  assert.ok(Math.abs(cal.day - 1.5) < 1e-6, `expected day ~1.5, got ${cal.day}`);
  assert.equal(cal.calendar, "gregorian");
});

test("fromJD round-trips toJD across the Julian/Gregorian reform", () => {
  const julian = { year: 1582, month: 10, day: 4, calendar: "julian" as const };
  const backJulian = fromJD(toJD(julian));
  assert.equal(backJulian.calendar, "julian");
  assert.equal(backJulian.year, julian.year);
  assert.equal(backJulian.month, julian.month);
  assert.ok(Math.abs(backJulian.day - julian.day) < 1e-6);

  const gregorian = { year: 1582, month: 10, day: 15, calendar: "gregorian" as const };
  const backGregorian = fromJD(toJD(gregorian));
  assert.equal(backGregorian.calendar, "gregorian");
  assert.equal(backGregorian.year, gregorian.year);
  assert.equal(backGregorian.month, gregorian.month);
  assert.ok(Math.abs(backGregorian.day - gregorian.day) < 1e-6);
});

test("jdOfDeparture inverts lightYearsSince", () => {
  const jdEvent = toJD({ year: 1969, month: 7, day: 20, calendar: "gregorian" });
  const jdNow = toJD({ year: 2026, month: 7, day: 20, calendar: "gregorian" });
  const distanceLy = lightYearsSince(jdEvent, jdNow);
  const recovered = jdOfDeparture(distanceLy, jdNow);
  assert.ok(Math.abs(recovered - jdEvent) < 1e-6);
});

test("yearStarIsSeeing: a star 57 ly away is seeing 1969, matching the Apollo 11 metaphor", () => {
  const jdNow = toJD({ year: 2026, month: 7, day: 20, calendar: "gregorian" });
  const result = yearStarIsSeeing(57.0, null, jdNow);
  assert.equal(result.year, 1969);
  assert.equal(result.yearLow, null);
  assert.equal(result.yearHigh, null);
});

test("yearStarIsSeeing stays a single year when the distance error is too small to matter", () => {
  const jdNow = toJD({ year: 2026, month: 7, day: 20, calendar: "gregorian" });
  const result = yearStarIsSeeing(57.0, 0.01, jdNow);
  assert.equal(result.year, 1969);
  assert.equal(result.yearLow, null);
  assert.equal(result.yearHigh, null);
});

test("yearStarIsSeeing widens to a range when the distance error changes the year", () => {
  const jdNow = toJD({ year: 2026, month: 7, day: 20, calendar: "gregorian" });
  // +/- 20 ly of uncertainty on a 100 ly star spans ~40 years - easily enough
  // to land on different calendar years at each end.
  const result = yearStarIsSeeing(100, 20, jdNow);
  assert.notEqual(result.yearLow, null);
  assert.notEqual(result.yearHigh, null);
  assert.ok(result.yearLow! < result.year, `expected yearLow < ${result.year}, got ${result.yearLow}`);
  assert.ok(result.yearHigh! > result.year, `expected yearHigh > ${result.year}, got ${result.yearHigh}`);
  // Farther distance -> further in the past -> smaller year; nearer -> larger year.
  assert.equal(result.yearLow, fromJD(jdOfDeparture(120, jdNow)).year);
  assert.equal(result.yearHigh, fromJD(jdOfDeparture(80, jdNow)).year);
});

test("yearStarIsSeeing treats an unknown (NaN-derived null) distance error as a single year", () => {
  const jdNow = toJD({ year: 2026, month: 7, day: 20, calendar: "gregorian" });
  const result = yearStarIsSeeing(4.25, null, jdNow);
  assert.equal(result.yearLow, null);
  assert.equal(result.yearHigh, null);
});
