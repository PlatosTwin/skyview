import Link from "next/link";
import { loadStarsNode } from "@/lib/stars.node";
import { starDeepLinkId } from "@/lib/stars";
import { loadRegionsNode } from "@/lib/regions.node";
import { arrivalsForDay, censusForEvent, epochRanges } from "@/lib/horizon";
import { jdNowUTC } from "@/lib/time";
import { estimateStarsInShell, estimateStarsWithin, formatCount } from "@/lib/census";
import { EVENTS } from "@/data/events";
import {
  formatArrivalSummaryLine,
  formatCensusLine,
  formatDistance,
  formatEventDate,
  formatMoreEvents,
  formatNumber,
  formatUTCDate,
  formatYear,
} from "@/lib/format";

export const revalidate = 3600;

const UPCOMING_WINDOW_DAYS = 14;
const MAX_STARS_SHOWN = 20;

/**
 * How many of a day's events get the full title/summary/census-sentence/
 * star-list treatment. This catalog rounds star distances, so a single day
 * can have well over 100 events cross a shell at once (same reasoning as
 * `/next`'s DayGroup) — without a hard cap here, that single day would blow
 * up the landing page on its own, and it duplicates into the RSC payload on
 * top of the rendered HTML.
 */
const MAX_FULL_EVENTS_SHOWN = 16;

/**
 * How many more events beyond the full ones get a one-line summary before
 * the rest fold into a single "and N more events" note — the same tiering
 * `/next`'s DayGroup uses for its own busy days.
 */
const MAX_SUMMARY_EVENTS_SHOWN = 40;

/**
 * Factual, date-dependent headline computed from today's actual arrivals
 * (never from the "upcoming" fallback: the headline always describes
 * whether a star's light lines up with an event *today*, even when the page
 * below falls back to showing the next arrival date). Kept short (45
 * characters or under) so it fits on one line at any normal screen width.
 */
function headlineFor(todayArrivals: ReturnType<typeof arrivalsForDay>): string {
  if (todayArrivals.length === 0) {
    return "No star gets new news from Earth today.";
  }
  const starCount = todayArrivals.reduce((sum, a) => sum + a.stars.length, 0);
  const starWord = starCount === 1 ? "star" : "stars";
  if (todayArrivals.length === 1) {
    const yearLabel = formatYear(todayArrivals[0].event.year);
    return `Light from ${yearLabel} reaches ${formatNumber(starCount)} ${starWord} today.`;
  }
  return `Light from ${formatNumber(todayArrivals.length)} moments reaches ${formatNumber(starCount)} ${starWord} today.`;
}

