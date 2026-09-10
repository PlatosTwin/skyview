"use client";

import { useEffect, useRef } from "react";
import type { CensusEstimate } from "@/lib/census";
import { formatCount } from "@/lib/census";
import type { RingsMode, ScaleMode, SkyMode } from "./types";

export interface EpochLegendRow {
  key: string;
  label: string;
  color: string;
  minLy: number;
  maxLy: number;
  /** Exact count from the loaded client catalog (stars.bin) within [minLy, maxLy]. */
  catalogued: number;
  /** Density-model estimate of how many stars are actually in that shell (band). */
  estimate: CensusEstimate;
  /** Density-model estimate of how many stars are within maxLy of Earth —
   * i.e. the running total out to this band's own outer edge, cumulative
   * from the previous (nearer) bands. Monotonic increasing outward; see
   * census.test.ts. */
  cumulativeEstimate: CensusEstimate;
}

function formatLy(n: number): string {
  return `${Math.round(n).toLocaleString("en-US")} ly`;
}

function formatRange(minLy: number, maxLy: number): string {
  return `${formatLy(minLy)}–${formatLy(maxLy)}`;
}

/** formatCount's magnitude text without its leading "about"/"roughly" — for
 * a range's own two endpoints, which read better bare (see DetailPanel's
 * identical helper). */
function formatCountBare(n: number): string {
  return formatCount(n).replace(/^(about|roughly)\s+/, "");
}

const RINGS_OPTIONS: { value: RingsMode; label: string }[] = [
  { value: "flat", label: "Flat" },
  { value: "plane", label: "In plane" },
  { value: "off", label: "Off" },
];

/**
 * Top-right epoch legend. Two independent toggles, both owner-feedback-driven:
 *
 * - `legendCollapsed`: the whole thing shrinks to an "Eras ▸" pill at the
 *   same corner ("legend needs to be smaller, period... and collapsible").
 *   Persisted in localStorage by the caller (SkyApp), default collapsed
 *   under 768px / expanded on desktop, toggled by the chevron or the `L` key.
 * - `legendDetails`: within the expanded panel, whether each row's second
 *   (muted, count-bearing) line is shown. Off by default even when
 *   expanded — "default state shows just dot + label + range" — since an
 *   unlabelled per-band count next to no running total is exactly what
 *   read as a bug ("deep time has fewer than modern humans emerge?").
 */
