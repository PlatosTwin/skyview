import type { Metadata } from "next";
import Link from "next/link";
import { loadStarsNode } from "@/lib/stars.node";
import { upcomingArrivals, nextArrivalPerEvent } from "@/lib/horizon";
import { jdNowUTC } from "@/lib/time";
import { EVENTS } from "@/data/events";
import { formatNumber, formatYear } from "@/lib/format";
import { DayGroup } from "@/components/next/DayGroup";
import { NextTable } from "@/components/next/NextTable";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: "Up next - Light Horizon",
  description:
    "Which stars are about to start seeing a historical event, over the next 30 days and beyond.",
};

const WINDOW_DAYS = 30;

/**
 * How many days out (from tomorrow, day offset 1) the 30-day list still
 * shows a full per-star breakdown. Today itself (offset 0) already gets that
 * treatment on the landing page, so /next spends the extra detail on the
 * days just past it instead of repeating today; everything from offset
 * `DETAIL_WINDOW_END_OFFSET + 1` on gets the one-line summary.
 */
const DETAIL_WINDOW_START_OFFSET = 1;
const DETAIL_WINDOW_END_OFFSET = 3;

/**
 * How many stars `upcomingArrivals` keeps per event per day before folding
 * the rest into `overflowCount` — kept at `upcomingArrivals`' own default
 * (not raised) since every one of these rows now also carries a `title`
 * attribute for unnamed stars (docs/review-2026-09-09.md Phase 2), a real per-row cost;
 * `StarList`'s own visible cap (`VISIBLE_STARS` there) already keeps most
 * of them behind a `<details>`, but a `<details>` still ships its content
 * in the HTML, so the total fetched per event is what actually bounds this
 * page's weight.
 */
const MAX_STARS_FETCHED_PER_EVENT = 6;

/** The count sentence's one dynamic, accent-worthy number (the star count),
 * split from its surrounding text (docs/review-2026-09-09.md Phase 4's "spend the accent on
 * one thing per page"). `count` is "" when there is nothing to highlight. */
interface CountSentence {
  before: string;
  count: string;
  after: string;
}

/**
 * The dynamic middle of the explanatory paragraph: a factual count sentence
 * built from the actual 30-day window. Kept out of the h1 (which stays a
 * short, fixed phrase) so a large star or event count can never make the
 * headline wrap.
 */
function countSentenceFor(days: ReturnType<typeof upcomingArrivals>): CountSentence {
  if (days.length === 0) {
    return {
      before: `No star's catalog distance lines up with an event in the next ${WINDOW_DAYS} days.`,
      count: "",
      after: "",
    };
  }
  const eventIds = new Set<string>();
  let starCount = 0;
  for (const day of days) {
    for (const ev of day.events) {
      eventIds.add(ev.event.id);
      starCount += ev.stars.length + ev.overflowCount;
    }
  }
  const starWord = starCount === 1 ? "star" : "stars";
  const eventWord = eventIds.size === 1 ? "event" : "events";
  return {
    before: `Over the next ${WINDOW_DAYS} days, ${formatNumber(eventIds.size)} ${eventWord} reach `,
    count: formatNumber(starCount),
    after: ` new ${starWord}.`,
  };
}

