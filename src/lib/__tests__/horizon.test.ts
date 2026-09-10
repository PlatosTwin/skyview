import { test } from "node:test";
import assert from "node:assert/strict";
import { arrivalsForDay, upcomingArrivals, nextArrivalPerEvent } from "../horizon.ts";
import type { StarCatalog } from "../stars.ts";
import { toJD, lightYearsSince, dayBoundsUTC, jdFromDateUTC } from "../time.ts";
import type { HistoricalEvent } from "../../data/events.ts";

/**
 * Builds a minimal StarCatalog fixture. `dist` is the only field the test
 * cares about; everything else is filled with harmless placeholders.
 */
function makeCatalog(dist: number[]): StarCatalog {
  const n = dist.length;
  return {
    n,
    pos: new Float32Array(3 * n),
    dist: new Float32Array(dist),
    distErr: new Float32Array(n).fill(NaN),
    mag: new Float32Array(n),
    absmag: new Float32Array(n),
    ci: new Float32Array(n).fill(NaN),
    nameIdx: new Int32Array(n).fill(-1),
    hygId: Int32Array.from({ length: n }, (_, i) => i),
    hip: new Int32Array(n).fill(-1),
    names: { count: 0, source: "test", built: "test", named: [] },
  };
}

test("stars sharing an identical nominal distance never split across two consecutive days", () => {
  const event: HistoricalEvent = {
    id: "test-event",
    title: "Test event",
    year: 1900,
    month: 1,
    day: 1,
    calendar: "gregorian",
    precision: "day",
    category: "science",
    summary: "Synthetic event for the quantisation-grouping test.",
  };
  const jdEvent = toJD(event);

  const dayBefore = new Date(Date.UTC(2026, 5, 14)); // 2026-06-14
  const dayOf = new Date(Date.UTC(2026, 5, 15)); // 2026-06-15
  const dayAfter = new Date(Date.UTC(2026, 5, 16)); // 2026-06-16

  // GROUP_DIST is a nominal distance that falls inside `dayOf`'s shell
  // (rMin, rMax] — the midpoint of the shell, rounded to float32 to match
  // how the real `dist` array is stored (stars.bin packs `dist` as
  // Float32). The float32 rounding error (~1.5e-5 ly at this magnitude) is
  // far smaller than half the shell's width (~0.0014 ly), so the rounded
  // value still lands strictly inside the shell.
  const { start: dayOfStart, end: dayOfEnd } = dayBoundsUTC(dayOf);
  const rMin = lightYearsSince(jdEvent, dayOfStart);
  const rMax = lightYearsSince(jdEvent, dayOfEnd);
  const GROUP_DIST = Math.fround((rMin + rMax) / 2);
  assert.ok(GROUP_DIST > rMin && GROUP_DIST <= rMax, "test fixture sanity: GROUP_DIST must fall inside dayOf's shell");

  // Three stars share that exact nominal distance (the case HYG's parallax
  // quantisation produces routinely — see SPEC.md / about page). One star
  // sits just inside, one just outside, on either side of that value.
  const stars = makeCatalog([GROUP_DIST - 0.5, GROUP_DIST, GROUP_DIST, GROUP_DIST, GROUP_DIST + 0.5]);

  function groupCountOnDay(date: Date): number {
    const arrivals = arrivalsForDay(stars, [event], date);
    if (arrivals.length === 0) return 0;
    return arrivals[0].stars.filter((s) => s.distLy === GROUP_DIST).length;
  }

  const before = groupCountOnDay(dayBefore);
  const of = groupCountOnDay(dayOf);
  const after = groupCountOnDay(dayAfter);

  // All 3 group members must land on the same day, not split 1-2 or 2-1
  // across the boundary.
  assert.equal(before, 0, "group must not appear the day before its shell");
  assert.equal(of, 3, "all group members must appear together on their day");
  assert.equal(after, 0, "group must not appear again the day after");
});

/** Midpoint JD of a UTC calendar day — safely inside (dayStart, dayEnd]. */
function midpointJD(day: Date): number {
  const { start, end } = dayBoundsUTC(day);
  return (start + end) / 2;
}

function makeEvent(id: string, year: number): HistoricalEvent {
  return {
    id,
    title: id,
    year,
    month: 1,
    day: 1,
    calendar: "gregorian",
    precision: "day",
    category: "science",
    summary: `Synthetic event "${id}" for upcoming-arrivals tests.`,
  };
}

