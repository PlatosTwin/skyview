import { test } from "node:test";
import assert from "node:assert/strict";
import { toJD, jdFromDateUTC, lightYearsSince } from "../time.ts";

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
