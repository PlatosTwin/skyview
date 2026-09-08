import Link from "next/link";
import type { ArrivalStar } from "@/lib/horizon";
import { formatDistance, formatNumber } from "@/lib/format";

/**
 * The arriving-star list for one event, in the same shape as the landing
 * page's arrivals list: name (linking to the detail view), distance with
 * uncertainty where known, and spectral type. `overflowCount` renders the
 * same quiet "and N more" line the landing page uses when a shell holds
 * more stars than are shown.
 */
export function StarList({
  eventId,
  stars,
  overflowCount,
}: {
  eventId: string;
  stars: ArrivalStar[];
  overflowCount: number;
}) {
  return (
    <>
      <ul className="flex flex-col gap-1.5 text-sm">
        {stars.map((s) => (
          <li key={s.index} className="flex items-baseline justify-between gap-4">
            <Link
              href={`/sky?mode=detail&e=${eventId}&star=${s.index}`}
              className="min-w-0 truncate hover:underline"
            >
              {s.name}
              {s.constellation && !s.name.endsWith(s.constellation) ? ` (${s.constellation})` : ""}
            </Link>
            <span className="shrink-0 text-[color:var(--foreground-faint)] tabular-nums">
              {formatDistance(s.distLy, s.distErrLy)}
              {s.spectralType ? ` · ${s.spectralType}` : ""}
            </span>
          </li>
        ))}
      </ul>
      {overflowCount > 0 && (
        <p className="mt-2 text-xs text-[color:var(--foreground-faint)]">and {formatNumber(overflowCount)} more</p>
      )}
    </>
  );
}