export default function HUD({
  mode,
  onModeChange,
  scale,
  onScaleChange,
  ringsMode,
  onRingsModeChange,
  hazeOn,
  onHazeChange,
  hazeAvailable,
  epochs,
  starCount,
  starCountFull,
  onHelp,
  legendCollapsed,
  onLegendCollapsedChange,
  legendDetails,
  onLegendDetailsChange,
  onLegendResize,
  onResetView,
  onZoomDeepTime,
}: {
  mode: SkyMode;
  onModeChange: (m: SkyMode) => void;
  scale: ScaleMode;
  onScaleChange: (s: ScaleMode) => void;
  ringsMode: RingsMode;
  onRingsModeChange: (m: RingsMode) => void;
  hazeOn: boolean;
  onHazeChange: (on: boolean) => void;
  hazeAvailable: boolean;
  epochs: EpochLegendRow[];
  /** Exact count of stars actually drawn — the loaded client catalog, stars.bin. */
  starCount: number;
  /** Exact count in the full server catalog (stars-full.bin), read client-side
   * via a tiny Range request (see stars.ts's `fetchStarsBinCount`). Null
   * until that resolves, or if it never does — the label degrades to
   * describing only `starCount` rather than blocking on it. */
  starCountFull: number | null;
  onHelp: () => void;
  legendCollapsed: boolean;
  onLegendCollapsedChange: (collapsed: boolean) => void;
  legendDetails: boolean;
  onLegendDetailsChange: (details: boolean) => void;
  /** Called whenever the legend panel's own footprint changes (collapse,
   * expand, details toggle) so the label-collision pass can react before
   * its own next periodic obstacle-rect refresh. */
  onLegendResize?: () => void;
  /** Returns the camera to the human-history default view (Task 3). */
  onResetView: () => void;
  /** Task 3's deliberate, discoverable "zoom out to a million years" move —
   * never the starting view. */
  onZoomDeepTime: () => void;
}) {
  const legendRef = useRef<HTMLDivElement>(null);

  // The legend is a `[data-sky-obstacle]` rect the renderer's label-collision
  // pass reads (SkyRenderer.refreshObstacleRects) — collapsing/expanding it,
  // or opening "details", changes its height/width, and a ResizeObserver is
  // the one mechanism that catches every path to that (toggle clicks, the
  // `L` key, even a browser font/zoom change) without hard-coding each one.
  useEffect(() => {
    const el = legendRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => onLegendResize?.());
    ro.observe(el);
    return () => ro.disconnect();
  }, [onLegendResize]);

  return (
    // Each corner is positioned independently (not two ends of one flex row)
    // on purpose: the legend's own width is meant to flex up to 88vw on
    // narrow viewports ("about 300px desktop, max 88vw mobile"), and a
    // shared flex row with the left controls panel — which does not shrink
    // below its content width — pushed the legend's box past the right edge
    // of this (overflow-hidden) container instead of respecting that cap,
    // silently clipping it off-canvas rather than showing a narrower panel.
    <div className="pointer-events-none absolute inset-0 text-xs">
      <div
        data-sky-obstacle
        className={`pointer-events-auto absolute top-4 left-4 flex flex-col gap-2 rounded border border-[color:var(--hairline)] bg-[color:var(--background)]/80 p-3 backdrop-blur-sm ${
          // Detail mode's event browser is a fixed, full-height md+ sidebar
          // (DetailPanel, md:w-80 = 320px) at this same top-left corner —
          // without this offset it sits behind that opaque sidebar and its
          // buttons (mode switch, scale, era rings, haze) become
          // permanently unclickable in Detail mode.
          mode === "detail" ? "md:left-[336px]" : ""
        }`}
      >
        <div className="flex gap-1">
          {(["full", "detail"] as SkyMode[]).map((m) => (
            <button
              key={m}
              onClick={() => onModeChange(m)}
              aria-pressed={mode === m}
              title={
                m === "full"
                  ? "Show every star and object at once"
                  : "Pick events and see which stars are seeing them"
              }
              className={`rounded px-2.5 py-1 capitalize transition-colors ${
                mode === m
                  ? "bg-[color:var(--foreground)] text-[color:var(--background)]"
                  : "text-[color:var(--foreground-dim)] hover:text-[color:var(--foreground)]"
              }`}
            >
              {m}
            </button>
          ))}
        </div>

        {/* Task 5c: these rows' `title` tooltips (below) never fire on touch
            and rarely fire on desktop — the plain-language equivalent for
            every control on this panel lives in the help overlay (the "?"
            button, top right), which is reachable by tap. An inline caption
            per row was tried and reverted: on a phone this panel already
            fills most of the screen, and doubling its height pushed it into
            the star-selection card below (Task 1) instead of fixing the
            actual problem. */}
        <div
          className="flex items-center justify-between gap-2 border-t border-[color:var(--hairline)] pt-2 text-[color:var(--foreground-dim)]"
          title="Frame this map on human history (the default), or zoom out to the full 1,000,000-year scale. Key: 0"
        >
          <span>View</span>
          <div className="flex gap-1">
            <button
              onClick={onResetView}
              className="rounded border border-[color:var(--hairline)] px-1.5 py-0.5 text-[color:var(--foreground-dim)] hover:text-[color:var(--foreground)]"
            >
              Human history
            </button>
            <button
              onClick={onZoomDeepTime}
              className="rounded border border-[color:var(--hairline)] px-1.5 py-0.5 text-[color:var(--foreground-dim)] hover:text-[color:var(--foreground)]"
            >
              Deep time
            </button>
          </div>
        </div>

        <div
          className="flex items-center gap-2 border-t border-[color:var(--hairline)] pt-2 text-[color:var(--foreground-dim)]"
          title="Log squeezes far distances so near and far stars fit on one screen. Linear shows true proportions."
        >
          <span className="capitalize">{scale} scale</span>
          <button
            onClick={() => onScaleChange(scale === "linear" ? "log" : "linear")}
            className="rounded border border-[color:var(--hairline)] px-2 py-0.5 capitalize text-[color:var(--foreground)]"
          >
            switch
          </button>
        </div>

        <div
          className="flex items-center justify-between gap-2 border-t border-[color:var(--hairline)] pt-2 text-[color:var(--foreground-dim)]"
          title="How the epoch and event boundary rings are drawn. Flat always faces you, so it never reads as a 3D grid. In plane lays each ring flat against the galaxy's disc. Off hides rings entirely. Key: G"
        >
          <span>Era rings</span>
          <div className="flex gap-1">
            {RINGS_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                onClick={() => onRingsModeChange(opt.value)}
                aria-pressed={ringsMode === opt.value}
                className={`rounded border border-[color:var(--hairline)] px-1.5 py-0.5 ${
                  ringsMode === opt.value
                    ? "bg-[color:var(--foreground)] text-[color:var(--background)]"
                    : "text-[color:var(--foreground-dim)] hover:text-[color:var(--foreground)]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {hazeAvailable && (
          <div
            className="flex items-center justify-between gap-2 border-t border-[color:var(--hairline)] pt-2 text-[color:var(--foreground-dim)]"
            title="A faint background layer sampled from a density model of the galaxy, so the disc shape reads as a galaxy even where the star catalog runs out. These points are not real stars. Key: H"
          >
            <span>
              Model haze{" "}
              {/* Permanent caption, not just a `title` tooltip (which never
                  fires on touch) or the collapsible "Details" panel below —
                  this is the one place the "not real stars" disclaimer must
                  always be visible, per the site's own stated standard. */}
              <span className="text-[11px] text-[color:var(--foreground-faint)]">
                (not real stars)
              </span>
            </span>
            <button
              onClick={() => onHazeChange(!hazeOn)}
              aria-pressed={hazeOn}
              className="rounded border border-[color:var(--hairline)] px-2 py-0.5 text-[color:var(--foreground)]"
            >
              {hazeOn ? "On" : "Off"}
            </button>
          </div>
        )}

        <div
          className="border-t border-[color:var(--hairline)] pt-2 text-[color:var(--foreground-faint)]"
          title="This map only draws the brighter half of the site's full star catalog, to keep the download small. The dimmer half still counts toward every arrival on the Today and Next pages."
        >
          {starCountFull !== null
            ? `${starCount.toLocaleString("en-US")} stars drawn here, of ${starCountFull.toLocaleString("en-US")} in the full catalog`
            : `${starCount.toLocaleString("en-US")} stars drawn here`}
        </div>
      </div>

      <div
        ref={legendRef}
        data-sky-obstacle
        className="pointer-events-auto absolute top-4 right-4 flex flex-col items-end gap-2"
      >
        <button
          onClick={onHelp}
          className="rounded border border-[color:var(--hairline)] bg-[color:var(--background)]/80 px-2.5 py-1 text-[color:var(--foreground-dim)] backdrop-blur-sm hover:text-[color:var(--foreground)]"
          title="Show keyboard shortcuts"
        >
          ?
        </button>
        {legendCollapsed ? (
          <button
            onClick={() => {
              onLegendCollapsedChange(false);
              onLegendResize?.();
            }}
            title="Show the epoch legend (L)"
            className="rounded border border-[color:var(--hairline)] bg-[color:var(--background)]/80 px-2.5 py-1 text-[12px] text-[color:var(--foreground-dim)] backdrop-blur-sm hover:text-[color:var(--foreground)]"
          >
            Eras ▸
          </button>
        ) : (
          <div className="w-[300px] max-w-[88vw] rounded border border-[color:var(--hairline)] bg-[color:var(--background)]/80 p-2.5 text-[12px] backdrop-blur-sm">
            <div className="flex items-center justify-between gap-2 pb-1.5">
              <span className="font-medium text-[color:var(--foreground)]">Eras</span>
              <div className="flex items-center gap-2.5">
                <button
                  onClick={() => {
                    onLegendDetailsChange(!legendDetails);
                    onLegendResize?.();
                  }}
                  aria-pressed={legendDetails}
                  title="Show catalogued and estimated star counts per era"
                  className="text-[11px] text-[color:var(--foreground-dim)] underline decoration-[color:var(--hairline-strong)] underline-offset-2 hover:text-[color:var(--foreground)]"
                >
                  {legendDetails ? "Hide details" : "Details"}
                </button>
                <button
                  onClick={() => {
                    onLegendCollapsedChange(true);
                    onLegendResize?.();
                  }}
                  aria-label="Collapse legend"
                  title="Collapse the epoch legend (L)"
                  className="text-[color:var(--foreground-dim)] hover:text-[color:var(--foreground)]"
                >
                  ▾
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              {epochs.map((e) => (
                <div
                  key={e.key}
                  title={`${e.label}, ${formatRange(e.minLy, e.maxLy)}. In this band: ${e.catalogued.toLocaleString("en-US")} catalogued; a density model estimates ${formatCount(e.estimate.estimate)} actually there (range ${formatCountBare(e.estimate.low)}–${formatCountBare(e.estimate.high)}). Cumulative within ${formatLy(e.maxLy)}: ${formatCount(e.cumulativeEstimate.estimate)}.`}
                >
                  <div className="flex items-center gap-1.5 text-[color:var(--foreground-dim)]">
                    <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: e.color }} />
                    <span className="min-w-0 flex-1 truncate capitalize">{e.label}</span>
                    <span className="shrink-0 text-[11px] tabular-nums text-[color:var(--foreground-faint)]">
                      {formatRange(e.minLy, e.maxLy)}
                    </span>
                  </div>
                  {legendDetails && (
                    <div className="pl-3.5 text-[11px] leading-snug text-[color:var(--foreground-faint)]">
                      in this band: {formatCount(e.estimate.estimate)} · within {formatLy(e.maxLy)}:{" "}
                      {formatCount(e.cumulativeEstimate.estimate)} · {e.catalogued.toLocaleString("en-US")}{" "}
                      catalogued
                    </div>
                  )}
                </div>
              ))}
            </div>

            {legendDetails && (
              <div className="mt-1.5 flex flex-col gap-1 border-t border-[color:var(--hairline)] pt-1.5 text-[11px] text-[color:var(--foreground-faint)]">
                {hazeAvailable && (
                  <div>Faint haze: a random sample from a density model of the galaxy. Not real stars.</div>
                )}
                <div>
                  Real counts come from a density model of the Milky Way; see{" "}
                  <a
                    href="/about#counts"
                    className="pointer-events-auto underline hover:text-[color:var(--foreground-dim)]"
                  >
                    Method
                  </a>
                  .
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
