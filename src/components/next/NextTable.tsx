import Link from "next/link";
import type { NextArrival } from "@/lib/horizon";
import { estimateStarsWithin, formatCount } from "@/lib/census";
import { formatDistance, formatNumber, formatUTCDate } from "@/lib/format";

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
 */
export function NextTable({ rows, now }: { rows: NextArrival[]; now: Date }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[700px] text-sm border-collapse">
        <thead>
          <tr className="text-left text-xs uppercase tracking-wide text-[color:var(--foreground-faint)]">
            <th className="border-b hairline pb-2 pr-4 font-normal">Event</th>
            <th className="border-b hairline pb-2 pr-4 font-normal">Next star</th>
            <th className="border-b hairline pb-2 pr-4 font-normal">Distance</th>
            <th className="border-b hairline pb-2 pr-4 font-normal">Date</th>
            <th className="border-b hairline pb-2 pr-4 font-normal">From now</th>
            <th className="border-b hairline pb-2 font-normal">Stars reached so far</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.event.id} className="border-b hairline last:border-b-0">
              <td className="py-2.5 pr-4">{r.event.title}</td>
              <td className="py-2.5 pr-4">
                <Link
                  href={`/sky?mode=detail&e=${r.event.id}&star=${r.star!.index}`}
                  className="hover:underline"
                >
                  {r.star!.name}
                </Link>
              </td>
              <td className="py-2.5 pr-4 tabular-nums text-[color:var(--foreground-dim)] whitespace-nowrap">
                {formatDistance(r.star!.distLy, r.star!.distErrLy)}
              </td>
              <td className="py-2.5 pr-4 tabular-nums text-[color:var(--foreground-dim)] whitespace-nowrap">
                {formatUTCDate(r.arrivalDate!)}
              </td>
              <td className="py-2.5 pr-4 tabular-nums text-[color:var(--foreground-dim)] whitespace-nowrap">
                {formatDaysFromNow(r.arrivalDate!, now)}
              </td>
              <td className="py-2.5 tabular-nums text-[color:var(--foreground-dim)] whitespace-nowrap">
                {formatCount(estimateStarsWithin(r.currentRadiusLy).estimate)} (estimate)
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
