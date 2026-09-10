import Link from "next/link";
import { loadStarsNode } from "@/lib/stars.node";
import { starDeepLinkId, starListLabel, starDescriptor, type StarCatalog } from "@/lib/stars";
import { loadRegionsNode } from "@/lib/regions.node";
import { arrivalsForDay, censusForEvent, epochRanges, type ArrivalStar } from "@/lib/horizon";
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

/**
 * How many stars an event's shell gets shown outright before the rest fold
 * into a single collapsed `<details>` disclosure (docs/review-2026-09-09.md Phase 2.1 — the
 * same "cap the list, disclose the rest" pattern this codebase already uses
 * for events-per-day and for `NextTable`'s rows past 90, applied one layer
 * deeper at the per-event star list). 3-5 is the reviewed range; the true
 * count is never hidden, only the individual rows past this cap.
 */
const VISIBLE_STARS_PER_EVENT = 4;

/**
 * Total stars given a full row per event, visible ones plus the ones inside
 * the `<details>` combined — a `<details>` element still ships its content
 * in the HTML (just visually collapsed), so this is what actually bounds
 * this page's weight, not `VISIBLE_STARS_PER_EVENT` alone. Kept well below
 * the old flat cap of 20 (see git history).
 */
const DETAIL_STARS_PER_EVENT = 8;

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

/** A headline split into the parts around its one dynamic number, so the
 * page can give that number — and only that number — the accent colour
 * (docs/review-2026-09-09.md Phase 4's "spend the accent on one thing per page"). `count` is
 * "" for the no-arrivals headline, which has no number to highlight. */
interface Headline {
  before: string;
  count: string;
  after: string;
}

/**
 * Factual, date-dependent headline computed from today's actual arrivals
 * (never from the "upcoming" fallback: the headline always describes
 * whether a star's light lines up with an event *today*, even when the page
 * below falls back to showing the next arrival date).
 *
 * Deliberately terse — no "Light from"/"today" padding, since the date is
 * already shown as its own line right above the headline — because this
 * text sits in the page's largest type. A `fontkit`-measured check against
 * the actual `Newsreader` display font (see the h1's clamp below) found
 * that this catalog's own worst realistic case — every event sharing a day
 * (up to `EVENTS.length` "moments"), several thousand stars — is what
 * decides the largest safe font size, not "today's" typically much shorter
 * headline. Keeping the wording short here is what buys the larger size.
 */
function headlineFor(todayArrivals: ReturnType<typeof arrivalsForDay>): Headline {
  if (todayArrivals.length === 0) {
    return { before: "No star gets new light.", count: "", after: "" };
  }
  const starCount = todayArrivals.reduce((sum, a) => sum + a.stars.length, 0);
  const starWord = starCount === 1 ? "star" : "stars";
  if (todayArrivals.length === 1) {
    const yearLabel = formatYear(todayArrivals[0].event.year);
    return { before: `Light from ${yearLabel} reaches `, count: formatNumber(starCount), after: ` ${starWord}.` };
  }
  return {
    before: `Light from ${formatNumber(todayArrivals.length)} moments reaches `,
    count: formatNumber(starCount),
    after: ` ${starWord}.`,
  };
}

/** One star row: name (or, for a star with no proper/Bayer/Flamsteed/Gliese
 * name, a short readable stand-in built from a plain colour word —
 * spectral type where the star has one, the B-V colour index otherwise —
 * and its position-derived constellation — see `starListLabel`), distance,
 * and a plain-language heat+colour descriptor in place of a raw code like
 * "K2V" (`starDescriptor`, same spectral-type-first/ci-fallback). The
 * original catalog id, when the label replaced one, isn't repeated
 * elsewhere on the row (no `title` attribute) — it's still the `?star=`
 * value the link itself carries, and this row repeats often enough across a
 * busy day's events that a per-row attribute's weight, doubled again in the
 * RSC payload this static page ships, isn't worth paying for every row. */