/**
 * A synthetic 20-star catalog and 3 events, shared by the `upcomingArrivals`
 * and `nextArrivalPerEvent` tests below:
 *   - "event-near": its shell reaches a group of 8 identically-distanced
 *     stars exactly at the midpoint of `dayNear` (fromDate + 10 days).
 *   - "event-mid": its shell reaches a single star exactly at the midpoint
 *     of `dayMid` (fromDate + 25 days).
 *   - "event-far": dated so far in the past that its light has already
 *     passed every star in the catalog as of `fromDate`.
 * A handful of filler stars (near distances 1-9 ly, and two stars farther
 * out than everything else) round the catalog out to 20 and never cross
 * either event's shell inside the 30-day test window.
 */
function buildFixture() {
  const fromDate = new Date(Date.UTC(2026, 0, 1)); // 2026-01-01
  const jdNow = jdFromDateUTC(fromDate);

  const dayNear = new Date(Date.UTC(2026, 0, 11)); // fromDate + 10 days
  const dayMid = new Date(Date.UTC(2026, 0, 26)); // fromDate + 25 days

  const eventNear = makeEvent("event-near", 1900);
  const eventMid = makeEvent("event-mid", 1800);
  const eventFar = makeEvent("event-far", -5000);

  const jdEventNear = toJD(eventNear);
  const jdEventMid = toJD(eventMid);

  // Distances chosen so the shell lands exactly at the midpoint of the
  // target day (well inside (dayStart, dayEnd], same technique as the
  // quantisation-grouping test above), rounded to float32 to match how
  // `dist` is actually stored.
  const distNear = Math.fround(lightYearsSince(jdEventNear, midpointJD(dayNear)));
  const distMid = Math.fround(lightYearsSince(jdEventMid, midpointJD(dayMid)));

  assert.ok(distNear > 9 && distNear < distMid, "fixture sanity: distNear must sit between the filler stars and distMid");

  const filler = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const nearGroup = new Array(8).fill(distNear); // more than the default per-day cap of 6
  const dist = [...filler, ...nearGroup, distMid, distMid + 100, distMid + 200];
  assert.equal(dist.length, 20);

  const stars = makeCatalog(dist);
  const events = [eventNear, eventMid, eventFar];

  // Sanity: at fromDate, event-far's light has already passed every star.
  const rNowFar = lightYearsSince(toJD(eventFar), jdNow);
  assert.ok(rNowFar > dist[dist.length - 1], "fixture sanity: event-far must already be beyond the catalog");

  return { stars, events, eventNear, eventMid, eventFar, fromDate, dayNear, dayMid, distNear, distMid };
}

test("upcomingArrivals groups by day, caps stars per event per day, and reports overflow", () => {
  const { stars, events, fromDate, dayNear, dayMid } = buildFixture();

  const result = upcomingArrivals(stars, events, fromDate, 30);

  assert.equal(result.length, 2, "only the two days with real crossings should be reported");

  const [near, mid] = result;
  assert.equal(near.date.getTime(), dayNear.getTime());
  assert.equal(mid.date.getTime(), dayMid.getTime());
  assert.ok(near.date.getTime() < mid.date.getTime(), "days must come back in chronological order");

  assert.equal(near.events.length, 1);
  assert.equal(near.events[0].event.id, "event-near");
  assert.equal(near.events[0].stars.length, 6, "stars per event per day are capped at the default of 6");
  assert.equal(near.events[0].overflowCount, 2, "the 2 stars beyond the cap are counted, not silently dropped");

  assert.equal(mid.events.length, 1);
  assert.equal(mid.events[0].event.id, "event-mid");
  assert.equal(mid.events[0].stars.length, 1);
  assert.equal(mid.events[0].overflowCount, 0);

  const eventIdsShown = result.flatMap((d) => d.events.map((e) => e.event.id));
  assert.ok(
    !eventIdsShown.includes("event-far"),
    "an event whose light already passed every star must not show future arrivals",
  );
});

// --- Constellation/colour now carried on ArrivalStar (docs/review-2026-09-09.md
// task: derive these at render time instead of reading stars-names.json's
// `con`, which only covers 1.6% of stars) --------------------------------

