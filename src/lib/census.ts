/**
 * Stellar census model: "how many stars are REALLY there" (estimated),
 * next to however many the catalog (stars.bin) actually has. The site's
 * star catalog is essentially complete only within ~326 ly (100 pc); every
 * ring, sphere and event beyond that is otherwise silently under-counting.
 *
 * The model itself — a Milky Way disk+bulge+halo density law, integrated
 * over spheres centred on the Sun — is built offline by
 * `scripts/build-census.mjs` into `public/data/census.json` (~240
 * log-spaced radii from 1 ly to 1,000,000 ly). This module only
 * interpolates that table (log-log, since both stellar density and radius
 * span many orders of magnitude) and adds the named satellites from
 * `public/data/regions.json` (each carries a `starsEstimate` field, added
 * by the same build script). Every constant and every satellite mass is
 * cited in `docs/census-model.md` — nothing here is invented; this file is
 * pure interpolation/arithmetic on data computed and documented elsewhere.
 *
 * Both public/data/census.json and public/data/regions.json are small
 * (~240 rows, ~60 rows) and are bundled at build time via a static JSON
 * import, so this module works identically on the server and in the
 * browser with no fetch/fs branching.
 */

import censusData from "../../public/data/census.json" with { type: "json" };
import regionsData from "../../public/data/regions.json" with { type: "json" };

export interface CensusEstimate {
  /** Best estimate: number of stars believed to actually be within the volume. */
  estimate: number;
  /** Low end of the stated uncertainty band. */
  low: number;
  /** High end of the stated uncertainty band. */
  high: number;
}

interface CensusTableRow {
  rLy: number;
  n: number;
}

interface CensusFile {
  version: number;
  table: CensusTableRow[];
  totals: {
    diskStars: number;
    bulgeStars: number;
    haloStars: number;
    milkyWayTotalNoSatellites: number;
  };
}

interface RegionWithEstimate {
  id: string;
  type: "galaxy" | "globular" | "structure";
  distLy: number;
  radiusLy: number;
  starsEstimate?: number;
  starsEstimateSource?: string;
}

const census = censusData as CensusFile;
const regions = regionsData as RegionWithEstimate[];

/** Named objects (galaxies + globular clusters) that carry an independent
 * star-count estimate, i.e. everything the continuous Milky Way model above
 * does NOT already include. Structures (Galactic Centre, MW far disc edge)
 * are excluded on purpose — they're markers inside the continuous model,
 * and giving them their own estimate would double-count. */
const SATELLITES = regions.filter(
  (r): r is RegionWithEstimate & { starsEstimate: number } =>
    typeof r.starsEstimate === "number" && r.type !== "structure",
);

const TABLE = census.table;
const R_MIN = TABLE[0].rLy;
const R_MAX = TABLE[TABLE.length - 1].rLy;

/** Milky Way continuum estimate (disk+bulge+halo, no satellites) at
 * heliocentric radius rLy, via log-log interpolation of the precomputed
 * table. Monotonic non-decreasing, since the underlying density is
 * everywhere non-negative and the table itself is monotonic by construction. */
function milkyWayContinuum(rLy: number): number {
  if (rLy <= 0) return 0;
  if (rLy <= R_MIN) {
    // Local density is ~uniform far inside the first tabulated radius, so
    // scale by volume (N ~ r^3) rather than extrapolating the log-log slope,
    // which would be numerically unstable this close to zero.
    return TABLE[0].n * (rLy / R_MIN) ** 3;
  }
  if (rLy >= R_MAX) return TABLE[TABLE.length - 1].n;

  // Binary search for the bracketing pair of table rows.
  let lo = 0;
  let hi = TABLE.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (TABLE[mid].rLy <= rLy) lo = mid;
    else hi = mid;
  }
  const r1 = TABLE[lo].rLy;
  const r2 = TABLE[hi].rLy;
  const n1 = TABLE[lo].n;
  const n2 = TABLE[hi].n;
  if (n1 <= 0 || n2 <= 0) {
    // Fall back to linear interpolation on the rare row where the model
    // count is ~0 (ln(0) is undefined) — only ever relevant at sub-ly radii.
    const t = (rLy - r1) / (r2 - r1);
    return n1 + t * (n2 - n1);
  }
  const t = (Math.log(rLy) - Math.log(r1)) / (Math.log(r2) - Math.log(r1));
  return Math.exp(Math.log(n1) + t * (Math.log(n2) - Math.log(n1)));
}

/** Smoothstep, 0 for t<=0, 1 for t>=1, cubic ease between. */
function smoothstep(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * (3 - 2 * t);
}

