"use client";

import { useEffect, useRef } from "react";
import type { StarCatalog } from "@/lib/stars";
import { SkyRenderer, type EpochSpec, type EventSphereSpec, type HoverInfo } from "./SkyRenderer";
import type { ModelHaze } from "./modelHaze";
import type { Region, RingsMode, ScaleMode, SkyMode } from "./types";

export default function SkyCanvas({
  stars,
  epochs,
  regions,
  mode,
  scale,
  ringsMode,
  hazeOn,
  modelHaze,
  eventSpheres,
  highlightMap,
  focusStar,
  onHover,
  rendererRef,
}: {
  stars: StarCatalog;
  epochs: EpochSpec[];
  regions: Region[];
  mode: SkyMode;
  scale: ScaleMode;
  ringsMode: RingsMode;
  hazeOn: boolean;
  modelHaze: ModelHaze | null;
  eventSpheres: EventSphereSpec[];
  highlightMap: Map<number, number> | null;
  focusStar: number | null;
  onHover: (info: HoverInfo | null) => void;
  rendererRef: React.MutableRefObject<SkyRenderer | null>;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    // Pass the initial scale so the very first framing matches it (see
    // SkyRenderer's constructor comment) — this effect intentionally only
    // runs once (empty deps), so `scale` here is its mount-time value, not
    // a live binding; later changes flow through the setScaleMode effect
    // below instead.
    const renderer = new SkyRenderer(el, scale);
    rendererRef.current = renderer;
    return () => {
      renderer.dispose();
      rendererRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    rendererRef.current?.setHoverCallback(onHover);
  }, [onHover, rendererRef]);

  useEffect(() => {
    rendererRef.current?.setStars(stars);
  }, [stars, rendererRef]);

  useEffect(() => {
    rendererRef.current?.setEpochs(epochs);
  }, [epochs, rendererRef]);

  useEffect(() => {
    rendererRef.current?.setRegions(regions);
  }, [regions, rendererRef]);

  useEffect(() => {
    // Scale must be applied before mode so shell/region geometry radii are current.
    rendererRef.current?.setScaleMode(scale);
  }, [scale, rendererRef]);

  useEffect(() => {
    rendererRef.current?.setMode(mode);
  }, [mode, rendererRef]);

  useEffect(() => {
    rendererRef.current?.setRingsMode(ringsMode);
  }, [ringsMode, rendererRef]);

  useEffect(() => {
    rendererRef.current?.setHaze(hazeOn);
  }, [hazeOn, rendererRef]);

  useEffect(() => {
    if (modelHaze) rendererRef.current?.setModelHaze(modelHaze);
  }, [modelHaze, rendererRef]);

  useEffect(() => {
    rendererRef.current?.setEventSpheres(eventSpheres);
  }, [eventSpheres, rendererRef]);

  useEffect(() => {
    rendererRef.current?.setHighlights(highlightMap);
  }, [highlightMap, rendererRef]);

  useEffect(() => {
    rendererRef.current?.setFocusStar(focusStar);
    // Camera-focusing lives here (rather than in the parent) so that React
    // Strict Mode's dev-only mount->cleanup->mount replay of this
    // component's effects keeps it paired with whichever renderer instance
    // is actually current - a parent-level effect reaching into the ref
    // would only ever act on the first (soon-to-be-disposed) instance.
    if (focusStar !== null && focusStar >= 0 && focusStar < stars.n) {
      rendererRef.current?.focusOnRadius(stars.dist[focusStar]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusStar, rendererRef]);

  return <div ref={containerRef} className="absolute inset-0" />;
}
