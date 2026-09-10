import Link from "next/link";
import type { ArrivalStar } from "@/lib/horizon";
import { starDeepLinkId, type StarCatalog } from "@/lib/stars";
import { formatDistance, formatNumber } from "@/lib/format";

/**
 * The arriving-star list for one event: name (linking to the detail view),
 * distance with uncertainty where known, and spectral type, one per line.
 * `overflowCount` renders the same quiet "and N more" line the landing page
 * uses when a shell holds more stars than are shown.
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
  return (
    <ul className="star-list flex flex-col gap-1 text-sm text-[color:var(--foreground-dim)]">
      {stars.map((s) => (
        <li key={s.index}>
          <Link href={`/sky?mode=detail&e=${eventId}&star=${starDeepLinkId(catalog, s.index)}`}>
            {s.name}
          </Link>
          {s.constellation && !s.name.endsWith(s.constellation) ? ` (${s.constellation})` : ""}
          {" — "}
          {formatDistance(s.distLy, s.distErrLy)}
          {s.spectralType ? ` · ${s.spectralType}` : ""}
        </li>
      ))}
      {overflowCount > 0 && (
        <li className="text-xs text-[color:var(--foreground-faint)]">and {formatNumber(overflowCount)} more</li>
      )}
    </ul>
  );
}
