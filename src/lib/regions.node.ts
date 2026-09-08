import fs from "node:fs";
import path from "node:path";
import type { Region } from "@/components/sky/types";

/**
 * `Region` plus the star-count estimate `scripts/build-census.mjs` adds to
 * every galaxy/globular entry in `regions.json` (see `docs/census-model.md`).
 * Kept here rather than in `@/components/sky/types` since that file belongs
 * to the sky visualizer workstream.
 */
export interface RegionWithCensus extends Region {
  starsEstimate?: number;
  starsEstimateSource?: string;
}

let cache: RegionWithCensus[] | null = null;

/** Load `public/data/regions.json` from disk (server/Node only). Cached at module scope. */
export function loadRegionsNode(): RegionWithCensus[] {
  if (cache) return cache;
  const filePath = path.join(process.cwd(), "public", "data", "regions.json");
  cache = JSON.parse(fs.readFileSync(filePath, "utf-8")) as RegionWithCensus[];
  return cache;
}
