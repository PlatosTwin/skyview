import type { HistoricalEvent } from "@/data/events";
import { EPOCHS, type Epoch } from "@/data/epochs";
import { toJD, dayBoundsUTC, lightYearsSince, jdFromDateUTC } from "./time";
import { shellIndices, displayName, type StarCatalog } from "./stars";
import { estimateStarsWithin, type CensusEstimate } from "./census";
import { constellationForGalacticPosition } from "./constellations";

export interface ArrivalStar {
  index: number;
  name: string;
  distLy: number;
  distErrLy: number | null;
  /**
   * Computed at render time from the star's actual galactic position
   * (`constellations.ts`), not read from `stars-names.json`'s `con` field —
   * that field only exists for the ~1.6% of stars with a proper/Bayer/
   * Flamsteed name or Gliese designation (6,766 of 419,695 measured), so
   * reading it left 98.4% of stars with an undefined constellation. Position
   * is known for every star, so this covers effectively all of them instead
   * (see constellations.ts's module doc comment for the method, and its
   * test suite for the accuracy check against the very same `con` field as
   * an oracle). Undefined only for the pathological case of a star sitting
   * exactly at the galactic origin, which shouldn't occur in the catalog.
   */
  constellation?: string;
  /** Real spectral type string, when the star has a `stars-names.json`
   * entry (~1.6% of stars) — kept because it is better data than the B-V
   * colour index below wherever it's available (see `starColorLabel` in
   * `stars.ts`). */
  spectralType?: string;
  /** B-V colour index (`ci` in the catalog binary): NaN if unknown. Present
   * for effectively every star, unlike `spectralType` — the fallback colour
   * source `starColorLabel`/`starDescriptor` (stars.ts) use when there is no
   * real spectral type. */
  ci: number;
}

export interface EventArrival {
  event: HistoricalEvent;
  stars: ArrivalStar[];
}

/**
 * Stars whose light-travel shell crosses the given UTC calendar day for each
 * event: r(dayStart) < dist <= r(dayEnd). Events whose light hasn't reached
 * even the near edge of the catalog on this day are skipped cheaply.
 */
export function arrivalsForDay(
  stars: StarCatalog,
  events: HistoricalEvent[],
  date: Date,
): EventArrival[] {
  const { start, end } = dayBoundsUTC(date);
  const results: EventArrival[] = [];

  for (const event of events) {
    const jdEvent = toJD(event);
    const rMin = lightYearsSince(jdEvent, start);
    const rMax = lightYearsSince(jdEvent, end);
    if (rMax <= 0) continue; // event's light has not left Earth yet as of this day

    const { start: si, end: ei } = shellIndices(stars.dist, Math.max(rMin, 0), rMax);
    if (si >= ei) continue;

    const starsInShell: ArrivalStar[] = [];
    for (let i = si; i < ei; i++) {
      const nameIdx = stars.nameIdx[i];
      const named = nameIdx >= 0 ? stars.names.named[nameIdx] : undefined;
      starsInShell.push({
        index: i,
        name: displayName(stars, i),
        distLy: stars.dist[i],
        distErrLy: Number.isNaN(stars.distErr[i]) ? null : stars.distErr[i],
        constellation: constellationForGalacticPosition(stars.pos[i * 3], stars.pos[i * 3 + 1], stars.pos[i * 3 + 2]) ?? named?.con,
        spectralType: named?.spect,
        ci: stars.ci[i],
      });
    }
    results.push({ event, stars: starsInShell });
  }

  return results;
}

export interface EventCensus {
  /** This event's light-travel radius right now (r_now), in light-years. Never negative. */
  radiusLy: number;
  /** Number of stars in the full server catalog with dist <= radiusLy (binary search). */
  catalogCount: number;
  /** Modelled "really there" estimate for the same radius, with its uncertainty band. */
  estimate: CensusEstimate;
}

/**
 * How many stars this event's light has "really" reached by now, next to
 * however many the catalog actually has at that same radius — the awe
 * number vs. the sampled number. Uses the live "now" (jdNow), not whichever
 * calendar day a page happens to be displaying arrivals for, so the figure
 * is the same everywhere an event appears.
 */
export function censusForEvent(stars: StarCatalog, event: HistoricalEvent, jdNow: number): EventCensus {
  const radiusLy = Math.max(lightYearsSince(toJD(event), jdNow), 0);
  const { end: catalogCount } = shellIndices(stars.dist, 0, radiusLy);
  return { radiusLy, catalogCount, estimate: estimateStarsWithin(radiusLy) };
}

export interface ResolvedEpochRange extends Omit<Epoch, "minLy" | "maxLy"> {
  minLy: number;
  maxLy: number;
}

/**
 * Epoch ring ranges resolved against a live "now". Most epoch boundaries are
 * fixed (deep/sapiens/symbolic/neolithic, and antiquity's far edge at 5,000
 * ly), but the antiquity/common seam sits at the year 1 CE light-travel
 * distance, which grows by exactly one light-year per year — so it is
 * computed from `jdNow` rather than hard-coded.
 */
export function epochRanges(jdNow: number): ResolvedEpochRange[] {
  const yearOneJD = toJD({ year: 1, month: 1, day: 1, calendar: "julian" });
  const liveBoundaryLy = lightYearsSince(yearOneJD, jdNow);

  return EPOCHS.map((e) => {
    let minLy = e.minLy === "now" ? 0 : e.minLy;
    let maxLy = e.maxLy;
    if (e.key === "common") maxLy = liveBoundaryLy;
    if (e.key === "antiquity") minLy = liveBoundaryLy;
    return { ...e, minLy, maxLy };
  });
}

