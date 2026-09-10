import Link from "next/link";
import type { NextArrival } from "@/lib/horizon";
import { starDeepLinkId, starListLabel, type StarCatalog } from "@/lib/stars";
import { estimateStarsWithin, formatCount } from "@/lib/census";
import { formatDistance, formatMoreEvents, formatNumber, formatUTCDate } from "@/lib/format";

/**
 * The soonest this many rows get a full row; the rest collapse under
 * "later". Framed as a day window in the design, but this catalog rounds
 * star distances to the point where most of its 650+ events already have
 * their next uncounted star arriving within days of each other — a
 * day-based cutoff (e.g. "next 90 days") barely shrinks the row count, so
 * the cap that actually keeps this table's weight (and the RSC payload
 * that duplicates it) bounded is a fixed count of the soonest rows.
 */
const MAX_FULL_ROWS = 90;

/**
 * Of the rows that don't get a full row, only this many get a compact
 * event+date line in the collapsed `<details>` list; the remainder (still
 * almost all of them, for this catalog) folds into a single trailing count
 * instead of one `<li>` each — the same "and N more" overflow pattern used
 * everywhere else on this page, applied one tier further out.
 */
const MAX_LATER_LISTED = 60;

/** "today" / "tomorrow" / "N days", for a date already known to be >= now. */
function formatDaysFromNow(target: Date, now: Date): string {
  const days = Math.round((target.getTime() - now.getTime()) / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "tomorrow";
  return `${formatNumber(days)} days`;
}

/**
 * Compact table of every event's next star: soonest arrival first. Scrolls
 * horizontally inside its own container on narrow screens so the page
 * itself never gains horizontal overflow.
 *
 * The `MAX_FULL_ROWS` soonest rows get the full breakdown; the rest collapse
 * into a `<details>` list with just the event and date, so the long tail of
 * events (most of the catalog, for most events) doesn't cost a full row's
 * worth of markup each. `rows` is already sorted soonest-first.
 */
export function NextTable({ rows, stars, now }: { rows: NextArrival[]; stars: StarCatalog; now: Date }) {
  const soonRows = rows.slice(0, MAX_FULL_ROWS);
  const laterRows = rows.slice(MAX_FULL_ROWS);
  const listedLater = laterRows.slice(0, MAX_LATER_LISTED);
  const moreLaterCount = laterRows.length - listedLater.length;

  return (
    <>
      {/* Scoped, reused classes instead of per-cell Tailwind utility strings:
          this table can carry hundreds of rows, so a class repeated on every
          <td> (e.g. "py-2.5 pr-4 tabular-nums text-[color:var(--foreground-dim)]
          whitespace-nowrap") costs bytes proportional to row count. One
          <style> block here (paid once) replaces that with a couple of
          single-purpose class names, which is what keeps this route's
          rendered weight (and the RSC payload that duplicates it) in check. */}
      <style>{`
        .nx-table{width:100%;min-width:520px;font-size:.875rem;border-collapse:collapse}
        .nx-table th{text-align:left;font-size:.75rem;text-transform:uppercase;letter-spacing:.05em;color:var(--foreground-faint);font-weight:400;border-bottom:1px solid var(--hairline);padding:0 1rem .5rem 0}
        .nx-table td{padding:.625rem 1rem .625rem 0;border-bottom:1px solid var(--hairline)}
        .nx-table tr:last-child td{border-bottom:0}
        .nx-n{font-variant-numeric:tabular-nums;color:var(--foreground-dim);white-space:nowrap}
        .nx-table a:hover{text-decoration:underline}
        .nx-later li{display:flex;align-items:baseline;justify-content:space-between;gap:1rem}
        .nx-later span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .nx-later span:last-child{flex-shrink:0;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--foreground-faint)}
      `}</style>
      {/* docs/review-2026-09-09.md Phase 4.4: this table used to carry a separate "From now"
          column that only duplicated the Date column in different units and
          made the table wider than a phone needed to see. It's folded into
          the Date cell instead ("10 Sept 2026 (tomorrow)") — one column
          fewer, not a second copy of the same value shown/hidden by width. */}
      <div className="overflow-x-auto">
        <table className="nx-table">
          <thead>
            <tr>
              <th>Event</th>
              <th>Next star</th>
              <th>Distance</th>
              <th>Date</th>
              <th>Stars reached so far (estimate)</th>
            </tr>
          </thead>
          <tbody>
            {soonRows.map((r) => {
              // `r.star!.name` came from `displayName`, which falls back to
              // a bare catalog id ("Gaia DR3 2877184645833112064") for a
              // star with no proper name/Bayer/Flamsteed/Gliese
              // designation — not something a reader can hold in their
              // head. `starListLabel` swaps that for a short readable
              // stand-in. Unlike the narrative star lists elsewhere on this
              // site, this table doesn't also carry the original id as a
              // `title` here — at up to `MAX_FULL_ROWS` rows, one more
              // attribute per row (doubled again in the RSC payload this
              // static page ships) is real weight, and the id isn't lost:
              // it's still the `?star=` value in the row's own link.
              const { label } = starListLabel(r.star!.name, r.star!.constellation, r.star!.spectralType, r.star!.ci);
              return (
                <tr key={r.event.id}>
                  <td>{r.event.title}</td>
                  <td>
                    <Link href={`/sky?mode=detail&e=${r.event.id}&star=${starDeepLinkId(stars, r.star!.index)}`}>
                      {label}
                    </Link>
                  </td>
                  <td className="nx-n">{formatDistance(r.star!.distLy, r.star!.distErrLy)}</td>
                  <td className="nx-n">
                    {formatUTCDate(r.arrivalDate!)} ({formatDaysFromNow(r.arrivalDate!, now)})
                  </td>
                  <td className="nx-n">{formatCount(estimateStarsWithin(r.currentRadiusLy).estimate)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {laterRows.length > 0 && (
        <details className="mt-6">
          <summary className="cursor-pointer text-sm text-[color:var(--foreground-dim)]">
            Later ({formatNumber(laterRows.length)} more event{laterRows.length === 1 ? "" : "s"})
          </summary>
          <ul className="nx-later mt-3 flex flex-col gap-1.5 text-sm text-[color:var(--foreground-dim)]">
            {listedLater.map((r) => (
              <li key={r.event.id}>
                <span>{r.event.title}</span>
                <span>{formatUTCDate(r.arrivalDate!)}</span>
              </li>
            ))}
          </ul>
          {moreLaterCount > 0 && (
            <p className="mt-2 text-xs text-[color:var(--foreground-faint)]">{formatMoreEvents(moreLaterCount)}</p>
          )}
        </details>
      )}
    </>
  );
}
