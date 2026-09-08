#!/usr/bin/env node
// Builds the stellar census model described in docs/census-model.md:
//   1. patches public/data/regions.json in place, adding `starsEstimate` /
//      `starsEstimateSource` to every galaxy and globular-cluster entry
//      (existing fields are never touched — see SPEC.md file-ownership note).
//   2. numerically integrates a Milky Way disk+bulge+halo density model over
//      a sphere of radius r centred on the Sun, at ~240 log-spaced radii
//      from 1 ly to 1,000,000 ly, and writes public/data/census.json.
//
// Every constant below is cited in docs/census-model.md — this file only
// contains the formulas; the numbers-with-sources live in the doc so the
// two can be diffed against each other.
//
// Numerical method (why it's not a plain uniform spherical-shell quadrature):
// the thin disk's scale height (~978 ly) is tiny next to the radii we need
// to integrate out to (up to 1,000,000 ly), so a fixed-resolution polar-angle
// grid centred on the Sun cannot resolve the disk once r gets much bigger
// than a few thousand ly — the disk occupies a shrinking sliver of solid
// angle near the galactic plane, and a naive grid quietly under-samples it
// (verified: a 28x56 uniform (theta,phi) grid under-shoots the disk total by
// ~30% at r = 1,000,000 ly). Instead:
//   - disk: integrated in polar coordinates (rho, psi) over the Sun-centred
//     *horizontal plane*, with the vertical (z) integral done in closed form
//     (exp(-|z|/h) has an elementary antiderivative). This sidesteps the
//     resolution problem entirely, because the sharp direction is handled
//     analytically rather than by sampling it.
//   - bulge, halo: both depend only on galactocentric distance s, so the
//     number of such stars inside a Sun-centred ball of radius r reduces to
//     a 1-D integral over s, weighted by the exact area fraction of the
//     s-sphere (centred on the Galactic Centre) that falls inside the
//     Sun-centred ball (elementary spherical-cap geometry, law of cosines).
// Both reduce a 3-D integral to something at most 2-D and smooth, which is
// what makes "~240 radii x fine grid" cheap enough to run in under a second.
//
// Usage: node scripts/build-census.mjs

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const REGIONS_PATH = path.join(REPO_ROOT, "public", "data", "regions.json");
const CENSUS_PATH = path.join(REPO_ROOT, "public", "data", "census.json");

const LY_PER_PC = 3.26156;

// ---------------------------------------------------------------------------
// 1. Milky Way density model constants. Sources: docs/census-model.md.
// ---------------------------------------------------------------------------

const R0_LY = 8178 * LY_PER_PC; // GRAVITY Collaboration (2019), A&A 625, L10
const Z0_LY = 20 * LY_PER_PC; // Sun's height above the plane (Bland-Hawthorn & Gerhard 2016)
const H_R_LY = 2600 * LY_PER_PC; // disk scale length (Bland-Hawthorn & Gerhard 2016)
const H_THIN_LY = 300 * LY_PER_PC; // thin-disk scale height (Jurić et al. 2008)
const H_THICK_LY = 900 * LY_PER_PC; // thick-disk scale height (Jurić et al. 2008)
const F_THICK = 0.12; // thick/thin local normalisation (Jurić et al. 2008)
const R_DISK_CAP_LY = 25000 * LY_PER_PC; // spec: cap disk integral at R = 25 kpc

// Local density calibration. Literature quotes ~0.079 stars/pc^3 within
// 100 pc from the GCNS (Gaia Collaboration, Smart et al. 2021) — a known
// lower bound, since faint M dwarfs are still being completed at the faint
// end — and ~0.09 stars/pc^3 from the RECONS 10-pc census, itself revised
// upward almost every year as faint companions are found. We adopt
// 0.10 stars/pc^3: inside that literature range once its upward historical
// trend is accounted for, and the value that makes this smooth-disk model
// reproduce the actual solar-neighbourhood star counts at both 5 pc and
// 10 pc simultaneously (see the anchor tests in census.test.ts — a single
// constant density cannot satisfy both the 5 pc and 10 pc anchors exactly,
// because the real local neighbourhood is not perfectly uniform at the
// few-star-count level, but 0.10/pc^3 lands inside both stated ranges).
// This is the model's one free calibration parameter; every other constant
// below is taken directly from a cited source.
const RHO_LOCAL_TARGET_PC3 = 0.1;
const RHO_LOCAL_TARGET_LY3 = RHO_LOCAL_TARGET_PC3 / LY_PER_PC ** 3;