export default function NextPage() {
  const stars = loadStarsNode();
  const now = new Date();
  const jdNow = jdNowUTC(now);
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  const days = upcomingArrivals(stars, EVENTS, now, WINDOW_DAYS, MAX_STARS_FETCHED_PER_EVENT);
  const countSentence = countSentenceFor(days);

  // For the year-precision disclosure (3b), counted from the real data
  // rather than hard-coded, same as the landing page.
  const yearOnlyEventCount = EVENTS.filter((e) => e.precision === "year").length;

  const nextPerEvent = nextArrivalPerEvent(stars, EVENTS, now);
  const withNextStar = nextPerEvent.filter((r) => !r.beyondCatalog);
  const beyondCatalog = nextPerEvent.filter((r) => r.beyondCatalog);

  return (
    <main className="page-measure w-full flex-1 min-w-0 overflow-x-hidden py-12 pb-24">
      {/* Shared, page-scoped rules paid once here instead of being repeated
          as Tailwind utility classNames on every star link / event header
          the 30-day list can render (up to MAX_FULL_EVENTS_PER_DAY events
          per detail day, each with its own star list). */}
      <style>{`
        .star-list a:hover{text-decoration:underline}
        .dg-head{display:flex;align-items:baseline;justify-content:space-between;gap:1rem;margin-bottom:.5rem}
        .dg-head span:last-child{flex-shrink:0;font-size:.75rem;color:var(--foreground-faint);font-variant-numeric:tabular-nums}
      `}</style>
      <p className="font-display text-sm uppercase tracking-[0.15em] text-[color:var(--foreground-faint)] mb-3">
        Up next
      </p>
      {/* Same enlarged, wrap-checked size as the landing page's h1 (see its
          doc comment) — this text is fixed and short, so it is comfortably
          inside the safe width at this size. */}
      <h1 className="font-display leading-tight mb-5 text-[clamp(1.625rem,4vw,2.25rem)]">
        The next stars to catch up
      </h1>
      <p className="text-lg leading-relaxed mb-14 text-[color:var(--foreground)]">
        Every historical event&rsquo;s light keeps spreading outward, so it keeps reaching new
        stars in the catalog. {countSentence.before}
        {countSentence.count && <span style={{ color: "var(--accent)" }}>{countSentence.count}</span>}
        {countSentence.after} The table further down shows when every event next reaches a new
        star after that. &ldquo;Reaching&rdquo; and &ldquo;catching up&rdquo; are figures of
        speech. Nobody is out there.{" "}
        <Link href="/about" className="underline decoration-[color:var(--hairline-strong)]">
          More on the method
        </Link>
        .
      </p>

      <section className="mb-16">
        <h2 className="font-display text-xl mb-1">The next 30 days</h2>
        <p className="text-xs text-[color:var(--foreground-faint)] mb-2">
          Grouped by the day a star&rsquo;s catalog distance lines up with an event. Only days
          with at least one arrival are shown. The next few days list each arriving star; farther
          out, each event gets a one-line count and its nearest star instead.
        </p>
        <p className="text-xs text-[color:var(--foreground-faint)] mb-2">
          For the {formatNumber(yearOnlyEventCount)} of {formatNumber(EVENTS.length)} events we
          only know the year of, we use 1 January for this calculation. The true arrival day for
          a given star could be off by up to a year.
        </p>
        <p className="text-xs text-[color:var(--foreground-faint)] mb-6">
          A distance written as, say, 1,234 ± 56 ly uses &ldquo;±&rdquo; to mean give or take: 56
          light-years either way is the catalog&rsquo;s stated margin of error.
        </p>
        {days.length === 0 ? (
          <p className="text-[color:var(--foreground-dim)] text-sm">
            No star&rsquo;s catalog distance lines up with an event in the next {WINDOW_DAYS} days.
            That happens often, since the catalog only has exact distances for some stars.
          </p>
        ) : (
          <ul className="flex flex-col">
            {days.map((day) => {
              const dayOffset = Math.round((day.date.getTime() - todayStart.getTime()) / 86400000);
              const detail = dayOffset >= DETAIL_WINDOW_START_OFFSET && dayOffset <= DETAIL_WINDOW_END_OFFSET;
              return (
                <DayGroup key={day.date.toISOString()} day={day} stars={stars} jdNow={jdNow} detail={detail} />
              );
            })}
          </ul>
        )}
      </section>

      <section className="mb-16">
        <h2 className="font-display text-xl mb-1">Every event&rsquo;s next star</h2>
        <p className="text-xs text-[color:var(--foreground-faint)] mb-6">
          For each event, the next catalogued star its light has not reached yet, soonest first.
        </p>
        {withNextStar.length > 0 && <NextTable rows={withNextStar} stars={stars} now={now} />}

        {beyondCatalog.length > 0 && (
          <div className="mt-8">
            <h3 className="font-display text-base mb-2">Beyond the catalog</h3>
            <p className="text-sm text-[color:var(--foreground-faint)] mb-3">
              These events&rsquo; light has already passed every star in the catalog. There is no
              next arrival to show.
            </p>
            <ul className="flex flex-col gap-1.5 text-sm text-[color:var(--foreground-dim)]">
              {beyondCatalog.map((r) => (
                <li key={r.event.id} className="flex items-baseline justify-between gap-4">
                  <span>
                    {r.event.title} ({formatYear(r.event.year)})
                  </span>
                  <span className="shrink-0 text-[color:var(--foreground-faint)] tabular-nums">
                    now {formatNumber(r.currentRadiusLy)} ly out
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <footer className="border-t hairline pt-6 text-sm text-[color:var(--foreground-faint)] leading-relaxed">
        Dates here follow the same rounded catalog distances as the rest of the site, so they are
        estimates, not exact predictions.{" "}
        <Link href="/about" className="underline decoration-[color:var(--hairline-strong)]">
          Method, sources, and notes
        </Link>
        .
      </footer>
    </main>
  );
}