export interface CappedEventArrival {
  event: HistoricalEvent;
  /** Stars shown, capped at `maxStarsPerEvent`. */
  stars: ArrivalStar[];
  /** How many more stars crossed this event's shell the same day, beyond the cap. */
  overflowCount: number;
}

export interface DayArrivals {
  /** UTC midnight for this day. */
  date: Date;
  events: CappedEventArrival[];
}

const DEFAULT_MAX_STARS_PER_EVENT_PER_DAY = 6;

/**
 * Per-day arrivals for a window of `days` UTC calendar days starting at
 * `fromDate` (day 0 = the UTC calendar day `fromDate` falls on). Reuses
 * `arrivalsForDay` for each day's shell crossings, then caps how many stars
 * are reported per event per day, folding the rest into `overflowCount`.
 * Days with no arrivals for any event are omitted, so the result is already
 * "only dates that have arrivals" and comes back in chronological order.
 */
export function upcomingArrivals(
  stars: StarCatalog,
  events: HistoricalEvent[],
  fromDate: Date,
  days: number,
  maxStarsPerEvent: number = DEFAULT_MAX_STARS_PER_EVENT_PER_DAY,
): DayArrivals[] {
  const result: DayArrivals[] = [];

  for (let offset = 0; offset < days; offset++) {
    const day = new Date(
      Date.UTC(fromDate.getUTCFullYear(), fromDate.getUTCMonth(), fromDate.getUTCDate() + offset),
    );
    const dayArrivals = arrivalsForDay(stars, events, day);
    if (dayArrivals.length === 0) continue;

    const cappedEvents: CappedEventArrival[] = dayArrivals.map(({ event, stars: starsInShell }) => {
      const shown = starsInShell.slice(0, maxStarsPerEvent);
      return { event, stars: shown, overflowCount: starsInShell.length - shown.length };
    });
    result.push({ date: day, events: cappedEvents });
  }

  return result;
}

export interface NextArrival {
  event: HistoricalEvent;
  /** The first star (by distance) this event's light hasn't reached yet, or null if none. */
  star: ArrivalStar | null;
  /** UTC calendar date the shell reaches `star`, or null when there is no next star. */
  arrivalDate: Date | null;
  /** True when this event's current radius already exceeds every catalogued star's distance. */
  beyondCatalog: boolean;
  /** The event's light-travel radius right now, in light-years. */
  currentRadiusLy: number;
}

/**
 * Nudges a day-boundary guess (derived from linear ms/JD arithmetic, which
 * can land an instant off by a day at the edges of floating-point precision)
 * onto the actual UTC calendar day whose shell contains `distLy`, using the
 * same day-shell rule as `arrivalsForDay`: r(dayStart) < distLy <= r(dayEnd).
 */
function snapToArrivalDay(jdEvent: number, distLy: number, guess: Date): Date {
  let day = new Date(Date.UTC(guess.getUTCFullYear(), guess.getUTCMonth(), guess.getUTCDate()));

  for (let i = 0; i < 4; i++) {
    const { start, end } = dayBoundsUTC(day);
    const rMin = lightYearsSince(jdEvent, start);
    const rMax = lightYearsSince(jdEvent, end);
    if (distLy > rMin && distLy <= rMax) return day;
    day = new Date(day.getTime() + (distLy <= rMin ? -86400000 : 86400000));
  }
  return day;
}

/**
 * For each event, the first star (by nominal distance) whose light-travel
 * shell has not yet reached it as of `fromDate`, and the UTC calendar date
 * on which it will (`jd = jdEvent + dist * 365.25`). Events whose current
 * radius already exceeds the catalog's farthest star get `star: null` and
 * `beyondCatalog: true`. Results are sorted by arrival date, soonest first,
 * with "beyond the catalog" events (no arrival date) sorted last.
 */
export function nextArrivalPerEvent(
  stars: StarCatalog,
  events: HistoricalEvent[],
  fromDate: Date,
): NextArrival[] {
  const jdNow = jdFromDateUTC(fromDate);

  const results: NextArrival[] = events.map((event) => {
    const jdEvent = toJD(event);
    const currentRadiusLy = Math.max(lightYearsSince(jdEvent, jdNow), 0);

    // Smallest index with dist > currentRadiusLy (shellIndices' upper-bound
    // search with rMin == rMax == currentRadiusLy gives exactly that).
    const { start: idx } = shellIndices(stars.dist, currentRadiusLy, currentRadiusLy);

    if (idx >= stars.n) {
      return { event, star: null, arrivalDate: null, beyondCatalog: true, currentRadiusLy };
    }

    const distLy = stars.dist[idx];
    const jdArrival = jdEvent + distLy * 365.25;
    const deltaDays = jdArrival - jdNow;
    const guess = new Date(fromDate.getTime() + deltaDays * 86400000);
    const arrivalDate = snapToArrivalDay(jdEvent, distLy, guess);

    const nameIdx = stars.nameIdx[idx];
    const named = nameIdx >= 0 ? stars.names.named[nameIdx] : undefined;
    const star: ArrivalStar = {
      index: idx,
      name: displayName(stars, idx),
      distLy,
      distErrLy: Number.isNaN(stars.distErr[idx]) ? null : stars.distErr[idx],
      constellation: constellationForGalacticPosition(stars.pos[idx * 3], stars.pos[idx * 3 + 1], stars.pos[idx * 3 + 2]) ?? named?.con,
      spectralType: named?.spect,
      ci: stars.ci[idx],
    };

    return { event, star, arrivalDate, beyondCatalog: false, currentRadiusLy };
  });

  return results.sort((a, b) => {
    if (a.arrivalDate === null && b.arrivalDate === null) return 0;
    if (a.arrivalDate === null) return 1;
    if (b.arrivalDate === null) return -1;
    return a.arrivalDate.getTime() - b.arrivalDate.getTime();
  });
}
