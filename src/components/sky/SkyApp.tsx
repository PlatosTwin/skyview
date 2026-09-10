"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import {
  parseStarsBin,
  displayName,
  shellIndices,
  buildStarIdLookup,
  resolveStarDeepLinkId,
  fetchStarsBinCount,
  type StarCatalog,
  type StarIdLookup,
  type StarsNamesFile,
} from "@/lib/stars";
import { jdNowUTC, toJD, lightYearsSince, yearStarIsSeeing, type SeenYear } from "@/lib/time";
import { epochRanges, type ResolvedEpochRange, type ArrivalStar } from "@/lib/horizon";
import { estimateStarsWithin, estimateStarsInShell } from "@/lib/census";
import { EVENTS } from "@/data/events";
import SkyCanvas from "./SkyCanvas";
import { SkyRenderer, type EventSphereSpec, type HoverInfo } from "./SkyRenderer";
import { loadModelHaze, type ModelHaze } from "./modelHaze";
import { fetchWithProgress, combineProgress, type ProgressState } from "./progressFetch";
import HUD, { type EpochLegendRow } from "./HUD";
import DetailPanel, { type EventWithRadius, type SelectedEventDetail } from "./DetailPanel";
import HelpOverlay from "./HelpOverlay";
import Tooltip from "./Tooltip";
import StarCard, { type StarCardEventRelation } from "./StarCard";
import type { Region, RingsMode, ScaleMode, SkyMode } from "./types";

const MAX_SELECTED = 6;
const RINGS_STORAGE_KEY = "sky:rings";
const HAZE_STORAGE_KEY = "sky:haze";
const LEGEND_COLLAPSED_STORAGE_KEY = "sky:legendCollapsed";
/** Task 1b: how close an event's current light-travel radius has to be to a
 * clicked star's own distance before the star card mentions it — "arriving
 * right now" (light-years, ~= years, of slop either way) and "recently
 * arrived" (an event whose light passed this star within roughly the last
 * half-century). Anything farther off than that isn't a meaningful
 * coincidence worth calling out. */
const EVENT_ARRIVING_TOLERANCE_LY = 3;
const EVENT_RECENT_WINDOW_LY = 50;
// Owner feedback: the epoch legend "needs to be smaller... and collapsible" —
// default it collapsed on narrow (pre-md, <768px) viewports where a fixed
// ~300px panel would otherwise eat most of the screen, expanded on desktop.
const LEGEND_COLLAPSE_BREAKPOINT_PX = 768;

function readStoredRingsMode(): RingsMode | null {
  if (typeof window === "undefined") return null;
  const v = window.localStorage.getItem(RINGS_STORAGE_KEY);
  return v === "flat" || v === "plane" || v === "off" ? v : null;
}

function readStoredHaze(): boolean | null {
  if (typeof window === "undefined") return null;
  const v = window.localStorage.getItem(HAZE_STORAGE_KEY);
  return v === "on" ? true : v === "off" ? false : null;
}

function readStoredLegendCollapsed(): boolean | null {
  if (typeof window === "undefined") return null;
  const v = window.localStorage.getItem(LEGEND_COLLAPSED_STORAGE_KEY);
  return v === "1" ? true : v === "0" ? false : null;
}

function defaultLegendCollapsed(): boolean {
  if (typeof window === "undefined") return true;
  return window.innerWidth < LEGEND_COLLAPSE_BREAKPOINT_PX;
}

function epochForDist(dist: number, epochs: ResolvedEpochRange[]): string | null {
  for (const e of epochs) {
    if (dist >= e.minLy && dist <= e.maxLy) return e.label;
  }
  return null;
}

/** Builds the same shape horizon.ts's `arrivalsForDay` constructs per star,
 * for one arbitrary index (that file doesn't export a standalone per-index
 * helper) — used for the star-selection card (Task 1). */
