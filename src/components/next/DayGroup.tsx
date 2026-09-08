import type { DayArrivals } from "@/lib/horizon";
import { censusForEvent } from "@/lib/horizon";
import type { StarCatalog } from "@/lib/stars";
import { formatCensusLine, formatUTCDate, formatYear } from "@/lib/format";
import { StarList } from "./StarList";

/**
 * One date's worth of arrivals: the events whose shell reaches new stars
 * that day. `stars`/`jdNow` are only needed for the per-event "stars reached
 * so far" line (`censusForEvent` uses the live "now", not this group's own
 * date, so the same event reads the same number wherever it appears).
 */
export function DayGroup({ day, stars, jdNow }: { day: DayArrivals; stars: StarCatalog; jdNow: number }) {
  return (
    <li className="border-t hairline py-5">
      <h3 className="font-display text-base mb-4 tabular-nums">{formatUTCDate(day.date)}</h3>
      <ul className="flex flex-col gap-5">
        {day.events.map((ev) => {
          const census = censusForEvent(stars, ev.event, jdNow);
          return (
            <li key={ev.event.id}>
              <div className="flex items-baseline justify-between gap-4 mb-2">
                <span className="font-display text-base">{ev.event.title}</span>
                <span className="shrink-0 text-xs text-[color:var(--foreground-faint)] tabular-nums">
                  {formatYear(ev.event.year)}
                </span>
              </div>
              <p className="text-sm text-[color:var(--foreground-dim)] mb-2">
                {formatCensusLine(census.catalogCount, census.estimate)}
              </p>
              <StarList eventId={ev.event.id} stars={ev.stars} overflowCount={ev.overflowCount} />
            </li>
          );
        })}
      </ul>
    </li>
  );
}
