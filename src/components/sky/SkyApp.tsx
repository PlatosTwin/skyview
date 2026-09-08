"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { loadStarsBrowser, displayName, shellIndices, type StarCatalog } from "@/lib/stars";
import { jdNowUTC, toJD, lightYearsSince } from "@/lib/time";
import { epochRanges, type ResolvedEpochRange } from "@/lib/horizon";
import { estimateStarsWithin, estimateStarsInShell } from "@/lib/census";
import { EVENTS } from "@/data/events";
import SkyCanvas from "./SkyCanvas";
import { SkyRenderer, type EventSphereSpec, type HoverInfo } from "./SkyRenderer";
import { loadModelHaze, type ModelHaze } from "./modelHaze";
import HUD, { type EpochLegendRow } from "./HUD";
import DetailPanel, { type EventWithRadius, type SelectedEventDetail } from "./DetailPanel";
import HelpOverlay from "./HelpOverlay";
import Tooltip from "./Tooltip";
import type { Region, RingsMode, ScaleMode, SkyMode } from "./types";

const MAX_SELECTED = 6;
const RINGS_STORAGE_KEY = "sky:rings";
const HAZE_STORAGE_KEY = "sky:haze";
const LEGEND_COLLAPSED_STORAGE_KEY = "sky:legendCollapsed";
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

export default function SkyApp() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [stars, setStars] = useState<StarCatalog | null>(null);
  const [regions, setRegions] = useState<Region[] | null>(null);
  const [modelHaze, setModelHaze] = useState<ModelHaze | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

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
  const [focusStarIndex, setFocusStarIndex] = useState<number | null>(() => {
    const raw = searchParams.get("star");
    const n = raw ? parseInt(raw, 10) : NaN;
    return Number.isFinite(n) ? n : null;
  });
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
    loadStarsBrowser()
      .then((s) => {
        if (!cancelled) setStars(s);
      })
      .catch((e) => !cancelled && setLoadError(String(e)));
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
    if (focusStarIndex !== null) params.set("star", String(focusStarIndex));
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, scale, ringsMode, hazeOn, selectedIds, focusStarIndex, pathname]);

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


  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;
      if (e.key === "?") {
        setHelpOpen((v) => !v);
      } else if (e.key === "r" || e.key === "R") {
        rendererRef.current?.resetCamera();
      } else if (e.key === "g" || e.key === "G") {
        setRingsMode((v) => (v === "flat" ? "plane" : v === "plane" ? "off" : "flat"));
      } else if (e.key === "h" || e.key === "H") {
        setHazeOn((v) => !v);
      } else if (e.key === "l" || e.key === "L") {
        setLegendCollapsed((v) => !v);
      } else if (e.key === "Escape") {
        setSelectedIds([]);
        setFocusStarIndex(null);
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

  return (
    <div className="relative flex-1 min-h-0 overflow-hidden">
      {stars && regions ? (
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
            onHelp={() => setHelpOpen((v) => !v)}
            legendCollapsed={legendCollapsed}
            onLegendCollapsedChange={setLegendCollapsed}
            legendDetails={legendDetails}
            onLegendDetailsChange={setLegendDetails}
            onLegendResize={onLegendResize}
          />
          {mode === "detail" && (
            <div className="absolute inset-y-0 left-0">
              <DetailPanel
                events={eventsWithRadius}
                selectedIds={selectedIds}
                onToggle={toggleEvent}
                selectedDetails={selectedDetails}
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
          {helpOpen && <HelpOverlay onClose={() => setHelpOpen(false)} />}
        </>
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-[color:var(--foreground-faint)]">
          {loadError ? `Failed to load catalog: ${loadError}` : "Loading catalog…"}
        </div>
      )}
    </div>
  );
}