/** Sum of satellite star counts whose light-year distance is within (or
 * ramping into) radius rLy. Each satellite is spread over its own
 * +/- radiusLy as a smooth ramp — physically, its stars occupy real volume
 * around its catalogued centre distance, not a mathematical point, so
 * "how much of it is within r" ramps rather than switches on abruptly. */
function satellitesWithin(rLy: number): number {
  let total = 0;
  for (const sat of SATELLITES) {
    const halfWidth = Math.max(sat.radiusLy, 1);
    const t = (rLy - (sat.distLy - halfWidth)) / (2 * halfWidth);
    total += sat.starsEstimate * smoothstep(t);
  }
  return total;
}

/** Uncertainty factor for a given query radius, per the model's stated
 * bands: local density is well measured (+/-20% inside 1,000 ly), the disk
 * model is a smooth average of a clumpy reality out to 10,000 ly (factor
 * 1.5), and beyond that satellite/halo/bulge normalisations each carry
 * their own citation-level uncertainty (factor 2). */
function uncertaintyFactor(rLy: number): number {
  if (rLy <= 1000) return 1.2;
  if (rLy <= 10000) return 1.5;
  return 2;
}

function withBand(estimate: number, rLy: number): CensusEstimate {
  const factor = uncertaintyFactor(rLy);
  return {
    estimate,
    low: estimate / factor,
    high: estimate * factor,
  };
}

/**
 * Estimated number of stars actually within radius rLy of the Sun —
 * Milky Way continuum model (disk + bulge + halo) plus every named
 * satellite (galaxy or globular cluster) whose distance falls inside (or
 * within a smooth ramp of) that radius. This is the "really there" count,
 * to be shown next to however many the star catalog actually has.
 *
 * Uncertainty bands: +/-20% inside 1,000 ly, factor 1.5 out to 10,000 ly,
 * factor 2 beyond — see docs/census-model.md.
 */
export function estimateStarsWithin(rLy: number): CensusEstimate {
  const r = Math.max(0, rLy);
  const estimate = milkyWayContinuum(r) + satellitesWithin(r);
  return withBand(estimate, r);
}

/**
 * Estimated number of stars in the spherical shell between rMinLy and
 * rMaxLy (both heliocentric), i.e. estimateStarsWithin(rMaxLy) minus
 * estimateStarsWithin(rMinLy). The uncertainty band uses the outer radius,
 * since that's what dominates the shell's own uncertainty.
 */
export function estimateStarsInShell(rMinLy: number, rMaxLy: number): CensusEstimate {
  const rMin = Math.max(0, Math.min(rMinLy, rMaxLy));
  const rMax = Math.max(0, Math.max(rMinLy, rMaxLy));
  const inner = milkyWayContinuum(rMin) + satellitesWithin(rMin);
  const outer = milkyWayContinuum(rMax) + satellitesWithin(rMax);
  const estimate = Math.max(0, outer - inner);
  return withBand(estimate, rMax);
}

/** Round `n` to `sig` significant figures. */
function roundToSigFigs(n: number, sig: number): number {
  if (n === 0 || !Number.isFinite(n)) return 0;
  const magnitude = Math.ceil(Math.log10(Math.abs(n)));
  const factor = 10 ** (sig - magnitude);
  return Math.round(n * factor) / factor;
}

/** Formats a divided magnitude value (e.g. 65 for "65 million") with at
 * most one decimal place, dropping a trailing ".0". */
function formatScaled(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * Formats a star count as plain English at an honest level of precision —
 * rounded to 2 significant figures, since these are model estimates, not
 * catalog counts. "about 2,000", "about 59,000", "about 65 million",
 * "roughly 120 billion". Uses "roughly" instead of "about" from a billion
 * upward, where the underlying uncertainty is largest.
 */
export function formatCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  const r = roundToSigFigs(n, 2);
  const prefix = r >= 1e9 ? "roughly" : "about";
  if (r < 1000) return `${prefix} ${Math.round(r)}`;
  if (r < 1e6) return `${prefix} ${Math.round(r).toLocaleString("en-US")}`;
  if (r < 1e9) return `${prefix} ${formatScaled(r / 1e6)} million`;
  if (r < 1e12) return `${prefix} ${formatScaled(r / 1e9)} billion`;
  return `${prefix} ${formatScaled(r / 1e12)} trillion`;
}

/** The Milky Way's total estimated star count (disk + bulge + halo, no
 * satellites), for the /about page's "does this land at 1-2e11" honesty
 * check. See docs/census-model.md for the actual figure and discussion. */
export function milkyWayTotalStars(): CensusEstimate {
  return withBand(census.totals.milkyWayTotalNoSatellites, R_MAX);
}