test("arrivalsForDay derives constellation from position and carries ci through, for a star with no names.json entry", () => {
  const event: HistoricalEvent = {
    id: "sirius-test",
    title: "Sirius test event",
    year: 1900,
    month: 1,
    day: 1,
    calendar: "gregorian",
    precision: "day",
    category: "science",
    summary: "Synthetic event for the position-derived-constellation test.",
  };
  const jdEvent = toJD(event);
  const day = new Date(Date.UTC(2026, 5, 15));
  const { start, end } = dayBoundsUTC(day);
  const rMin = lightYearsSince(jdEvent, start);
  const rMax = lightYearsSince(jdEvent, end);
  const dist = Math.fround((rMin + rMax) / 2);
  assert.ok(dist > rMin && dist <= rMax, "fixture sanity: dist must fall inside the day's shell");

  // Sirius's real galactic xyz (from its J2000 RA/Dec), scaled to `dist` ly
  // — the star's actual position matters here (unlike the other tests in
  // this file, which only care about `dist`), since this test is checking
  // that the constellation gets computed from it.
  const raRad = (6 + 45 / 60 + 8.9173 / 3600) * 15 * (Math.PI / 180);
  const decRad = -(16 + 42 / 60 + 58.017 / 3600) * (Math.PI / 180);
  const D2R = Math.PI / 180;
  const RA_NGP = 192.85948 * D2R, DEC_NGP = 27.12825 * D2R, L_NCP = 122.93192 * D2R;
  const b = Math.asin(Math.sin(decRad) * Math.sin(DEC_NGP) + Math.cos(decRad) * Math.cos(DEC_NGP) * Math.cos(raRad - RA_NGP));
  const l = L_NCP - Math.atan2(
    Math.cos(decRad) * Math.sin(raRad - RA_NGP),
    Math.cos(DEC_NGP) * Math.sin(decRad) - Math.sin(DEC_NGP) * Math.cos(decRad) * Math.cos(raRad - RA_NGP),
  );
  const ux = Math.cos(b) * Math.cos(l), uy = Math.cos(b) * Math.sin(l), uz = Math.sin(b);

  const stars: StarCatalog = {
    n: 1,
    pos: new Float32Array([ux * dist, uy * dist, uz * dist]),
    dist: new Float32Array([dist]),
    distErr: new Float32Array([NaN]),
    mag: new Float32Array([1]),
    absmag: new Float32Array([1]),
    ci: new Float32Array([0.009]), // Sirius's real B-V, ~white/blue-white
    nameIdx: new Int32Array([-1]), // deliberately no names.json entry
    hygId: new Int32Array([1]),
    hip: new Int32Array([-1]),
    names: { count: 0, source: "test", built: "test", named: [] },
  };

  const arrivals = arrivalsForDay(stars, [event], day);
  assert.equal(arrivals.length, 1);
  const star = arrivals[0].stars[0];
  assert.equal(star.constellation, "Canis Major", "constellation must be computed from position, not from an (absent) names.json entry");
  assert.equal(star.spectralType, undefined, "no names.json entry means no real spectral type");
  assert.ok(Math.abs(star.ci - 0.009) < 1e-6, "ci must pass through from the catalog's ci array");
});

test("nextArrivalPerEvent finds each event's next star, sorted soonest first, and flags events beyond the catalog", () => {
  const { stars, events, fromDate, dayNear, dayMid, distNear, distMid } = buildFixture();

  const result = nextArrivalPerEvent(stars, events, fromDate);

  assert.equal(result.length, 3);
  assert.deepEqual(
    result.map((r) => r.event.id),
    ["event-near", "event-mid", "event-far"],
    "soonest arrival first; the event with no next star sorts last",
  );

  const [near, mid, far] = result;

  assert.equal(near.star?.distLy, distNear);
  assert.equal(near.beyondCatalog, false);
  assert.equal(near.arrivalDate?.getTime(), dayNear.getTime());

  assert.equal(mid.star?.distLy, distMid);
  assert.equal(mid.beyondCatalog, false);
  assert.equal(mid.arrivalDate?.getTime(), dayMid.getTime());

  assert.equal(far.star, null);
  assert.equal(far.arrivalDate, null);
  assert.equal(far.beyondCatalog, true);
});