export default function HomePage() {
  const stars = loadStarsNode();
  const regions = loadRegionsNode();

  const now = new Date();
  const jdNow = jdNowUTC(now);

  const todayArrivals = arrivalsForDay(stars, EVENTS, now);
  const headline = headlineFor(todayArrivals);

  let arrivals = todayArrivals;
  let upcomingDate: Date | null = null;

  if (arrivals.length === 0) {
    for (let offset = 1; offset <= UPCOMING_WINDOW_DAYS; offset++) {
      const d = new Date(now);
      d.setUTCDate(d.getUTCDate() + offset);
      const a = arrivalsForDay(stars, EVENTS, d);
      if (a.length > 0) {
        arrivals = a;
        upcomingDate = d;
        break;
      }
    }
  }

  const fullArrivals = arrivals.slice(0, MAX_FULL_EVENTS_SHOWN);
  const summaryArrivals = arrivals.slice(fullArrivals.length, fullArrivals.length + MAX_SUMMARY_EVENTS_SHOWN);
  const moreEventsCount = arrivals.length - fullArrivals.length - summaryArrivals.length;

  const epochs = epochRanges(jdNow);

  // Headline "awe" stats: how many stars Earth's light has really reached by
  // now, at two fixed horizons — the start of written history, and the start
  // of the Common Era (the live antiquity/common seam epochRanges() already
  // computes, so it stays in sync with the ring the rest of the page shows).
  const writtenRecordsEstimate = estimateStarsWithin(5000);
  const commonEraLy = epochs.find((e) => e.key === "common")!.maxLy;
  const commonEraEstimate = estimateStarsWithin(commonEraLy);

  // For the year-precision disclosure near the arrivals list (3b): counted
  // from the real data, not hard-coded, so it can't go stale as events.ts
  // changes.
  const yearOnlyEventCount = EVENTS.filter((e) => e.precision === "year").length;

  return (
    <main className="page-measure flex-1 py-12 pb-24">
      <p className="font-display text-sm uppercase tracking-[0.15em] text-[color:var(--foreground-faint)] mb-3">
        {formatUTCDate(now)}
      </p>
      <h1 className="font-display leading-tight mb-5 text-[clamp(1.75rem,4vw,2rem)]">
        {headline}
      </h1>
      <p className="text-[color:var(--foreground-dim)] text-[15px] leading-relaxed mb-8">
        A light-year is the distance light travels in one year. So a star 57 light-years away
        is only now seeing what Earth looked like 57 years ago. Below: which stars are seeing a
        historical event today, and what farther objects are seeing from deeper in our past.
        &ldquo;Seeing&rdquo; is a figure of speech. Nobody is out there.{" "}
        <Link href="/about" className="underline decoration-[color:var(--hairline-strong)]">
          More on the method
        </Link>
        .
      </p>

      <p className="font-display text-lg leading-relaxed mb-14 text-[color:var(--foreground)]">
        Since the first written records, about 5,000 years ago, Earth&rsquo;s light has reached{" "}
        {formatCount(writtenRecordsEstimate.estimate)} stars. Since the Common Era began, it has
        reached {formatCount(commonEraEstimate.estimate)} stars.
      </p>

      <section className="mb-16">
        <h2 className="font-display text-xl mb-1">
          {upcomingDate ? "Upcoming" : "Arrivals today"}
        </h2>
        <p className="text-xs text-[color:var(--foreground-faint)] mb-2">
          The catalog rounds each star&rsquo;s distance, so several stars often share the same
          number. That is why some days list many stars and most days list none. More on{" "}
          <Link href="/about" className="underline decoration-[color:var(--hairline-strong)]">
            the method
          </Link>
          .
        </p>
        <p className="text-xs text-[color:var(--foreground-faint)] mb-4">
          For the {formatNumber(yearOnlyEventCount)} of {formatNumber(EVENTS.length)} events we
          only know the year of, we use 1 January for this calculation. The true arrival day for
          a given star could be off by up to a year.
        </p>
        {upcomingDate && (
          <p className="text-sm text-[color:var(--foreground-faint)] mb-6">
            No star&rsquo;s light lines up with an event today. The next one does on{" "}
            {formatUTCDate(upcomingDate)}.
          </p>
        )}
        {arrivals.length === 0 ? (
          <p className="text-[color:var(--foreground-dim)] text-sm">
            No arrivals in the next {UPCOMING_WINDOW_DAYS} days either. Gaps like this happen
            often because the catalog only has exact distances for some stars. See{" "}
            <Link href="/about" className="underline decoration-[color:var(--hairline-strong)]">
              the method
            </Link>{" "}
            for why.
          </p>
        ) : (
          <>
            {/* Shared classes for the arrivals list, reused across up to
                MAX_FULL_EVENTS_SHOWN events and MAX_STARS_SHOWN stars each,
                instead of repeating the same Tailwind utility strings on
                every row (a cost that also duplicates into the RSC payload
                for this static, hourly-revalidated page). */}
            <style>{`
              .ar-head{display:flex;align-items:baseline;justify-content:space-between;gap:1rem;margin-bottom:.25rem}
              .ar-head span{flex-shrink:0;font-size:.875rem;color:var(--foreground-faint);font-variant-numeric:tabular-nums}
              .ar-star{display:flex;align-items:baseline;justify-content:space-between;gap:1rem}
              .ar-star a{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
              .ar-star a:hover{text-decoration:underline}
              .ar-star span{flex-shrink:0;color:var(--foreground-faint);font-variant-numeric:tabular-nums}
            `}</style>
            <ul className="flex flex-col">
              {fullArrivals.map(({ event, stars: starsInShell }) => {
                const shown = starsInShell.slice(0, MAX_STARS_SHOWN);
                const remaining = starsInShell.length - shown.length;
                const census = censusForEvent(stars, event, jdNow);
                return (
                  <li key={event.id} className="border-t hairline py-5">
                    <div className="ar-head">
                      <h3 className="font-display text-lg">{event.title}</h3>
                      <span>{formatEventDate(event)}</span>
                    </div>
                    <p className="text-sm text-[color:var(--foreground-dim)] mb-2">{event.summary}</p>
                    <p className="text-sm text-[color:var(--foreground-dim)] mb-3">
                      {formatCensusLine(census.catalogCount, census.estimate)}
                    </p>
                    <ul className="flex flex-col gap-1.5 text-sm">
                      {shown.map((s) => (
                        <li key={s.index} className="ar-star">
                          <Link href={`/sky?mode=detail&e=${event.id}&star=${starDeepLinkId(stars, s.index)}`}>
                            {s.name}
                            {s.constellation && !s.name.endsWith(s.constellation) ? ` (${s.constellation})` : ""}
                          </Link>
                          <span>
                            {formatDistance(s.distLy, s.distErrLy)}
                            {s.spectralType ? ` · ${s.spectralType}` : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {remaining > 0 && (
                      <p className="mt-2 text-xs text-[color:var(--foreground-faint)]">
                        and {formatNumber(remaining)} more
                      </p>
                    )}
                  </li>
                );
              })}
              {summaryArrivals.length > 0 && (
                <li className="border-t hairline py-5">
                  <ul className="flex flex-col gap-1.5 text-sm text-[color:var(--foreground-dim)]">
                    {summaryArrivals.map(({ event, stars: starsInShell }) => (
                      <li key={event.id}>
                        {formatArrivalSummaryLine(event.title, event.year, starsInShell.length, starsInShell[0] ?? null)}
                      </li>
                    ))}
                  </ul>
                  {moreEventsCount > 0 && (
                    <p className="mt-2 text-xs text-[color:var(--foreground-faint)]">
                      {formatMoreEvents(moreEventsCount)}
                    </p>
                  )}
                </li>
              )}
            </ul>
          </>
        )}
        <p className="mt-6 text-sm text-[color:var(--foreground-faint)]">
          <Link href="/next" className="underline decoration-[color:var(--hairline-strong)]">
            See the next 30 days
          </Link>
        </p>
      </section>

      <section className="mb-16">
        <h2 className="font-display text-xl mb-1">The horizon now</h2>
        <p className="text-sm text-[color:var(--foreground-faint)] mb-6">
          What each ring of the sky is seeing right now, out of Earth&rsquo;s past.
        </p>
        <ul className="flex flex-col">
          {epochs.map((epoch) => {
            const inRange = regions
              .filter((r) => r.distLy >= epoch.minLy && r.distLy < epoch.maxLy)
              .sort((a, b) => a.distLy - b.distLy)
              .slice(0, 3);
            const shellEstimate = estimateStarsInShell(epoch.minLy, epoch.maxLy);
            const shellLine = formatCount(shellEstimate.estimate);
            const shellSentence = `${shellLine.charAt(0).toUpperCase()}${shellLine.slice(1)} stars sit in this band.`;
            return (
              <li key={epoch.key} className="border-t hairline py-4">
                <div className="flex items-baseline gap-2.5 mb-1.5">
                  <span
                    className="inline-block h-2 w-2 shrink-0 rounded-full"
                    style={{ background: epoch.color }}
                  />
                  <h3 className="font-display text-base">{epoch.label}</h3>
                  <span className="text-xs text-[color:var(--foreground-faint)] tabular-nums">
                    {formatNumber(epoch.minLy)}-{formatNumber(epoch.maxLy)} ly
                  </span>
                </div>
                <p className="text-sm text-[color:var(--foreground-dim)] leading-relaxed mb-1">
                  {shellSentence}
                </p>
                <p className="text-sm text-[color:var(--foreground-dim)] leading-relaxed">
                  {inRange.length > 0
                    ? `${inRange
                        .map((r) => {
                          const base = `${r.name} is seeing light Earth sent out ${formatNumber(r.distLy)} years ago`;
                          return r.starsEstimate != null ? `${base}, ${formatCount(r.starsEstimate)} stars` : base;
                        })
                        .join(". ")}. ${epoch.headline}`
                    : epoch.headline}
                </p>
              </li>
            );
          })}
        </ul>
      </section>

      <footer className="border-t hairline pt-6 text-sm text-[color:var(--foreground-faint)] leading-relaxed">
        Star distances come straight from the catalog and are not exact. The catalog does not
        give an error range for most stars, and the real error is almost certainly bigger than
        one day&rsquo;s worth of light travel anyway.{" "}
        <Link href="/about" className="underline decoration-[color:var(--hairline-strong)]">
          Method, sources, and notes
        </Link>
        .
      </footer>
    </main>
  );
}