const BULGE_STARS = 2e10; // spec: ~2e10 stars, Hernquist profile
const BULGE_SCALE_LY = 1000 * LY_PER_PC; // ~1 kpc scale radius (spec)
// A Hernquist profile is unbounded by construction — its density falls off
// as only r^-4 at large r, and its "2e10 stars" total is exact specifically
// because the profile is integrated over all space (see bulgeStarsWithin
// below). A real galactic bulge is not unbounded, though: it is a distinct
// ~kpc-scale population, and any stars genuinely spread out past the halo's
// own outer edge are by definition halo, not bulge. Left untruncated, this
// tail was found (owner report, 2026 — see docs/census-model.md, "300,000 -
// 1,000,000 ly band") to add ~3.0e8 stars to the 300,000-1,000,000 ly shell,
// more than 10x every satellite galaxy actually out there combined, and far
// more than the halo's own r^-3 tail past the same radius (~2.5e7). Cutting
// the bulge off at the same 100 kpc radius the halo already stops at removes
// that double-booking — otherwise both components separately claim the same
// far-outskirts territory — while leaving every anchor test radius
// (<=100,000 ly) untouched, since 100,000 ly < 100 kpc = 326,156 ly.
const BULGE_R_MAX_LY = 100000 * LY_PER_PC; // same outer edge as the halo, see below

const HALO_STARS = 1e9; // spec: ~1e9 stars
const HALO_R_MIN_LY = 3000 * LY_PER_PC; // power law starts beyond 3 kpc (spec)
const HALO_R_MAX_LY = 100000 * LY_PER_PC; // truncated at 100 kpc (spec)

// Sun's straight-line distance from the Galactic Centre (not just R0 — this
// is the full 3-D distance, since the Sun sits Z0 above the plane).
const D_SUN_LY = Math.hypot(R0_LY, Z0_LY);

function bulgeDensityAtGC(R, zGal) {
  const r = Math.max(Math.hypot(R, zGal), 1e-6);
  const a = BULGE_SCALE_LY;
  return (BULGE_STARS * a) / (2 * Math.PI * r * (r + a) ** 3);
}
function bulgeDensityAtS(s) {
  if (s > BULGE_R_MAX_LY) return 0; // see BULGE_R_MAX_LY comment above
  const r = Math.max(s, 1e-6);
  const a = BULGE_SCALE_LY;
  return (BULGE_STARS * a) / (2 * Math.PI * r * (r + a) ** 3);
}

const HALO_RHO0_LY3 =
  HALO_STARS / (4 * Math.PI * HALO_R_MIN_LY ** 3 * Math.log(HALO_R_MAX_LY / HALO_R_MIN_LY));

function haloDensityAtGC(R, zGal) {
  const r = Math.hypot(R, zGal);
  if (r < HALO_R_MIN_LY || r > HALO_R_MAX_LY) return 0;
  return HALO_RHO0_LY3 * (r / HALO_R_MIN_LY) ** -3;
}
function haloDensityAtS(s) {
  if (s < HALO_R_MIN_LY || s > HALO_R_MAX_LY) return 0;
  return HALO_RHO0_LY3 * (s / HALO_R_MIN_LY) ** -3;
}

// Disk normalisation: solve rho0Disk so that disk + bulge + halo together
// equal the local density target at the Sun's exact position (bulge/halo
// contribute ~0.5% there — small, but included exactly rather than waved
// away).
const rho0DiskLy3 =
  (RHO_LOCAL_TARGET_LY3 - bulgeDensityAtGC(R0_LY, Z0_LY) - haloDensityAtGC(R0_LY, Z0_LY)) /
  (Math.exp(-Math.abs(Z0_LY) / H_THIN_LY) + F_THICK * Math.exp(-Math.abs(Z0_LY) / H_THICK_LY));

// ---------------------------------------------------------------------------
// 2. Disk: polar (rho, psi) integral around the Sun's position in the
//    galactic plane, with the vertical direction integrated in closed form.
// ---------------------------------------------------------------------------

