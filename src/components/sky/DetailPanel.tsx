"use client";

import { useMemo, useState } from "react";
import type { HistoricalEvent } from "@/data/events";
import type { CensusEstimate } from "@/lib/census";
import { formatCount } from "@/lib/census";
import { EVENT_PALETTE } from "./palette";

export interface EventWithRadius extends HistoricalEvent {
  radiusLy: number;
}

export interface SelectedEventDetail {
  id: string;
  title: string;
  radiusLy: number;
  /** Catalogued star count within radiusLy (client subset, stars.bin) — an exact count, not sampled. */
  count: number;
  colorIndex: number;
  /** Density-model estimate of how many stars are actually within radiusLy. */
  estimate: CensusEstimate;
}

const MAX_SELECTED = 6;

/** formatCount's magnitude text without its leading "about"/"roughly" — for
 * a range's own two endpoints, which read better bare, e.g. "(range 1,600 to
 * 2,400)" rather than "(range about 1,600–about 2,400)". */
function formatCountBare(n: number): string {
  return formatCount(n).replace(/^(about|roughly)\s+/, "");
}

export default function DetailPanel({
  events,
  selectedIds,
  onToggle,
  selectedDetails,
  focusStarNote,
}: {
  events: EventWithRadius[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  selectedDetails: SelectedEventDetail[];
  /** Plain-English note for a deep-linked star that isn't drawn in this
   * client's smaller catalog (Task 6b — moved here from a top-centre banner
   * in SkyApp, which only existed there because that agent didn't own this
   * file at the time). Null when there's nothing to say. */
  focusStarNote: string | null;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("all");
  // Mobile-only: the panel collapses to a bottom-sheet toggle so it doesn't
  // cover the whole narrow viewport (and the HUD/canvas controls beneath
  // it); on md+ screens it is always the full left sidebar regardless of
  // this state (see the `md:` overrides below).
  //
  // Task 6a: default collapsed, UNLESS the page was reached with an event
  // already selected in the URL (a deep link from the landing page,
  // `?mode=detail&e=...&star=...`) — a visitor who followed a link to see
  // one specific star and event shouldn't land with the explanation hidden.
  // Lazy `useState` initializer, so this only looks at `selectedIds` once,
  // at mount — picking a second event later doesn't force it back open.
  const [collapsed, setCollapsed] = useState(() => selectedIds.length === 0);

  const categories = useMemo(
    () => Array.from(new Set(events.map((e) => e.category))).sort(),
    [events],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return events.filter((e) => {
      if (category !== "all" && e.category !== category) return false;
      if (q && !e.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [events, query, category]);

  return (
    <div
      data-sky-obstacle
      className={`pointer-events-auto fixed inset-x-0 bottom-0 z-10 flex flex-col rounded-t-lg border-t border-[color:var(--hairline)] bg-[color:var(--background)]/95 backdrop-blur-sm md:static md:inset-auto md:h-full md:w-80 md:rounded-none md:border-t-0 md:border-r md:bg-[color:var(--background)]/90 ${
        // Expanded height is capped well short of 100vh so the sheet never
        // climbs into the HUD's epoch-legend panel (now two count lines per
        // epoch plus a haze note, roughly 380-420px tall) pinned to the
        // top-right corner - a plain "70vh" reaches into it on common phone
        // heights (e.g. 812px).
        collapsed ? "h-12" : "h-[min(65vh,calc(100vh-420px))]"
      } md:h-full`}
    >
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed}
        className="flex shrink-0 items-center justify-between px-3 py-3 text-left text-sm text-[color:var(--foreground-dim)] md:hidden"
      >
        <span>
          Events{selectedIds.length > 0 ? ` (${selectedIds.length} of ${MAX_SELECTED} picked)` : ""}
        </span>
        <span className="text-xs text-[color:var(--foreground-faint)]">
          {collapsed ? "Show" : "Hide"}
        </span>
      </button>

      <div
        className={`min-h-0 flex-1 flex-col overflow-hidden ${collapsed ? "hidden" : "flex"} md:flex`}
      >
        {focusStarNote && (
          <div className="border-b border-[color:var(--hairline)] p-3 text-[11px] leading-relaxed text-[color:var(--foreground-dim)]">
            {focusStarNote}
          </div>
        )}

        <div className="flex flex-col gap-2 border-b border-[color:var(--hairline)] p-3">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search events"
            title="Type part of an event's name to filter the list"
            className="rounded border border-[color:var(--hairline)] bg-transparent px-2 py-1.5 text-sm placeholder:text-[color:var(--foreground-faint)]"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            title="Show only events of one kind"
            className="rounded border border-[color:var(--hairline)] bg-[color:var(--background)] px-2 py-1.5 text-sm capitalize"
          >
            <option value="all">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c} className="capitalize">
                {c}
              </option>
            ))}
          </select>
          {/* Plain-language equivalent of the two fields' `title` tooltips
              above (Task 5c — those never fire on touch): search filters by
              name, the dropdown filters by category. Always visible, not
              just on hover. */}
          <div className="text-[11px] text-[color:var(--foreground-faint)]">
            Type a name to search, or pick a category to filter. Pick up to {MAX_SELECTED} events below to see which
            stars are seeing them.
          </div>
          <div className="text-[11px] text-[color:var(--foreground-faint)]">
            {selectedIds.length}/{MAX_SELECTED} selected
          </div>
        </div>

        {selectedDetails.length > 0 && (
          <div className="flex flex-col gap-2 border-b border-[color:var(--hairline)] p-3 text-xs">
            {selectedDetails.map((d) => (
              <div key={d.id} className="flex flex-col gap-0.5">
                <span className="flex items-center gap-1.5 truncate">
                  <span
                    className="inline-block h-2 w-2 shrink-0 rounded-full"
                    style={{ background: EVENT_PALETTE[d.colorIndex % EVENT_PALETTE.length] }}
                  />
                  <span className="truncate text-[color:var(--foreground)]">{d.title}</span>
                </span>
                <span
                  className="pl-3.5 text-[color:var(--foreground-faint)]"
                  title={`Catalog: ${d.count.toLocaleString("en-US")} stars actually catalogued within this radius. Reality: a density-model estimate, ${formatCountBare(d.estimate.low)} to ${formatCountBare(d.estimate.high)}.`}
                >
                  radius {Math.round(d.radiusLy).toLocaleString("en-US")} ly · {d.count.toLocaleString("en-US")}{" "}
                  stars in view · {formatCount(d.estimate.estimate)} stars in reality (range{" "}
                  {formatCountBare(d.estimate.low)}–{formatCountBare(d.estimate.high)})
                </span>
              </div>
            ))}
            <div className="pt-1 text-[11px] text-[color:var(--foreground-faint)]">
              &ldquo;In view&rdquo; is the exact count in this site&rsquo;s catalog, which is missing most dim
              stars past about 100 light-years. &ldquo;In reality&rdquo; comes from a density model of the
              Milky Way — see{" "}
              <a href="/about#counts" className="underline hover:text-[color:var(--foreground-dim)]">
                Method
              </a>
              .
            </div>
          </div>
        )}

        <ul className="flex-1 overflow-y-auto">
          {filtered.map((e) => {
          const selected = selectedIds.includes(e.id);
          const idx = selectedIds.indexOf(e.id);
          const disabled = !selected && selectedIds.length >= MAX_SELECTED;
          return (
            <li key={e.id}>
              <button
                onClick={() => onToggle(e.id)}
                disabled={disabled}
                className={`flex w-full items-start gap-2 border-b border-[color:var(--hairline)] px-3 py-2 text-left text-xs transition-colors ${
                  disabled ? "opacity-40" : "hover:bg-white/[0.03]"
                }`}
              >
                <span
                  className="mt-1 inline-block h-2 w-2 shrink-0 rounded-full border border-[color:var(--hairline-strong)]"
                  style={{
                    background: selected ? EVENT_PALETTE[idx % EVENT_PALETTE.length] : "transparent",
                  }}
                />
                <span className="flex flex-col">
                  <span className="text-[color:var(--foreground)]">{e.title}</span>
                  <span className="text-[color:var(--foreground-faint)]">
                    {e.year <= 0 ? `${1 - e.year} BCE` : e.year} · {e.category} ·{" "}
                    {Math.round(e.radiusLy).toLocaleString("en-US")} ly
                  </span>
                </span>
              </button>
            </li>
          );
          })}
          {filtered.length === 0 && (
            <li className="p-3 text-xs text-[color:var(--foreground-faint)]">No events match.</li>
          )}
        </ul>
      </div>
    </div>
  );
}