function starInfoFromIndex(stars: StarCatalog, i: number): ArrivalStar {
  const nameIdx = stars.nameIdx[i];
  const named = nameIdx >= 0 ? stars.names.named[nameIdx] : undefined;
  return {
    index: i,
    name: displayName(stars, i),
    distLy: stars.dist[i],
    distErrLy: Number.isNaN(stars.distErr[i]) ? null : stars.distErr[i],
    constellation: named?.con,
    spectralType: named?.spect,
  };
}

/** Task 1b: the nearest event (by light-travel radius) to a clicked star's
 * own distance, if any lands within the "arriving now" / "recently arrived"
 * window — reuses `eventsWithRadius`, the same radius the event browser and
 * highlight shells already compute, rather than a second calculation. */
function eventRelationForStar(
  distLy: number,
  events: EventWithRadius[],
): StarCardEventRelation | null {
  let best: StarCardEventRelation | null = null;
  for (const event of events) {
    const deltaLy = event.radiusLy - distLy;
    if (deltaLy < -EVENT_ARRIVING_TOLERANCE_LY || deltaLy > EVENT_RECENT_WINDOW_LY) continue;
    if (!best || Math.abs(deltaLy) < Math.abs(best.deltaLy)) best = { event, deltaLy };
  }
  return best;
}

