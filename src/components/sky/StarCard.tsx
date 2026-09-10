"use client";

import type { ArrivalStar } from "@/lib/horizon";
import { starListLabel } from "@/lib/stars";
import type { SeenYear } from "@/lib/time";
import type { EventWithRadius } from "./DetailPanel";

export interface StarCardEventRelation {
  event: EventWithRadius;
  /** event.radiusLy - star.distLy: near zero means the event's light is
   * passing this star right around now; positive means it already passed. */
  deltaLy: number;
}

function formatLy(n: number): string {
  const digits = n < 10 ? 2 : n < 1000 ? 1 : 0;
  return `${n.toLocaleString("en-US", { maximumFractionDigits: digits })} light-years`;
}

/** Same BCE convention used throughout the app (DetailPanel, HUD): astronomical
 * year 0 = 1 BCE. */
function formatYear(y: number): string {
  const r = Math.round(y);
  return r <= 0 ? `${1 - r} BCE` : `${r}`;
}

/**
 * Task 1: the visualizer's answer to its own question. A persistent card
 * (stays until dismissed — not a tooltip that vanishes when the pointer
 * moves) that says which star was picked, how far it is, and what year of
 * Earth's history its arriving light left, honestly hedged when the
 * catalog's own distance error is large enough to actually matter (Task 1c).
 */
export default function StarCard({
  star,
  year,
  eventRelation,
  onClose,
  onCenter,
}: {
  star: ArrivalStar;
  year: SeenYear;
  eventRelation: StarCardEventRelation | null;
  onClose: () => void;
  onCenter?: () => void;
}) {
  const hasRange = year.yearLow !== null && year.yearHigh !== null;

  // Same readable label the arrivals lists use, so a star is described the
  // same way whether you meet it on the landing page or here in the sky.
  const { label: readableName, secondary: catalogId } = starListLabel(
    star.name,
    star.constellation,
    star.spectralType,
    star.ci,
  );

  // Some catalogued stars carry a distance error so small (a fraction of a
  // light-year) that rounding it to the same precision as the distance
  // itself would print "give or take about 0 light-years" — a technically
  // true but nonsensical thing to say. Skip the clause entirely rather than
  // show that.
  const formattedErr = star.distErrLy && star.distErrLy > 0 ? formatLy(star.distErrLy) : null;
  const errIsNegligible = formattedErr === null || formattedErr.startsWith("0 ");
  const distanceLine = errIsNegligible
    ? `${readableName} is about ${formatLy(star.distLy)} away.`
    : `${readableName} is about ${formatLy(star.distLy)} away, give or take about ${formattedErr}.`;

  const yearLine = hasRange
    ? `Light reaching it right now left Earth sometime between ${formatYear(year.yearLow!)} and ${formatYear(year.yearHigh!)}. This star's distance isn't measured precisely enough to pin down a single year.`
    : `Light reaching it right now left Earth around ${formatYear(year.year)}. That's the year of Earth's history this star is currently "seeing."`;

  const eventLine = eventRelation
    ? eventRelation.deltaLy > 3
      ? `Light carrying news of "${eventRelation.event.title}" (${formatYear(eventRelation.event.year)}) passed this star about ${Math.round(eventRelation.deltaLy).toLocaleString("en-US")} years ago.`
      : `Light carrying "${eventRelation.event.title}" (${formatYear(eventRelation.event.year)}) is reaching this star right around now.`
    : null;

  return (
    <div
      data-sky-obstacle
      role="dialog"
      aria-label={`About ${readableName}`}
      className="pointer-events-auto fixed inset-x-4 bottom-16 z-20 rounded border border-[color:var(--hairline-strong)] bg-[color:var(--background-raised)]/95 p-3 text-xs shadow-lg backdrop-blur-sm md:inset-x-auto md:right-4 md:bottom-4 md:w-80"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="text-sm font-medium text-[color:var(--foreground)]">
          {readableName}
          {catalogId && (
            <span className="ml-2 text-[11px] font-normal text-[color:var(--foreground-faint)]">
              {catalogId}
            </span>
          )}
        </div>
        <button
          onClick={onClose}
          aria-label="Dismiss this star's card"
          className="shrink-0 rounded px-1 text-[color:var(--foreground-faint)] hover:text-[color:var(--foreground)]"
        >
          ✕
        </button>
      </div>
      {catalogId === undefined && (star.constellation || star.spectralType) && (
        <div className="mt-0.5 text-[11px] text-[color:var(--foreground-faint)]">
          {star.constellation}
          {star.constellation && star.spectralType ? " \u00b7 " : ""}
          {star.spectralType}
        </div>
      )}
      <p className="mt-2 leading-relaxed text-[color:var(--foreground-dim)]">{distanceLine}</p>
      <p className="mt-1.5 leading-relaxed text-[color:var(--foreground)]">{yearLine}</p>
      {eventLine && <p className="mt-1.5 leading-relaxed text-[color:var(--foreground-dim)]">{eventLine}</p>}
      <p className="mt-2 text-[11px] text-[color:var(--foreground-faint)]">
        This is a way to measure light-years against human history. It isn&rsquo;t a claim that anyone at this star can really see Earth.
      </p>
      {onCenter && (
        <button
          onClick={onCenter}
          className="mt-2 rounded border border-[color:var(--hairline)] px-2 py-1 text-[11px] text-[color:var(--foreground-dim)] hover:text-[color:var(--foreground)]"
        >
          Center the view here
        </button>
      )}
    </div>
  );
}
