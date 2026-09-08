/**
 * Epoch colours live on each `Epoch` record in `src/data/epochs.ts` (the
 * authoritative source) and are read from there directly; this file only
 * carries the event-highlight palette, which has no equivalent in that data.
 */

/**
 * Up to 6 usable slots (spec: multi-select up to 6 events), 8 for shader
 * uniform sizing. Hues are placed by a golden-angle (137.5 deg) walk around
 * the wheel, so any *prefix* of the list (as a user selects a 2nd, 3rd, 4th
 * event...) stays well spread rather than only the full set of 8 - a plain
 * evenly-spaced palette keeps consecutive slots only ~35-45 deg apart in
 * hue, which read as near-duplicates when two adjacent-hue slots are both
 * active as translucent sphere fills at once. Hues that would otherwise
 * land in either epoch-colour band (src/data/epochs.ts runs blue-grey
 * ~210-240 deg and tan/orange ~15-60 deg) are nudged clear of them so no
 * slot is ever confusable with an epoch ring.
 */
export const EVENT_PALETTE: string[] = [
  "#cd707f",
  "#70cd7b",
  "#9670cd",
  "#c5cd70",
  "#70cdcd",
  "#cd70b1",
  "#96cd70",
  "#7f70cd",
];

export function hexToRgb01(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  return [r, g, b];
}

/**
 * Approximate B-V colour index -> RGB, via a coarse blackbody-ish gradient
 * fit to common star-map conventions (Sirius-like B-V=0 is white; M dwarfs
 * around B-V=1.5-2.0 read warm orange-red; O/B stars at B-V<0 read blue-white).
 * NaN (unknown colour index) falls back to a warm off-white matching the
 * page's own foreground tone, rather than an artificial white.
 */
export function bvToRgb(bv: number): [number, number, number] {
  if (Number.isNaN(bv)) return [0.85, 0.82, 0.75];
  const t = Math.max(-0.4, Math.min(2.0, bv));
  // Piecewise-linear through a handful of calibration stops.
  const stops: [number, number, number, number][] = [
    [-0.4, 0.61, 0.7, 1.0], // blue
    [0.0, 0.83, 0.87, 1.0], // blue-white
    [0.3, 1.0, 1.0, 0.98], // white
    [0.6, 1.0, 0.94, 0.8], // yellow-white
    [1.0, 1.0, 0.82, 0.6], // orange
    [1.5, 1.0, 0.68, 0.45], // orange-red
    [2.0, 1.0, 0.54, 0.4], // red
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, r0, g0, b0] = stops[i];
    const [t1, r1, g1, b1] = stops[i + 1];
    if (t >= t0 && t <= t1) {
      const f = (t - t0) / (t1 - t0);
      return [r0 + (r1 - r0) * f, g0 + (g1 - g0) * f, b0 + (b1 - b0) * f];
    }
  }
  return [1, 1, 1];
}