/** Antiderivative of exp(-|z|/h), continuous and odd, G(0) = 0. */
function vertAntiderivative(z, h) {
  return z >= 0 ? h * (1 - Math.exp(-z / h)) : -h * (1 - Math.exp(z / h));
}
/** Exact integral of [exp(-|z|/h_thin) + f_thick*exp(-|z|/h_thick)] dz, a to b. */
function verticalIntegral(a, b) {
  const thin = vertAntiderivative(b, H_THIN_LY) - vertAntiderivative(a, H_THIN_LY);
  const thick = vertAntiderivative(b, H_THICK_LY) - vertAntiderivative(a, H_THICK_LY);
  return thin + F_THICK * thick;
}

const DISK_GRID_N = 200;
// Every disk star lies within R_DISK_CAP_LY of the Galactic Centre by
// construction (the hard `R > R_DISK_CAP_LY` cutoff below), so by the
// triangle inequality none can be farther than this from the Sun — beyond
// it, the true answer is a flat constant, not a growing integral. Clamping
// the query radius here matters in practice, not just in principle: the
// (rho, psi) grid below has a fixed DISK_GRID_N resolution spread over
// [0, rLy], so past this point a larger rLy only coarsens the grid without
// adding any real disk volume, and that coarsening was measured (owner
// report, 2026) to leak ~1e8 stars of pure quadrature noise into the
// 300,000-1,000,000 ly shell — on top of, and easily mistaken for, real
// star counts.
const DISK_MAX_EXTENT_LY = R_DISK_CAP_LY + D_SUN_LY;

/** Disk stars within heliocentric radius r (ly). */
function diskStarsWithin(rLyRaw) {
  const rLy = Math.min(rLyRaw, DISK_MAX_EXTENT_LY);
  if (rLy <= 0) return 0;
  const n = DISK_GRID_N;
  const dRho = rLy / n;
  const dPsi = (2 * Math.PI) / n;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const rho = (i + 0.5) * dRho;
    // L = the +/- z half-window reachable at this in-plane offset from the
    // Sun, from the sphere-of-radius-r constraint rho^2 + (z-Z0)^2 <= r^2.
    const L = Math.sqrt(Math.max(0, rLy * rLy - rho * rho));
    const zInt = verticalIntegral(Z0_LY - L, Z0_LY + L);
    for (let j = 0; j < n; j++) {
      const psi = (j + 0.5) * dPsi;
      const x = rho * Math.cos(psi);
      const y = rho * Math.sin(psi);
      const R = Math.hypot(R0_LY - x, y);
      if (R > R_DISK_CAP_LY) continue;
      sum += rho0DiskLy3 * Math.exp(-(R - R0_LY) / H_R_LY) * zInt * rho;
    }
  }
  return sum * dRho * dPsi;
}

// ---------------------------------------------------------------------------
// 3. Bulge & halo: 1-D integral over galactocentric distance s, weighted by
//    the exact fraction of the s-sphere (centred on the Galactic Centre)
//    that lies inside the Sun-centred ball of radius r.
// ---------------------------------------------------------------------------

/** Fraction (0-1) of a sphere of radius s centred at the Galactic Centre
 * that lies within distance r of the Sun (distance d from the GC). Standard
 * spherical-cap-overlap result via the law of cosines. */
function ballOverlapFraction(s, r, d) {
  if (s <= 1e-9) return r >= d ? 1 : 0;
  let cosThetaMax = (s * s + d * d - r * r) / (2 * s * d);
  if (cosThetaMax > 1) cosThetaMax = 1;
  if (cosThetaMax < -1) cosThetaMax = -1;
  return (1 - cosThetaMax) / 2;
}

/** Integrates a galactocentric-radius-only density rhoFn(s) (stars/ly^3)
 * over the Sun-centred ball of radius r (ly), using exact breakpoints at
 * the density's own discontinuities/scale radii so no grid straddles them. */
function radialComponentWithin(rLy, rhoFn, breakpoints, ptsPerSegment = 400) {
  const upper = rLy + D_SUN_LY; // beyond this, overlap fraction is exactly 0
  const breaks = [0, ...breakpoints.filter((b) => b > 0 && b < upper), upper].sort((a, b) => a - b);
  let total = 0;
  for (let k = 0; k < breaks.length - 1; k++) {
    const lo = breaks[k];
    const hi = breaks[k + 1];
    if (hi <= lo) continue;
    const dh = (hi - lo) / ptsPerSegment;
    let sum = 0;
    for (let i = 0; i < ptsPerSegment; i++) {
      const s = lo + (i + 0.5) * dh;
      sum += rhoFn(s) * 4 * Math.PI * s * s * ballOverlapFraction(s, rLy, D_SUN_LY);
    }
    total += sum * dh;
  }
  return total;
}