export default function SkyApp() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [stars, setStars] = useState<StarCatalog | null>(null);
  const [regions, setRegions] = useState<Region[] | null>(null);
  const [modelHaze, setModelHaze] = useState<ModelHaze | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Task 4: real progress for the catalog download (stars.bin + names.json),
  // reported as bytes stream in via fetchWithProgress. Null until the first
  // byte of either arrives.
  const [loadProgress, setLoadProgress] = useState<ProgressState | null>(null);
  // Task 5e: set if the SkyRenderer constructor throws (no WebGL, or WebGL
  // context creation failed) — replaces the visualizer with a plain-English
  // fallback instead of a half-built renderer.
  const [rendererError, setRendererError] = useState<string | null>(null);
  // Task 1: the star a click/tap most recently landed on, persisted until
  // dismissed (unlike `hover`, which clears the moment the pointer moves).
  // Deliberately not URL-synced — unlike `focusStarId` (a deep link from
  // another page), this is a lightweight "what am I looking at" answer, not
  // a shareable destination, and tying it to the same mechanism would also
  // re-trigger `focusOnRadius`'s camera reframing on every casual click.
  const [selectedStar, setSelectedStar] = useState<HoverInfo | null>(null);
  // Full server catalog's star count (stars-full.bin, read via a 12-byte
  // Range request — see fetchStarsBinCount), next to `stars.n` (the client
  // subset actually drawn). Null until that tiny fetch resolves; the HUD
  // falls back to a one-catalog label until then, or forever if it fails.
  const [fullCatalogCount, setFullCatalogCount] = useState<number | null>(null);

  const [mode, setMode] = useState<SkyMode>(() =>
    searchParams.get("mode") === "detail" || searchParams.get("star") ? "detail" : "full",
  );
  const [scale, setScale] = useState<ScaleMode>(() =>
    searchParams.get("scale") === "linear" ? "linear" : "log",
  );
  const [ringsMode, setRingsMode] = useState<RingsMode>(() => {
    const raw = searchParams.get("rings");
    if (raw === "flat" || raw === "plane" || raw === "off") return raw;
    return readStoredRingsMode() ?? "flat";
  });
  // Spec default: haze on in Full mode, off in Detail — but only as the
  // *initial* default. An explicit URL param or a stored preference from an
  // earlier toggle always wins, and once set it doesn't auto-flip when the
  // mode changes later.
  const [hazeOn, setHazeOn] = useState<boolean>(() => {
    const raw = searchParams.get("haze");
    if (raw === "on") return true;
    if (raw === "off") return false;
    const stored = readStoredHaze();
    if (stored !== null) return stored;
    return (searchParams.get("mode") === "detail" || searchParams.get("star") ? "detail" : "full") === "full";
  });
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    const raw = searchParams.get("e");
    return raw ? raw.split(",").filter(Boolean).slice(0, MAX_SELECTED) : [];
  });
  // The raw `?star=` value (a catalog id like "hip:1589", not an array
  // index — see stars.ts's `starDeepLinkId` doc comment for why passing a
  // raw index across the server/client catalog boundary was the Critical
  // bug this fixes). Kept as the id string, not a resolved index, so it
  // round-trips through the URL untouched and survives a reload even for a
  // star that turns out not to be in this client catalog at all.
  const [focusStarId, setFocusStarId] = useState<string | null>(() => searchParams.get("star"));
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [legendCollapsed, setLegendCollapsed] = useState<boolean>(
    () => readStoredLegendCollapsed() ?? defaultLegendCollapsed(),
  );
  // Whether the expanded legend shows counts (catalogued / in-band / cumulative)
  // alongside each epoch's dot+label+range row. Deliberately not persisted —
  // "default state shows just dot + label + range" per spec, every session.
  const [legendDetails, setLegendDetails] = useState(false);

  const rendererRef = useRef<SkyRenderer | null>(null);
  const jdNow = useMemo(() => jdNowUTC(), []);

  useEffect(() => {
    let cancelled = false;

    // Task 4: stream stars.bin + stars-names.json (the two files gating
    // first paint — see the `stars && regions` render check below) with
    // real byte progress, instead of the flat "Loading catalog…" that used
    // to give no indication a multi-megabyte download was even moving.
    // model-stars.bin (the haze) is fetched separately below and is NOT
    // part of this gate — it was already non-blocking (the visualization
    // renders as soon as `stars` and `regions` resolve, and the haze layer
    // attaches whenever it happens to finish, via SkyCanvas's own effect),
    // it just had no progress of its own either.
    const progressParts = new Map<string, ProgressState>();
    const reportProgress = () => {
      if (!cancelled) setLoadProgress(combineProgress(progressParts));
    };
    Promise.all([
      fetchWithProgress("/data/stars.bin", (s) => {
        progressParts.set("stars", s);
        reportProgress();
      }),
      fetchWithProgress("/data/stars-names.json", (s) => {
        progressParts.set("names", s);
        reportProgress();
      }),
    ])
      .then(([starsBuf, namesBuf]) => {
        const names = JSON.parse(new TextDecoder().decode(namesBuf)) as StarsNamesFile;
        const s = parseStarsBin(starsBuf, names);
        if (!cancelled) setStars(s);
      })
      .catch((e) => !cancelled && setLoadError(String(e)));

    // Best-effort: a 12-byte Range request for the full server catalog's
    // header, purely for the HUD's honest "drawn here, of N in the full
    // catalog" line. Never blocks or fails the main catalog load — if it
    // doesn't resolve (Range unsupported, offline), the HUD just falls back
    // to describing the one catalog it has.
    fetchStarsBinCount()
      .then((n) => !cancelled && setFullCatalogCount(n))
      .catch(() => {});
    // Small (tens of KB) — not worth its own progress tracking.
    fetch("/data/regions.json")
      .then((r) => r.json())
      .then((r: Region[]) => {
        if (!cancelled) setRegions(r);
      })
      .catch((e) => !cancelled && setLoadError(String(e)));
    // The model-haze layer is a supplementary background effect, not core
    // catalog data — a fetch failure (e.g. before that data file has been
    // published) degrades gracefully to no haze rather than the "failed to
    // load catalog" error state.
    loadModelHaze()
      .then((h) => {
        if (!cancelled) setModelHaze(h);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    window.localStorage.setItem(RINGS_STORAGE_KEY, ringsMode);
  }, [ringsMode]);

  useEffect(() => {
    window.localStorage.setItem(HAZE_STORAGE_KEY, hazeOn ? "on" : "off");
  }, [hazeOn]);

  useEffect(() => {
    window.localStorage.setItem(LEGEND_COLLAPSED_STORAGE_KEY, legendCollapsed ? "1" : "0");
  }, [legendCollapsed]);

  // The epoch legend is a `[data-sky-obstacle]` rect the label-collision pass
  // avoids (SkyRenderer.refreshObstacleRects) — collapsing/expanding it, or
  // opening its "details" state, changes its footprint, and labels should
  // never drift under it even for the one frame before the render loop's own
  // periodic obstacle refresh would catch up on its own.
  const onLegendResize = useCallback(() => {
    rendererRef.current?.requestLabelRelayout();
  }, []);

  // Mirror view state to the URL so it can be shared / deep-linked.
  useEffect(() => {
    const params = new URLSearchParams();
    if (mode !== "full") params.set("mode", mode);
    if (scale !== "log") params.set("scale", scale);
    if (ringsMode !== "flat") params.set("rings", ringsMode);
    if (hazeOn !== (mode === "full")) params.set("haze", hazeOn ? "on" : "off");
    if (selectedIds.length) params.set("e", selectedIds.join(","));
    if (focusStarId !== null) params.set("star", focusStarId);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, scale, ringsMode, hazeOn, selectedIds, focusStarId, pathname]);

  // Built once per loaded catalog (not per render, not per navigation) so
  // resolving a deep-linked star id is a Map lookup, never a linear scan.
  const starIdLookup = useMemo<StarIdLookup | null>(
    () => (stars ? buildStarIdLookup(stars) : null),
    [stars],
  );

  // The index `focusStarId` resolves to in *this* (client) catalog, or null
  // when it doesn't parse or names a star genuinely absent from stars.bin —
  // one of the ~248k faint stars this site's smaller client catalog omits.
  // `focusStarNotFound` distinguishes that "not drawable here" case from
  // "nothing was deep-linked" / "still loading", for the note rendered below.
  const focusStarIndex = useMemo(() => {
    if (!focusStarId || !starIdLookup) return null;
    return resolveStarDeepLinkId(starIdLookup, focusStarId);
  }, [focusStarId, starIdLookup]);
  const focusStarNotFound = focusStarId !== null && stars !== null && focusStarIndex === null;

  const epochs = useMemo(() => epochRanges(jdNow), [jdNow]);
  const epochSpecs = useMemo(
    () => epochs.map((e) => ({ key: e.key, label: e.label, maxLy: e.maxLy, color: e.color })),
    [epochs],
  );

  // Owner feedback: "any disc or other measure needs to say how MANY are in
  // there (actually, not sampled)" — each epoch legend row pairs the exact
  // catalogued count (binary search on the loaded client subset, stars.bin)
  // with the density-model estimate of how many stars are really there.
  //
  // Second round of feedback: showing only the per-band ("in this shell")
  // estimate with no running total made a farther, sparser band (Deep time,
  // 300,000-1,000,000 ly) look like it had *fewer* stars than a nearer one
  // (Modern humans emerge, 50,000-300,000 ly) with no way to tell that was
  // expected (farther shells being emptier) rather than a bug. Each row now
  // also carries `cumulativeEstimate` — estimateStarsWithin(maxLy), i.e. the
  // running total from Earth out to this band's own outer edge — which is
  // monotonic increasing outward by construction (see census.test.ts).
  const epochLegend = useMemo<EpochLegendRow[]>(() => {
    if (!stars) return [];
    return epochs.map((e) => {
      const { start, end } = shellIndices(stars.dist, e.minLy, e.maxLy);
      return {
        key: e.key,
        label: e.label,
        color: e.color,
        minLy: e.minLy,
        maxLy: e.maxLy,
        catalogued: end - start,
        estimate: estimateStarsInShell(e.minLy, e.maxLy),
        cumulativeEstimate: estimateStarsWithin(e.maxLy),
      };
    });
  }, [epochs, stars]);

  const eventsWithRadius = useMemo<EventWithRadius[]>(
    () =>
      EVENTS.map((e) => ({
        ...e,
        radiusLy: lightYearsSince(toJD(e), jdNow),
      })).filter((e) => e.radiusLy > 0),
    [jdNow],
  );

  const selectedDetails = useMemo<SelectedEventDetail[]>(() => {
    if (!stars) return [];
    return selectedIds
      .map((id, idx) => {
        const ev = eventsWithRadius.find((e) => e.id === id);
        if (!ev) return null;
        const { end } = shellIndices(stars.dist, -Infinity, ev.radiusLy);
        return {
          id,
          title: ev.title,
          radiusLy: ev.radiusLy,
          count: end,
          colorIndex: idx,
          estimate: estimateStarsWithin(ev.radiusLy),
        };
      })
      .filter((d): d is SelectedEventDetail => d !== null);
  }, [selectedIds, eventsWithRadius, stars]);

  const eventSpheres = useMemo<EventSphereSpec[]>(
    () => selectedDetails.map((d) => ({ id: d.id, title: d.title, radiusLy: d.radiusLy, colorIndex: d.colorIndex })),
    [selectedDetails],
  );

  const highlightMap = useMemo(() => {
    if (mode !== "detail" || selectedDetails.length === 0 || !stars) return null;
    const sorted = [...selectedDetails].sort((a, b) => a.radiusLy - b.radiusLy);
    const map = new Map<number, number>();
    let processed = 0;
    for (const d of sorted) {
      const { end } = shellIndices(stars.dist, -Infinity, d.radiusLy);
      for (let i = processed; i < end; i++) map.set(i, d.colorIndex);
      processed = Math.max(processed, end);
    }
    return map;
  }, [mode, selectedDetails, stars]);

  const toggleEvent = useCallback((id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_SELECTED) return prev;
      return [...prev, id];
    });
  }, []);

  const onHover = useCallback((info: HoverInfo | null) => setHover(info), []);
  // Task 1a/2: the click/tap analogue of onHover — the nearest star to a
  // tap or click, or null when the tap missed every star (which the
  // renderer also reports on a tap that hits empty sky, so tapping
  // elsewhere dismisses whatever card is open).
  const onSelect = useCallback((info: HoverInfo | null) => setSelectedStar(info), []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;
      if (e.key === "?") {
        setHelpOpen((v) => !v);
      } else if (e.key === "r" || e.key === "R") {
        rendererRef.current?.resetCamera();
      } else if (e.key === "0") {
        rendererRef.current?.zoomToDeepTime();
      } else if (e.key === "g" || e.key === "G") {
        setRingsMode((v) => (v === "flat" ? "plane" : v === "plane" ? "off" : "flat"));
      } else if (e.key === "h" || e.key === "H") {
        setHazeOn((v) => !v);
      } else if (e.key === "l" || e.key === "L") {
        setLegendCollapsed((v) => !v);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        rendererRef.current?.orbitLeft();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        rendererRef.current?.orbitRight();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        rendererRef.current?.orbitUp();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        rendererRef.current?.orbitDown();
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        rendererRef.current?.zoomInStep();
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        rendererRef.current?.zoomOutStep();
      } else if (e.key === "Escape") {
        setSelectedIds([]);
        setFocusStarId(null);
        setSelectedStar(null);
        setHelpOpen(false);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const hoverName = hover && stars ? displayName(stars, hover.index) : "";
  const hoverCon =
    hover && stars
      ? stars.names.named[stars.nameIdx[hover.index]]?.con
      : undefined;
  const hoverEpoch = hover ? epochForDist(hover.distLy, epochs) : null;

  // Task 1: the persistent star-selection card's derived data. `selectedStar`
  // only carries an index/distance/screen position (SkyRenderer.HoverInfo);
  // everything the card actually shows is derived here, the same way hover's
  // tooltip fields are derived above.
  const selectedStarInfo = useMemo<ArrivalStar | null>(() => {
    if (!selectedStar || !stars) return null;
    return starInfoFromIndex(stars, selectedStar.index);
  }, [selectedStar, stars]);

  // Task 1c: honestly widens to a year range when this star's own catalogued
  // distance error is large enough to actually shift the answer.
  const selectedStarYear = useMemo<SeenYear | null>(() => {
    if (!selectedStarInfo) return null;
    return yearStarIsSeeing(selectedStarInfo.distLy, selectedStarInfo.distErrLy, jdNow);
  }, [selectedStarInfo, jdNow]);

  // Task 1b: mention an event only when its light is arriving at, or
  // recently arrived at, this exact star.
  const selectedStarEventRelation = useMemo<StarCardEventRelation | null>(() => {
    if (!selectedStarInfo) return null;
    return eventRelationForStar(selectedStarInfo.distLy, eventsWithRadius);
  }, [selectedStarInfo, eventsWithRadius]);

  // Plain-English note for a deep-linked star that is real in the full
  // server catalog but genuinely absent from this smaller client one (see
  // `focusStarNotFound` above) — shown instead of either failing silently
  // or, worse, highlighting an unrelated star at the same array position.
  // Task 6b: rendered inside DetailPanel (which this agent now owns), not as
  // its own top-centre banner — it belongs with the rest of the event/star
  // context, not floating separately.
  const focusStarNote = useMemo(() => {
    if (!focusStarNotFound || !stars) return null;
    const drawn = stars.n.toLocaleString("en-US");
    const suffix =
      fullCatalogCount !== null
        ? `, out of ${fullCatalogCount.toLocaleString("en-US")} in the site's full catalog`
        : " of the site's full catalog";
    return `That star is too faint to draw here. This map only draws ${drawn} stars${suffix}. The event you picked is still selected below.`;
  }, [focusStarNotFound, stars, fullCatalogCount]);

  // The note above and the star-selection card are both `[data-sky-obstacle]`
  // rects like the HUD panels, so they should push star labels out of the
  // way the same way — nudge the renderer rather than wait for its own
  // periodic obstacle refresh.
  useEffect(() => {
    rendererRef.current?.requestLabelRelayout();
  }, [focusStarNote, selectedStarInfo]);

  // Task 5b: a persistent, visually-hidden description of what the view
  // currently shows, for screen-reader users (the canvas itself has no text
  // alternative at all otherwise). Updates as the same state that drives the
  // visible UI changes.
  const canvasDescription = useMemo(() => {
    if (!stars) return "The star map is loading.";
    const parts: string[] = [
      mode === "full"
        ? `3D map showing ${stars.n.toLocaleString("en-US")} stars and other objects at once.`
        : `3D map in detail mode, with ${stars.n.toLocaleString("en-US")} stars available to pick events and see which ones are seeing them.`,
    ];
    if (selectedDetails.length > 0) {
      parts.push(
        `${selectedDetails.length} event${selectedDetails.length === 1 ? "" : "s"} selected: ${selectedDetails
          .map((d) => d.title)
          .join(", ")}.`,
      );
    }
    if (focusStarIndex !== null) {
      parts.push(`Focused on ${displayName(stars, focusStarIndex)}.`);
    } else if (focusStarNotFound) {
      parts.push("The linked star is not drawn in this view.");
    }
    if (selectedStarInfo && selectedStarYear) {
      parts.push(
        `Selected star: ${selectedStarInfo.name}, about ${selectedStarInfo.distLy.toFixed(1)} light-years away, seeing Earth around ${selectedStarYear.year}.`,
      );
    }
    return parts.join(" ");
  }, [stars, mode, selectedDetails, focusStarIndex, focusStarNotFound, selectedStarInfo, selectedStarYear]);

  // Task 4: plain-English progress label from the streamed byte counts —
  // a percent when the server told us the total size, otherwise the raw
  // megabytes downloaded so far (still far better than no indication at all).
  const loadingLabel = useMemo(() => {
    if (loadError) return `Failed to load catalog: ${loadError}`;
    if (!loadProgress || loadProgress.loaded === 0) return "Loading catalog…";
    if (loadProgress.total) {
      const pct = Math.min(100, Math.round((loadProgress.loaded / loadProgress.total) * 100));
      return `Loading catalog… ${pct}%`;
    }
    return `Loading catalog… ${(loadProgress.loaded / 1_000_000).toFixed(1)} MB so far`;
  }, [loadError, loadProgress]);
  const loadingPct =
    loadProgress?.total && loadProgress.total > 0
      ? Math.min(100, (loadProgress.loaded / loadProgress.total) * 100)
      : null;

  return (
    <div className="relative flex-1 min-h-0 overflow-hidden">
      {/* Task 5b: text alternative for the canvas — the map itself has no
          other way for a screen reader to know what it's currently showing. */}
      <div aria-live="polite" className="sr-only">
        {canvasDescription}
      </div>
      {rendererError ? (
        // Task 5e: no WebGL, or WebGL context creation failed — plain-English
        // fallback instead of a half-built renderer.
        <div className="flex h-full items-center justify-center px-6 text-center text-sm text-[color:var(--foreground-dim)]">
          <div className="max-w-sm">
            <p>{rendererError}</p>
            <p className="mt-2">
              You can still read about how this site works on the{" "}
              <a href="/about" className="underline hover:text-[color:var(--foreground)]">
                About
              </a>{" "}
              page.
            </p>
          </div>
        </div>
      ) : stars && regions ? (
        <>
          <SkyCanvas
            stars={stars}
            epochs={epochSpecs}
            regions={regions}
            mode={mode}
            scale={scale}
            ringsMode={ringsMode}
            hazeOn={hazeOn}
            modelHaze={modelHaze}
            eventSpheres={eventSpheres}
            highlightMap={highlightMap}
            focusStar={focusStarIndex}
            onHover={onHover}
            onSelect={onSelect}
            onRendererError={setRendererError}
            rendererRef={rendererRef}
          />
          <HUD
            mode={mode}
            onModeChange={setMode}
            scale={scale}
            onScaleChange={setScale}
            ringsMode={ringsMode}
            onRingsModeChange={setRingsMode}
            hazeOn={hazeOn}
            onHazeChange={setHazeOn}
            hazeAvailable={modelHaze !== null}
            epochs={epochLegend}
            starCount={stars.n}
            starCountFull={fullCatalogCount}
            onHelp={() => setHelpOpen((v) => !v)}
            legendCollapsed={legendCollapsed}
            onLegendCollapsedChange={setLegendCollapsed}
            legendDetails={legendDetails}
            onLegendDetailsChange={setLegendDetails}
            onLegendResize={onLegendResize}
            onResetView={() => rendererRef.current?.resetCamera()}
            onZoomDeepTime={() => rendererRef.current?.zoomToDeepTime()}
          />
          {mode === "detail" && (
            <div className="absolute inset-y-0 left-0">
              <DetailPanel
                events={eventsWithRadius}
                selectedIds={selectedIds}
                onToggle={toggleEvent}
                selectedDetails={selectedDetails}
                focusStarNote={focusStarNote}
              />
            </div>
          )}
          {hover && (
            <Tooltip
              x={hover.screenX}
              y={hover.screenY}
              name={hoverName}
              distLy={hover.distLy}
              epochLabel={hoverEpoch}
              constellation={hoverCon}
            />
          )}
          {selectedStarInfo && selectedStarYear && (
            <StarCard
              star={selectedStarInfo}
              year={selectedStarYear}
              eventRelation={selectedStarEventRelation}
              onClose={() => setSelectedStar(null)}
              onCenter={() => rendererRef.current?.focusOnRadius(selectedStarInfo.distLy)}
            />
          )}
          {helpOpen && <HelpOverlay onClose={() => setHelpOpen(false)} />}
        </>
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-sm text-[color:var(--foreground-faint)]">
          <div>{loadingLabel}</div>
          {!loadError && (
            <div className="h-1 w-48 overflow-hidden rounded-full bg-[color:var(--hairline)]">
              <div
                className="h-full bg-[color:var(--foreground-dim)] transition-[width]"
                style={{ width: `${loadingPct ?? 15}%` }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
