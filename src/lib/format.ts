import { formatCount, type CensusEstimate } from "./census";
import { starListLabel } from "./stars";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** Integer with thousands separators. */
export function formatNumber(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

/** "1,234 ly" or "1,234 ± 56 ly" when an uncertainty is known. */
export function formatDistance(distLy: number, errLy: number | null): string {
  const d = formatNumber(distLy);
  if (errLy === null || Number.isNaN(errLy)) return `${d} ly`;
  return `${d} ± ${formatNumber(errLy)} ly`;
}

/** "7 September 2026", from a UTC instant. */
export function formatUTCDate(date: Date): string {
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** Astronomical year (1 BCE = 0) -> "585 BCE" or "1969". */
export function formatYear(year: number): string {
  return year <= 0 ? `${1 - year} BCE` : `${year}`;
}

/** Renders an event's civil date honestly at its stated precision. */
export function formatEventDate(e: {
  year: number;
  month: number;
  day: number;
  precision: "day" | "month" | "year";
}): string {
  const yearLabel = formatYear(e.year);
  if (e.precision === "year") return yearLabel;
  const monthLabel = MONTHS[e.month - 1] ?? "";
  if (e.precision === "month") return `${monthLabel} ${yearLabel}`;
  return `${Math.floor(e.day)} ${monthLabel} ${yearLabel}`;
}

/** Round `n` to 2 significant figures (same precision `formatCount` uses),
 * for a number that sits inside a sentence that already states its own
 * "about"/"roughly" qualifier once — e.g. an estimate's low/high band. */
function roundToTwoSigFigs(n: number): number {
  if (n === 0 || !Number.isFinite(n)) return 0;
  const magnitude = Math.ceil(Math.log10(Math.abs(n)));
  const factor = 10 ** (2 - magnitude);
  return Math.round(n * factor) / factor;
}

/** Same scale words as `formatCount`, but with no "about"/"roughly" prefix
 * and no leading capital — for a range boundary like "1,600 to 2,400" that
 * sits next to a sentence which already carries one qualifier word. */
export function formatRoundedCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  const r = roundToTwoSigFigs(n);
  if (r < 1000) return `${Math.round(r)}`;
  if (r < 1e6) return Math.round(r).toLocaleString("en-US");
  const [divisor, unit] = r < 1e9 ? [1e6, "million"] : r < 1e12 ? [1e9, "billion"] : [1e12, "trillion"];
  const scaled = Math.round((r / divisor) * 10) / 10;
  const scaledStr = Number.isInteger(scaled) ? String(scaled) : scaled.toFixed(1);
  return `${scaledStr} ${unit}`;
}

/**
 * The site's core "awe" line: how many stars an event's light has really
 * reached (a model estimate, with its stated range) next to how many the
 * catalog actually has at that same radius. Used verbatim next to every
 * event, everywhere one appears (landing page arrivals, the /next 30-day
 * groups) so the same event reads the same number wherever it's shown.
 */
export function formatCensusLine(catalogCount: number, estimate: CensusEstimate): string {
  return `Light from this moment has now reached ${formatCount(estimate.estimate)} stars (estimate range ${formatRoundedCount(estimate.low)} to ${formatRoundedCount(estimate.high)}). Our catalog has ${formatNumber(catalogCount)} of them.`;
}

/**
 * One-line stand-in for a full event block (title/year header, census
 * sentence, per-star list): "Fall of Constantinople, 1453: 3 stars, nearest
 * HIP 12345 at 374 ly". Used wherever a page has more matching events than
 * it can afford to show in full — the /next 30-day list beyond its expanded
 * detail window, and the landing page beyond its per-event cap — so every
 * event still gets a count and its nearest star, just without the per-star
 * breakdown that would multiply page weight for detail almost nobody reads
 * past the first handful of events.
 */
export function formatArrivalSummaryLine(
  title: string,
  year: number,
  starCount: number,
  nearest: {
    name: string;
    distLy: number;
    distErrLy: number | null;
    constellation?: string;
    spectralType?: string;
    ci?: number;
  } | null,
): string {
  const starWord = starCount === 1 ? "star" : "stars";
  const base = `${title}, ${formatYear(year)}: ${formatNumber(starCount)} ${starWord}`;
  if (!nearest) return base;
  // `nearest.name` came from `displayName`, which falls back to a bare
  // catalog id ("Gaia DR3 2877184645833112064") for a star with no proper
  // name/Bayer/Flamsteed/Gliese designation — not something a reader can
  // hold in their head. `starListLabel` swaps that for a short readable
  // stand-in built from spectral type (or, failing that, the B-V colour
  // index) and constellation; the raw id itself isn't shown here (this is a
  // one-line compact summary), but it is never lost — it's still what the
  // star's own deep link resolves to.
  const { label } = starListLabel(nearest.name, nearest.constellation, nearest.spectralType, nearest.ci);
  return `${base}, nearest ${label} at ${formatDistance(nearest.distLy, nearest.distErrLy)}`;
}

/** "and 4 more events" / "and 1 more event" — the event-level counterpart to the existing per-star "and N more". */
export function formatMoreEvents(count: number): string {
  return `and ${formatNumber(count)} more ${count === 1 ? "event" : "events"}`;
}
