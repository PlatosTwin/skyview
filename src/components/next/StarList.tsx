import Link from "next/link";
import type { ArrivalStar } from "@/lib/horizon";
import { starDeepLinkId, starListLabel, starDescriptor, type StarCatalog } from "@/lib/stars";
import { formatDistance, formatNumber } from "@/lib/format";

/**
 * How many stars get their own row before the rest fold into a plain "and N
 * more" line (docs/review-2026-09-09.md Phase 2.1's cap-then-disclose pattern, applied at the
 * fetch size this page already uses — see `MAX_STARS_FETCHED_PER_EVENT` in
 * next/page.tsx — rather than a `<details>` per event: at a fetch cap of 6,
 * the 1-2 stars a `<details>` wrapper would be hiding cost more in markup
 * (and, since this page duplicates its content into the RSC payload, that
 * cost is paid twice) than they're worth revealing. The landing page's own
 * per-event list, which can have a genuinely large remainder, uses a real
 * `<details>` instead — see `src/app/page.tsx`.
 */
const VISIBLE_STARS = 5;

function starRow(catalog: StarCatalog, eventId: string, s: ArrivalStar) {
  const { label, secondary } = starListLabel(s.name, s.constellation, s.spectralType, s.ci);
  // See the identical suppression in `src/app/page.tsx`'s `StarRow`: a bare
  // catalog id's replacement label already states the colour word (from the
  // ci fallback, which now fires for ~98.4% of stars), so repeating it here
  // would cost real per-row weight for no new information.
  const descriptor = secondary ? null : starDescriptor(s.spectralType, s.ci);
  return (
    <li key={s.index}>
      {/* No `title` carrying the original id here (unlike the landing
          page's equivalent row) — this list, like NextTable, repeats often
          enough on this page that the extra attribute's weight (doubled
          again in the RSC payload) isn't worth it; the id is still the
          `?star=` value in the link itself. */}
      <Link href={`/sky?mode=detail&e=${eventId}&star=${starDeepLinkId(catalog, s.index)}`}>{label}</Link>
      {!secondary && s.constellation && !s.name.endsWith(s.constellation) ? ` (${s.constellation})` : ""}
      {" — "}
      {formatDistance(s.distLy, s.distErrLy)}
      {descriptor ? ` · ${descriptor}` : ""}
    </li>
  );
}

/**
 * The arriving-star list for one event: name (linking to the detail view,
 * or, for a star with no proper/Bayer/Flamsteed/Gliese name, a short
 * readable stand-in built from a plain colour word — spectral type where
 * available, the B-V colour index otherwise — and its position-derived
 * constellation, see `starListLabel`), distance with uncertainty where
 * known, and a plain-language heat+colour descriptor in place of a raw code
 * like "K2V" (`starDescriptor`). Only the first `VISIBLE_STARS` get a row;
 * the rest fold into a single
 * honest "and N more" line — `overflowCount` (stars this shell reached that
 * `upcomingArrivals` didn't even keep a row for) is added into that same
 * count, so the real total is never hidden even though not every one of
 * them gets its own line.
 *
 * Deliberately plain markup — a single text line per star with no per-item
 * layout classes — because this list is repeated for every event on every
 * day shown in detail on the landing page and the /next page's near-term
 * window; a flex/justify-between treatment here (as most other lists in the
 * app use) would multiply a few hundred bytes of class names across
 * thousands of rows for no visual gain a reader would notice. The parent
 * `<ul>` carries the shared text size and color instead.
 */
export function StarList({
  eventId,
  stars,
  catalog,
  overflowCount,
}: {
  eventId: string;
  stars: ArrivalStar[];
  /** The server catalog `stars[].index` was resolved against — needed to
   * turn that array position into a stable `?star=` id (see `stars.ts`'s
   * `starDeepLinkId` doc comment: an index alone means nothing once it
   * crosses into `/sky`'s client-side, smaller catalog). */
  catalog: StarCatalog;
  overflowCount: number;
}) {
  const shown = stars.slice(0, VISIBLE_STARS);
  const remaining = stars.length - shown.length + overflowCount;

  return (
    <ul className="star-list flex flex-col gap-1 text-sm text-[color:var(--foreground-dim)]">
      {shown.map((s) => starRow(catalog, eventId, s))}
      {remaining > 0 && <li className="text-xs text-[color:var(--foreground-faint)]">and {formatNumber(remaining)} more</li>}
    </ul>
  );
}