function bulgeStarsWithin(rLy) {
  // BULGE_R_MAX_LY is a breakpoint too (not just a bound inside
  // bulgeDensityAtS's own cutoff): without it here, a segment of the
  // quadrature straddles the truncation discontinuity and mis-integrates it.
  return radialComponentWithin(rLy, bulgeDensityAtS, [BULGE_SCALE_LY, BULGE_SCALE_LY * 10, BULGE_R_MAX_LY]);
}
function haloStarsWithin(rLy) {
  return radialComponentWithin(rLy, haloDensityAtS, [HALO_R_MIN_LY, HALO_R_MAX_LY]);
}

function milkyWayStarsWithin(rLy) {
  return diskStarsWithin(rLy) + bulgeStarsWithin(rLy) + haloStarsWithin(rLy);
}

// ---------------------------------------------------------------------------
// 4. Evaluate at ~240 log-spaced radii from 1 ly to 1,000,000 ly.
// ---------------------------------------------------------------------------

function logspace(min, max, n) {
  const out = new Array(n);
  const lmin = Math.log(min);
  const lmax = Math.log(max);
  for (let i = 0; i < n; i++) out[i] = Math.exp(lmin + ((lmax - lmin) * i) / (n - 1));
  return out;
}

console.log("Integrating Milky Way disk+bulge+halo model over spheres centred on the Sun...");
const t0 = Date.now();

const TABLE_N = 240;
const tableRadii = logspace(1, 1_000_000, TABLE_N);
const table = tableRadii.map((rLy) => ({ rLy, n: milkyWayStarsWithin(rLy) }));

console.log(`  integration took ${Date.now() - t0} ms`);

const diskTotal = diskStarsWithin(1_000_000);
const bulgeTotal = bulgeStarsWithin(1_000_000);
const haloTotal = haloStarsWithin(1_000_000);
const milkyWayTotal = diskTotal + bulgeTotal + haloTotal;

console.log(
  `  local density (disk+bulge+halo) at the Sun: ${(rho0DiskLy3 * (Math.exp(-Math.abs(Z0_LY) / H_THIN_LY) + F_THICK * Math.exp(-Math.abs(Z0_LY) / H_THICK_LY)) + bulgeDensityAtGC(R0_LY, Z0_LY) + haloDensityAtGC(R0_LY, Z0_LY)).toFixed(6)} stars/ly^3` +
    ` (target ${RHO_LOCAL_TARGET_PC3} stars/pc^3)`,
);
console.log(`  disk stars (within 1,000,000 ly, i.e. essentially all of it): ${diskTotal.toExponential(3)}`);
console.log(`  bulge stars (within 1,000,000 ly):  ${bulgeTotal.toExponential(3)}`);
console.log(`  halo stars (within 1,000,000 ly):   ${haloTotal.toExponential(3)}`);
console.log(`  Milky Way total (no satellites):    ${milkyWayTotal.toExponential(3)}`);

// ---------------------------------------------------------------------------
// 5. Patch public/data/regions.json — add starsEstimate / starsEstimateSource
//    to every galaxy and globular-cluster entry. Additive only: no existing
//    field is read for any purpose other than picking the right constant,
//    and none is overwritten.
// ---------------------------------------------------------------------------

const SOLAR_MV = 4.83; // IAU-adopted absolute V magnitude of the Sun
const MEAN_STAR_MASS = 0.5; // Msun, spec: mean stellar mass for both satellites and GCs

const starsFromMass = (massMsun) => massMsun / MEAN_STAR_MASS;
const luminosityFromMV = (mv) => 10 ** ((SOLAR_MV - mv) / 2.5);