function StarRow({ stars, eventId, s }: { stars: StarCatalog; eventId: string; s: ArrivalStar }) {
  const { label, secondary } = starListLabel(s.name, s.constellation, s.spectralType, s.ci);
  // Suppressed when `secondary` is set (the label is the "an unnamed
  // orange star..." stand-in, which already states the colour word) — the
  // ~98.4% of stars with no real spectral type would otherwise carry the
  // same colour information twice on the same row (once from the ci
  // fallback in the label, again here), a real per-row weight cost with no
  // new information for the reader. Named/Bayer/Flamsteed/Gliese stars keep
  // it: their label never states a colour, so this is the only place one
  // appears.
  const descriptor = secondary ? null : starDescriptor(s.spectralType, s.ci);
  return (
    <li className="ar-star">
      <Link href={`/sky?mode=detail&e=${eventId}&star=${starDeepLinkId(stars, s.index)}`}>
        {label}
        {!secondary && s.constellation && !s.name.endsWith(s.constellation) ? ` (${s.constellation})` : ""}
      </Link>
      <span>
        {formatDistance(s.distLy, s.distErrLy)}
        {descriptor ? ` · ${descriptor}` : ""}
      </span>
    </li>
  );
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
      {/* Sized so the worst realistic headline (see headlineFor's doc
          comment) still fits on one line at desktop width — verified
          against the actual display font's glyph metrics, not guessed. */}
      <h1 className="font-display leading-tight mb-5 text-[clamp(1.625rem,4vw,2.25rem)]">
        {headline.before}
        {headline.count && <span style={{ color: "var(--accent)" }}>{headline.count}</span>}
        {headline.after}
      </h1>
      <p className="text-lg leading-relaxed mb-8 text-[color:var(--foreground)]">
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
        {formatCount(writtenRecordsEstimate.estimate)} stars. Since the Common Era (roughly the
        last 2,000 years) began, it has reached {formatCount(commonEraEstimate.estimate)} stars.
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
        <p className="text-xs text-[color:var(--foreground-faint)] mb-2">
          For the {formatNumber(yearOnlyEventCount)} of {formatNumber(EVENTS.length)} events we
          only know the year of, we use 1 January for this calculation. The true arrival day for
          a given star could be off by up to a year.
        </p>
        <p className="text-xs text-[color:var(--foreground-faint)] mb-4">
          A distance written as, say, 1,234 ± 56 ly uses &ldquo;±&rdquo; to mean give or take: 56
          light-years either way is the catalog&rsquo;s stated margin of error.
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
                MAX_FULL_EVENTS_SHOWN events and their star lists, instead of
                repeating the same Tailwind utility strings on every row (a
                cost that also duplicates into the RSC payload for this
                static, hourly-revalidated page). The event summary renders
                at full brightness and the star rows dim, deliberately
                inverted from how this used to read: a human-readable
                sentence should outshine a list of catalog rows underneath
                it, not the other way around. */}
            <style>{`
              .ar-head{display:flex;align-items:baseline;justify-content:space-between;gap:1rem;margin-bottom:.25rem}
              .ar-head span{flex-shrink:0;font-size:.875rem;color:var(--foreground-faint);font-variant-numeric:tabular-nums}
              .ar-star{display:flex;align-items:baseline;justify-content:space-between;gap:1rem;color:var(--foreground-dim)}
              .ar-star a{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--foreground-dim)}
              .ar-star a:hover{text-decoration:underline}
              .ar-star span{flex-shrink:0;color:var(--foreground-faint);font-variant-numeric:tabular-nums}
              .ar-more summary{cursor:pointer}
            `}</style>
            <ul className="flex flex-col">
              {fullArrivals.map(({ event, stars: starsInShell }) => {
                const shown = starsInShell.slice(0, VISIBLE_STARS_PER_EVENT);
                const extra = starsInShell.slice(shown.length, DETAIL_STARS_PER_EVENT);
                const remaining = starsInShell.length - shown.length;
                const hiddenBeyondDetail = remaining - extra.length;
                const census = censusForEvent(stars, event, jdNow);
                return (
                  <li key={event.id} className="border-t hairline py-5">
                    <div className="ar-head">
                      <h3 className="font-display text-lg text-[color:var(--foreground)]">{event.title}</h3>
                      <span>{formatEventDate(event)}</span>
                    </div>
                    <p className="text-sm text-[color:var(--foreground)] mb-2">{event.summary}</p>
                    <p className="text-sm text-[color:var(--foreground-dim)] mb-3">
                      {formatCensusLine(census.catalogCount, census.estimate)}
                    </p>
                    <ul className="flex flex-col gap-1.5 text-sm">
                      {shown.map((s) => (
                        <StarRow key={s.index} stars={stars} eventId={event.id} s={s} />
                      ))}
                      {remaining > 0 && (
                        <li className="ar-more">
                          <details>
                            <summary className="text-xs text-[color:var(--foreground-faint)]">
                              and {formatNumber(remaining)} more
                            </summary>
                            <ul className="flex flex-col gap-1.5 mt-2">
                              {extra.map((s) => (
                                <StarRow key={s.index} stars={stars} eventId={event.id} s={s} />
                              ))}
                            </ul>
                            {hiddenBeyondDetail > 0 && (
                              <p className="mt-2 text-xs text-[color:var(--foreground-faint)]">
                                and {formatNumber(hiddenBeyondDetail)} more
                              </p>
                            )}
                          </details>
                        </li>
                      )}
                    </ul>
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
                {epoch.knows.length > 0 && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs text-[color:var(--foreground-faint)]">
                      What this era knows, in plain terms
                    </summary>
                    <ul className="mt-2 flex flex-col gap-1.5 text-sm text-[color:var(--foreground-dim)] list-disc pl-4">
                      {epoch.knows.map((k, i) => (
                        <li key={i}>{k}</li>
                      ))}
                    </ul>
                  </details>
                )}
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
