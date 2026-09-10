import type { DayArrivals } from "@/lib/horizon";
import { censusForEvent } from "@/lib/horizon";
import type { StarCatalog } from "@/lib/stars";
import { formatArrivalSummaryLine, formatCensusLine, formatMoreEvents, formatUTCDate, formatYear } from "@/lib/format";
import { StarList } from "./StarList";

/**
 * How many of a day's events get the full title/year/census-sentence/star-list
 * treatment, on the handful of days close enough that a reader is likely to
 * click through star names (see `detail` below). Some days in this catalog
 * have well over 100 events crossing at once (many historical events share a
 * near-identical current light-travel radius), so this is a hard cap, not a
 * "usually small" number — without it, a single busy day could balloon the
 * page on its own.
 */
const MAX_FULL_EVENTS_PER_DAY = 8;

/**
 * How many more of a day's events (beyond the full ones on a detail day, or
 * of all of them on a non-detail day) get a one-line summary before the rest
 * fold into a single "and N more events" note. Every event that crosses a
 * shell on a shown day is still counted in that note even when not named
 * individually — nothing is silently dropped from the count, only from the
 * per-event listing.
 */
const MAX_SUMMARY_EVENTS_PER_DAY = 6;

/**
 * One date's worth of arrivals: the events whose shell reaches new stars
 * that day. `stars`/`jdNow` are only needed for the full-detail events'
 * "stars reached so far" line (`censusForEvent` uses the live "now", not
 * this group's own date, so the same event reads the same number wherever
 * it appears).
 *
 * `detail` selects whether this day's top events (up to
 * `MAX_FULL_EVENTS_PER_DAY`) get the full title/year/census-sentence/
 * star-list block, for the handful of days close enough that a reader is
 * likely to click through star names. Every other event on the day — all of
 * them, on a non-detail day — gets a one-line summary instead (up to
 * `MAX_SUMMARY_EVENTS_PER_DAY`), with any remainder folded into a count.
 */
export function DayGroup({
  day,
  stars,
  jdNow,
  detail,
}: {
  day: DayArrivals;
  stars: StarCatalog;
  jdNow: number;
  detail: boolean;
}) {
  const fullEvents = detail ? day.events.slice(0, MAX_FULL_EVENTS_PER_DAY) : [];
  const rest = day.events.slice(fullEvents.length);
  const summaryEvents = rest.slice(0, MAX_SUMMARY_EVENTS_PER_DAY);
  const moreCount = rest.length - summaryEvents.length;

  return (
    <li className="border-t hairline py-5">
      <h3 className="font-display text-base mb-4 tabular-nums">{formatUTCDate(day.date)}</h3>

      {fullEvents.length > 0 && (
        <ul className="flex flex-col gap-5 mb-5">
          {fullEvents.map((ev) => {
            const census = censusForEvent(stars, ev.event, jdNow);
            return (
              <li key={ev.event.id}>
                <div className="dg-head">
                  <span className="font-display text-base">{ev.event.title}</span>
                  <span>{formatYear(ev.event.year)}</span>
                </div>
                <p className="text-sm text-[color:var(--foreground-dim)] mb-2">
                  {formatCensusLine(census.catalogCount, census.estimate)}
                </p>
                <StarList
                  eventId={ev.event.id}
                  stars={ev.stars}
                  catalog={stars}
                  overflowCount={ev.overflowCount}
                />
              </li>
            );
          })}
        </ul>
      )}

      {summaryEvents.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm text-[color:var(--foreground-dim)]">
          {summaryEvents.map((ev) => (
            <li key={ev.event.id}>
              {formatArrivalSummaryLine(ev.event.title, ev.event.year, ev.stars.length + ev.overflowCount, ev.stars[0] ?? null)}
            </li>
          ))}
        </ul>
      )}

      {moreCount > 0 && (
        <p className="mt-2 text-xs text-[color:var(--foreground-faint)]">{formatMoreEvents(moreCount)}</p>
      )}
    </li>
  );
}