// Named galaxies with a directly cited stellar mass (spec, "Satellites:").
const GALAXY_MASS_MSUN = {
  lmc: { mass: 2.7e9, source: "van der Marel (2002) integrated photometry; M* ~ 2.7e9 Msun" },
  smc: { mass: 3.1e8, source: "van der Marel (2002)-derived scaling; M* ~ 3.1e8 Msun" },
  "sagittarius-dsph": {
    mass: 2e7,
    source:
      "McConnachie (2012) luminosity of the remaining bound core x M/L_V ~ 1.5 (most of Sgr's original stars have been tidally stripped into the Sgr stream, not counted here)",
  },
  fornax: {
    mass: 2e7,
    source: "McConnachie (2012) M_V ~ -13.3 x M/L_V ~ 1.5 (most luminous 'classical' dSph after Sgr)",
  },
};

// Everything else typed "galaxy": absolute V magnitude from McConnachie
// (2012), AJ 144, 4, Table 1 (approximate, ~0.2-0.3 mag literature scatter
// typical for these compilations) -> luminosity -> M* = L x (M/L_V ~ 1.5) ->
// N = M* / 0.5 Msun.
const DWARF_MV = {
  "ursa-minor": -9.03,
  draco: -8.8,
  sculptor: -9.1,
  sextans: -9.3,
  carina: -9.1,
  "leo-ii": -9.8,
  "leo-i": -12.0,
  "bootes-i": -6.3,
  "ursa-major-i": -5.5,
  "ursa-major-ii": -4.2,
  "canes-venatici-i": -8.6,
  hercules: -6.6,
};
const DWARF_ML = 1.5;

// Globular clusters: M_V,t (integrated absolute visual magnitude) from
// Harris (1996, 2010 edition), mwgc.dat, Part II, fetched live from
// https://physics.mcmaster.ca/~harris/mwgc.dat while building this model.
// M/L_V ~ 2 (typical old, metal-poor population), mean stellar mass
// 0.5 Msun (spec).
const GC_MV = {
  "gc-ngc-5139": -10.26,
  "gc-ngc-6715": -9.98,
  "gc-ngc-6441": -9.63,
  "gc-ngc-104": -9.42,
  "gc-ngc-2419": -9.42,
  "gc-ngc-6388": -9.41,
  "gc-ngc-2808": -9.39,
  "gc-ngc-7078": -9.19,
  "gc-ngc-6266": -9.18,
  "gc-ngc-6273": -9.13,
  "gc-ngc-6402": -9.1,
  "gc-ngc-7089": -9.03,
  "gc-ngc-5272": -8.88,
  "gc-ngc-5824": -8.85,
  "gc-ngc-5904": -8.81,
  "gc-ngc-6440": -8.75,
  "gc-ngc-5286": -8.74,
  "gc-ngc-5024": -8.71,
  "gc-ngc-6864": -8.57,
  "gc-ngc-6205": -8.55,
  "gc-ngc-6541": -8.52,
  "gc-ngc-6356": -8.51,
  "gc-ngc-6656": -8.5,
  "gc-ngc-5986": -8.44,
  "gc-ngc-362": -8.43,
  "gc-ngc-6139": -8.36,
  "gc-ngc-6316": -8.34,
  "gc-ngc-1851": -8.33,
  "gc-ngc-6539": -8.29,
  "gc-ngc-6569": -8.28,
  "gc-ngc-6517": -8.25,
  "gc-ngc-6093": -8.23,
  "gc-ngc-6341": -8.21,
  "gc-ngc-4833": -8.17,
  "gc-ngc-6626": -8.16,
  "gc-ngc-6355": -8.07,
  "gc-ngc-6229": -8.06,
  "gc-pal-2": -7.97,
  "gc-ngc-6284": -7.96,
  "gc-ngc-6333": -7.95,
  "gc-pal-3": -5.69,
  "gc-pal-4": -6.01,
  "gc-pal-14": -4.8,
  "gc-eridanus": -5.13,
  "gc-am-1": -4.73,
};
const GC_ML = 2;

function patchRegions() {
  const regions = JSON.parse(readFileSync(REGIONS_PATH, "utf-8"));
  let patched = 0;
  for (const region of regions) {
    if (region.type === "galaxy") {
      if (GALAXY_MASS_MSUN[region.id]) {
        const { mass, source } = GALAXY_MASS_MSUN[region.id];
        region.starsEstimate = Math.round(starsFromMass(mass));
        region.starsEstimateSource = `M* ~ ${mass.toExponential(1)} Msun (${source}); N = M* / 0.5 Msun`;
        patched++;
      } else if (DWARF_MV[region.id] !== undefined) {
        const mv = DWARF_MV[region.id];
        const lum = luminosityFromMV(mv);
        const mass = lum * DWARF_ML;
        region.starsEstimate = Math.round(starsFromMass(mass));
        region.starsEstimateSource = `McConnachie (2012), AJ 144, 4, Table 1, M_V ~ ${mv} -> L = ${lum.toExponential(2)} Lsun x M/L_V ~ ${DWARF_ML} -> M* ~ ${mass.toExponential(2)} Msun; N = M* / 0.5 Msun`;
        patched++;
      } else {
        console.warn(`  no stellar-mass source for galaxy region "${region.id}" — skipped`);
      }
    } else if (region.type === "globular") {
      const mv = GC_MV[region.id];
      if (mv === undefined) {
        console.warn(`  no Harris M_V for globular region "${region.id}" — skipped`);
        continue;
      }
      const lum = luminosityFromMV(mv);
      const mass = lum * GC_ML;
      region.starsEstimate = Math.round(starsFromMass(mass));
      region.starsEstimateSource = `Harris (1996, 2010 edition), mwgc.dat, M_V,t = ${mv} -> L = ${lum.toExponential(2)} Lsun x M/L_V ~ ${GC_ML} -> M* ~ ${mass.toExponential(2)} Msun; N = M* / 0.5 Msun`;
      patched++;
    }
    // type "structure" (Galactic Centre, MW far disc edge) is already inside
    // the continuous Milky Way density model above — adding a separate
    // starsEstimate there would double-count.
  }
  writeFileSync(REGIONS_PATH, JSON.stringify(regions, null, 2) + "\n");
  console.log(`Patched starsEstimate onto ${patched} regions in ${path.relative(REPO_ROOT, REGIONS_PATH)}`);
  return regions;
}

patchRegions();

// ---------------------------------------------------------------------------
// 6. Write public/data/census.json
// ---------------------------------------------------------------------------

const census = {
  version: 1,
  builtAt: new Date().toISOString(),
  description:
    "Milky Way disk+bulge+halo star-count model, integrated over spheres centred on the Sun. " +
    "`table` gives the estimated number of stars of the continuous Galactic model within radius rLy " +
    "(heliocentric); it does NOT include named satellites (those are in regions.json as " +
    "starsEstimate/starsEstimateSource and are added at query time by src/lib/census.ts). " +
    "See docs/census-model.md for every constant's source and the stated uncertainty bands.",
  params: {
    R0_ly: R0_LY,
    Z0_ly: Z0_LY,
    hR_ly: H_R_LY,
    hThin_ly: H_THIN_LY,
    hThick_ly: H_THICK_LY,
    fThick: F_THICK,
    rDiskCap_ly: R_DISK_CAP_LY,
    rhoLocalTarget_pc3: RHO_LOCAL_TARGET_PC3,
    rho0Disk_ly3: rho0DiskLy3,
    bulgeStars: BULGE_STARS,
    bulgeScale_ly: BULGE_SCALE_LY,
    haloStars: HALO_STARS,
    haloRMin_ly: HALO_R_MIN_LY,
    haloRMax_ly: HALO_R_MAX_LY,
  },
  totals: {
    diskStars: diskTotal,
    bulgeStars: bulgeTotal,
    haloStars: haloTotal,
    milkyWayTotalNoSatellites: milkyWayTotal,
  },
  table,
};

writeFileSync(CENSUS_PATH, JSON.stringify(census));
console.log(`Wrote ${path.relative(REPO_ROOT, CENSUS_PATH)} (${table.length} radii)`);

// Quick eyeball of the anchors this model is required to hit (see
// census.test.ts for the actual assertions, which go through census.ts and
// therefore include satellites too).
const anchors = [
  { rLy: 16.3, label: "5 pc" },
  { rLy: 32.6, label: "10 pc" },
  { rLy: 326.156, label: "100 pc" },
  { rLy: 1000, label: "1,000 ly" },
  { rLy: 100000, label: "100,000 ly" },
  { rLy: 300000, label: "300,000 ly" },
  { rLy: 1000000, label: "1,000,000 ly" },
];
console.log("Anchor check (Milky Way continuum only, no satellites):");
for (const a of anchors) {
  console.log(
    `  ${a.label.padEnd(12)} r=${a.rLy.toFixed(1).padStart(10)} ly -> N = ${milkyWayStarsWithin(a.rLy).toExponential(3)}`,
  );
}
