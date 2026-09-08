#!/usr/bin/env node
// Draws N synthetic star positions from the same density model as
// scripts/build-census.mjs (same constants — duplicated here rather than
// imported, since the two build scripts are the only files this workstream
// owns; see docs/census-model.md for every source) and writes:
//   - public/data/model-stars.bin  (positions + component id, for the renderer)
//   - public/data/model-stars.json (N per component + the exact weighting
//     function, so the renderer can label this "model, not real stars")
//
// This is a VISUAL PROXY, not a scientific product: the site's real star
// catalog (stars.bin) is essentially complete only within ~326 ly (100 pc),
// so beyond that the outer rings would otherwise render as empty space even
// though the census model (src/lib/census.ts) says they hold real stars.
// The sampler is deliberately reweighted toward large radii — sparse inside
// 1,000 ly, denser beyond — specifically so the haze fills in where the
// catalog can't, not because that reflects the true spatial density (the
// true density falls off with distance, it doesn't rise).
//
// Usage: node scripts/build-model-stars.mjs

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const REGIONS_PATH = path.join(REPO_ROOT, "public", "data", "regions.json");
const OUT_BIN = path.join(REPO_ROOT, "public", "data", "model-stars.bin");
const OUT_JSON = path.join(REPO_ROOT, "public", "data", "model-stars.json");

const N_TOTAL = 250_000;
const MAX_R_LY = 1_000_000;

// ---------------------------------------------------------------------------
// Density model constants — mirrors scripts/build-census.mjs exactly.
// ---------------------------------------------------------------------------

const LY_PER_PC = 3.26156;
const R0_LY = 8178 * LY_PER_PC;
const Z0_LY = 20 * LY_PER_PC;
const H_R_LY = 2600 * LY_PER_PC;
const H_THIN_LY = 300 * LY_PER_PC;
const H_THICK_LY = 900 * LY_PER_PC;
const F_THICK = 0.12;
const R_DISK_CAP_LY = 25000 * LY_PER_PC;
const RHO_LOCAL_TARGET_LY3 = 0.1 / LY_PER_PC ** 3;
const BULGE_STARS = 2e10;
const BULGE_SCALE_LY = 1000 * LY_PER_PC;
const HALO_STARS = 1e9;
const HALO_R_MIN_LY = 3000 * LY_PER_PC;
const HALO_R_MAX_LY = 100000 * LY_PER_PC;
const D_SUN_LY = Math.hypot(R0_LY, Z0_LY);

function bulgeDensityAtGC(R, zGal) {
  const r = Math.max(Math.hypot(R, zGal), 1e-6);
  const a = BULGE_SCALE_LY;
  return (BULGE_STARS * a) / (2 * Math.PI * r * (r + a) ** 3);
}
function haloDensityAtGC(R, zGal) {
  const r = Math.hypot(R, zGal);
  if (r < HALO_R_MIN_LY || r > HALO_R_MAX_LY) return 0;
  const rho0 = HALO_STARS / (4 * Math.PI * HALO_R_MIN_LY ** 3 * Math.log(HALO_R_MAX_LY / HALO_R_MIN_LY));
  return rho0 * (r / HALO_R_MIN_LY) ** -3;
}
const RHO0_DISK_LY3 =
  (RHO_LOCAL_TARGET_LY3 - bulgeDensityAtGC(R0_LY, Z0_LY) - haloDensityAtGC(R0_LY, Z0_LY)) /
  (Math.exp(-Math.abs(Z0_LY) / H_THIN_LY) + F_THICK * Math.exp(-Math.abs(Z0_LY) / H_THICK_LY));

// ---------------------------------------------------------------------------
// Radial reweighting: the whole reason the outer rings get a visible haze.
// weight(r) = clamp((r_ly / 1000)^0.5, 0.02, none) — sqrt growth means the
// far edge of the model (1,000,000 ly) is weighted ~31.6x more than the
// 1,000 ly reference point, while anything much closer than 1,000 ly is
// suppressed to a floor of 2% (never fully zero, so nothing looks like a
// hard cutoff). This exact function is echoed into model-stars.json.
const W_MIN = 0.02;
function radialWeight(rLy) {
  return Math.max(W_MIN, Math.sqrt(Math.max(rLy, 1) / 1000));
}
const W_MAX = radialWeight(MAX_R_LY);

function toHeliocentric(Xg, Yg, Zg) {
  return [R0_LY - Xg, Yg, Zg - Z0_LY];
}

// ---------------------------------------------------------------------------
// Exact closed-form samplers for the TRUE physical shape of each continuum
// component (no rejection needed to place a point correctly — only to
// reweight its radius afterwards). See docs/census-model.md for why this
// (rather than uniform-angle rejection at a fixed shell radius) is
// necessary: the disk is far too thin, relative to the radii sampled out
// to, for angle-only rejection to be efficient or even well-resolved.
// ---------------------------------------------------------------------------

/** Inverse-CDF table for R * exp(-(R-R0)/hR) over [0, Rcap] (the disk's
 * radial marginal, shared by thin and thick disk — only their vertical
 * scale differs). */
function buildDiskRadialSampler() {
  const N = 4000;
  const rs = new Float64Array(N + 1);
  const cdf = new Float64Array(N + 1);
  const dR = R_DISK_CAP_LY / N;
  let acc = 0;
  for (let i = 0; i <= N; i++) {
    const R = i * dR;
    rs[i] = R;
    if (i > 0) {
      const f = (r) => r * Math.exp(-(r - R0_LY) / H_R_LY);
      acc += ((f(rs[i - 1]) + f(R)) / 2) * dR;
    }
    cdf[i] = acc;
  }
  for (let i = 0; i <= N; i++) cdf[i] /= acc;
  return function sampleR(u) {
    // binary search for bracketing cdf interval
    let lo = 0;
    let hi = N;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] <= u) lo = mid;
      else hi = mid;
    }
    const t = (u - cdf[lo]) / (cdf[hi] - cdf[lo] || 1);
    return rs[lo] + t * (rs[hi] - rs[lo]);
  };
}
const sampleDiskR = buildDiskRadialSampler();

/** Laplace-distributed z (galactocentric height), closed-form inverse CDF. */
function sampleLaplaceZ(scaleLy, u) {
  const v = u - 0.5;
  return -scaleLy * Math.sign(v) * Math.log(1 - 2 * Math.abs(v));
}

function sampleDiskPoint(scaleLy, rng) {
  const R = sampleDiskR(rng());
  const phi = 2 * Math.PI * rng();
  const Xg = R * Math.cos(phi);
  const Yg = R * Math.sin(phi);
  const Zg = sampleLaplaceZ(scaleLy, rng());
  return toHeliocentric(Xg, Yg, Zg);
}

/** Hernquist enclosed-mass fraction M(<s)/M = (s/(s+a))^2 inverted analytically. */
function sampleBulgeS(rng) {
  const u = Math.min(rng(), 0.999999);
  const sq = Math.sqrt(u);
  return (BULGE_SCALE_LY * sq) / (1 - sq);
}
/** Truncated r^-3 halo: CDF is uniform in ln(r) between the two cutoffs. */
function sampleHaloS(rng) {
  const u = rng();
  return HALO_R_MIN_LY * (HALO_R_MAX_LY / HALO_R_MIN_LY) ** u;
}
function sampleIsotropicPoint(s, rng) {
  const cosT = 2 * rng() - 1;
  const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
  const phi = 2 * Math.PI * rng();
  const Xg = s * sinT * Math.cos(phi);
  const Yg = s * sinT * Math.sin(phi);
  const Zg = s * cosT;
  return toHeliocentric(Xg, Yg, Zg);
}

// ---------------------------------------------------------------------------
// Small deterministic PRNG (mulberry32) so the build is reproducible.
// ---------------------------------------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(0x5eed_1234);

/** Rejection-samples a continuum component's point until its heliocentric
 * radius passes the radial-reweighting test, returning [x,y,z,rLy]. */
function drawReweighted(sampleFn, maxTries = 2000) {
  for (let i = 0; i < maxTries; i++) {
    const [x, y, z] = sampleFn();
    const r = Math.hypot(x, y, z);
    if (r > MAX_R_LY) continue;
    const accept = radialWeight(r) / W_MAX;
    if (rng() < accept) return [x, y, z, r];
  }
  return null; // exceedingly rare; caller just skips this draw
}

// ---------------------------------------------------------------------------
// Component star-count budgets, weighted the same way the sampler is, so
// the number of points per component roughly tracks how much of the
// visible haze "should" be theirs once far-field emphasis is applied.
// Uses the exact N(r) shell-integration methods from build-census.mjs,
// evaluated as increments over a log grid, then weighted and summed.
// ---------------------------------------------------------------------------

function vertAntiderivative(z, h) {
  return z >= 0 ? h * (1 - Math.exp(-z / h)) : -h * (1 - Math.exp(z / h));
}
function diskStarsWithin(rLy, hVert, fScale) {
  if (rLy <= 0) return 0;
  const n = 140;
  const dRho = rLy / n;
  const dPsi = (2 * Math.PI) / n;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const rho = (i + 0.5) * dRho;
    const L = Math.sqrt(Math.max(0, rLy * rLy - rho * rho));
    const zInt = fScale * (vertAntiderivative(Z0_LY + L, hVert) - vertAntiderivative(Z0_LY - L, hVert));
    for (let j = 0; j < n; j++) {
      const psi = (j + 0.5) * dPsi;
      const x = rho * Math.cos(psi);
      const y = rho * Math.sin(psi);
      const R = Math.hypot(R0_LY - x, y);
      if (R > R_DISK_CAP_LY) continue;
      sum += RHO0_DISK_LY3 * Math.exp(-(R - R0_LY) / H_R_LY) * zInt * rho;
    }
  }
  return sum * dRho * dPsi;
}
function ballOverlapFraction(s, r, d) {
  if (s <= 1e-9) return r >= d ? 1 : 0;
  let cosThetaMax = (s * s + d * d - r * r) / (2 * s * d);
  if (cosThetaMax > 1) cosThetaMax = 1;
  if (cosThetaMax < -1) cosThetaMax = -1;
  return (1 - cosThetaMax) / 2;
}
function radialComponentWithin(rLy, rhoFn, breakpoints, ptsPerSegment = 300) {
  const upper = rLy + D_SUN_LY;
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
function bulgeDensityAtS(s) {
  const r = Math.max(s, 1e-6);
  const a = BULGE_SCALE_LY;
  return (BULGE_STARS * a) / (2 * Math.PI * r * (r + a) ** 3);
}
function haloDensityAtS(s) {
  if (s < HALO_R_MIN_LY || s > HALO_R_MAX_LY) return 0;
  const rho0 = HALO_STARS / (4 * Math.PI * HALO_R_MIN_LY ** 3 * Math.log(HALO_R_MAX_LY / HALO_R_MIN_LY));
  return rho0 * (s / HALO_R_MIN_LY) ** -3;
}
function bulgeStarsWithin(r) {
  return radialComponentWithin(r, bulgeDensityAtS, [BULGE_SCALE_LY, BULGE_SCALE_LY * 10]);
}
function haloStarsWithin(r) {
  return radialComponentWithin(r, haloDensityAtS, [HALO_R_MIN_LY, HALO_R_MAX_LY]);
}

function logspace(min, max, n) {
  const out = new Array(n);
  const lmin = Math.log(min);
  const lmax = Math.log(max);
  for (let i = 0; i < n; i++) out[i] = Math.exp(lmin + ((lmax - lmin) * i) / (n - 1));
  return out;
}

function weightedBudget(withinFn) {
  const grid = [0, ...logspace(1, MAX_R_LY, 400)];
  let total = 0;
  let prev = 0;
  for (let i = 1; i < grid.length; i++) {
    const cur = withinFn(grid[i]);
    const mid = Math.sqrt(Math.max(grid[i - 1], 1) * grid[i]);
    total += Math.max(0, cur - prev) * radialWeight(mid);
    prev = cur;
  }
  return total;
}

console.log("Computing radially-reweighted component budgets...");
const budgetThin = weightedBudget((r) => diskStarsWithin(r, H_THIN_LY, 1));
const budgetThick = weightedBudget((r) => diskStarsWithin(r, H_THICK_LY, F_THICK));
const budgetBulge = weightedBudget(bulgeStarsWithin);
const budgetHalo = weightedBudget(haloStarsWithin);

const regions = JSON.parse(readFileSync(REGIONS_PATH, "utf-8"));
const lmcRegion = regions.find((r) => r.id === "lmc");
const smcRegion = regions.find((r) => r.id === "smc");
const otherSatellites = regions.filter(
  (r) => typeof r.starsEstimate === "number" && r.id !== "lmc" && r.id !== "smc",
);

const budgetLmc = (lmcRegion?.starsEstimate ?? 0) * radialWeight(lmcRegion?.distLy ?? 1);
const budgetSmc = (smcRegion?.starsEstimate ?? 0) * radialWeight(smcRegion?.distLy ?? 1);
const budgetOther = otherSatellites.reduce(
  (sum, r) => sum + r.starsEstimate * radialWeight(r.distLy),
  0,
);

const budgets = {
  thin: budgetThin,
  thick: budgetThick,
  bulge: budgetBulge,
  halo: budgetHalo,
  lmc: budgetLmc,
  smc: budgetSmc,
  other: budgetOther,
};
const budgetTotal = Object.values(budgets).reduce((a, b) => a + b, 0);

const counts = {};
let assigned = 0;
const keys = Object.keys(budgets);
for (const k of keys) {
  counts[k] = Math.floor((budgets[k] / budgetTotal) * N_TOTAL);
  assigned += counts[k];
}
counts.other += N_TOTAL - assigned; // remainder goes to the largest/most-forgiving bucket

console.log("Sample allocation:", counts, "sum =", Object.values(counts).reduce((a, b) => a + b, 0));

// ---------------------------------------------------------------------------
// Draw the samples.
// ---------------------------------------------------------------------------

const COMPONENT_ID = { thin: 0, thick: 1, bulge: 2, halo: 3, lmc: 4, smc: 5, other: 6 };

const pos = new Float32Array(N_TOTAL * 3);
const comp = new Uint8Array(N_TOTAL);
let cursor = 0;

function place(x, y, z, id) {
  pos[cursor * 3] = x;
  pos[cursor * 3 + 1] = y;
  pos[cursor * 3 + 2] = z;
  comp[cursor] = id;
  cursor++;
}

function galacticToCartesian(lDeg, bDeg, distLy) {
  const l = (lDeg * Math.PI) / 180;
  const b = (bDeg * Math.PI) / 180;
  return [distLy * Math.cos(b) * Math.cos(l), distLy * Math.cos(b) * Math.sin(l), distLy * Math.sin(b)];
}

function sampleInSphere(radiusLy, rng) {
  const cosT = 2 * rng() - 1;
  const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
  const phi = 2 * Math.PI * rng();
  const u = rng();
  const rr = radiusLy * Math.cbrt(u);
  return [rr * sinT * Math.cos(phi), rr * sinT * Math.sin(phi), rr * cosT];
}

console.log("Drawing samples...");
const t0 = Date.now();

for (let i = 0; i < counts.thin; i++) {
  const draw = drawReweighted(() => sampleDiskPoint(H_THIN_LY, rng));
  if (draw) place(draw[0], draw[1], draw[2], COMPONENT_ID.thin);
}
for (let i = 0; i < counts.thick; i++) {
  const draw = drawReweighted(() => sampleDiskPoint(H_THICK_LY, rng));
  if (draw) place(draw[0], draw[1], draw[2], COMPONENT_ID.thick);
}
for (let i = 0; i < counts.bulge; i++) {
  const draw = drawReweighted(() => sampleIsotropicPoint(sampleBulgeS(rng), rng));
  if (draw) place(draw[0], draw[1], draw[2], COMPONENT_ID.bulge);
}
for (let i = 0; i < counts.halo; i++) {
  const draw = drawReweighted(() => sampleIsotropicPoint(sampleHaloS(rng), rng));
  if (draw) place(draw[0], draw[1], draw[2], COMPONENT_ID.halo);
}

function drawSatellite(region, id, n) {
  const [cx, cy, cz] = galacticToCartesian(region.l, region.b, region.distLy);
  for (let i = 0; i < n; i++) {
    const [dx, dy, dz] = sampleInSphere(Math.max(region.radiusLy, 1), rng);
    place(cx + dx, cy + dy, cz + dz, id);
  }
}
if (lmcRegion) drawSatellite(lmcRegion, COMPONENT_ID.lmc, counts.lmc);
if (smcRegion) drawSatellite(smcRegion, COMPONENT_ID.smc, counts.smc);

// "other" bucket: pick a satellite weighted by its own (weighted) budget,
// then sample within its sphere.
if (otherSatellites.length > 0 && counts.other > 0) {
  const weights = otherSatellites.map((r) => r.starsEstimate * radialWeight(r.distLy));
  const totalW = weights.reduce((a, b) => a + b, 0);
  const cdf = [];
  let acc = 0;
  for (const w of weights) {
    acc += w / totalW;
    cdf.push(acc);
  }
  for (let i = 0; i < counts.other; i++) {
    const u = rng();
    let idx = cdf.findIndex((c) => u <= c);
    if (idx < 0) idx = otherSatellites.length - 1;
    const region = otherSatellites[idx];
    const [cx, cy, cz] = galacticToCartesian(region.l, region.b, region.distLy);
    const [dx, dy, dz] = sampleInSphere(Math.max(region.radiusLy, 1), rng);
    place(cx + dx, cy + dy, cz + dz, COMPONENT_ID.other);
  }
}

const actualN = cursor;
console.log(`Drew ${actualN} / ${N_TOTAL} points in ${Date.now() - t0} ms`);

// ---------------------------------------------------------------------------
// Write public/data/model-stars.bin
//   header: ASCII "MODL", uint32 version=1, uint32 N
//   Float32 pos x 3N, Uint8 component id x N, padded to a multiple of 4 bytes
// ---------------------------------------------------------------------------

const header = Buffer.alloc(12);
header.write("MODL", 0, "ascii");
header.writeUInt32LE(1, 4);
header.writeUInt32LE(actualN, 8);

const posBuf = Buffer.from(pos.buffer, 0, actualN * 3 * 4);
const compBuf = Buffer.from(comp.buffer, 0, actualN);
const padLen = (4 - (compBuf.length % 4)) % 4;
const padBuf = Buffer.alloc(padLen);

writeFileSync(OUT_BIN, Buffer.concat([header, posBuf, compBuf, padBuf]));
console.log(`Wrote ${path.relative(REPO_ROOT, OUT_BIN)} (${(header.length + posBuf.length + compBuf.length + padBuf.length)} bytes)`);

// ---------------------------------------------------------------------------
// Write public/data/model-stars.json sidecar
// ---------------------------------------------------------------------------

const countsById = {};
for (let i = 0; i < actualN; i++) countsById[comp[i]] = (countsById[comp[i]] ?? 0) + 1;

const sidecar = {
  version: 1,
  builtAt: new Date().toISOString(),
  n: actualN,
  label: "model, not real stars",
  description:
    "Synthetic positions drawn from the same Milky Way disk+bulge+halo+satellite density model as " +
    "public/data/census.json (see docs/census-model.md for every constant's source), radially " +
    "reweighted toward large distances so the outer rings render with a visible haze even though " +
    "the real star catalog (stars.bin) is essentially complete only within ~326 ly (100 pc). " +
    "This is a rendering aid, not a scientific catalog: do not treat any individual point as a real star.",
  weighting: {
    formula: "weight(r_ly) = max(0.02, sqrt(r_ly / 1000))",
    note:
      "Applied as an accept/reject step on each draw's heliocentric radius (accept with " +
      "probability weight(r)/weight(1_000_000 ly)) after sampling the TRUE physical shape of " +
      "each component exactly (closed-form inverse-CDF per component). The true spatial density " +
      "falls off with distance; this weighting deliberately inverts that for the sake of a " +
      "visible haze at large radii — it is a visualisation choice, not a physical one.",
  },
  components: [
    { id: 0, name: "thin disk", n: countsById[0] ?? 0 },
    { id: 1, name: "thick disk", n: countsById[1] ?? 0 },
    { id: 2, name: "bulge", n: countsById[2] ?? 0 },
    { id: 3, name: "halo", n: countsById[3] ?? 0 },
    { id: 4, name: "LMC", n: countsById[4] ?? 0 },
    { id: 5, name: "SMC", n: countsById[5] ?? 0 },
    { id: 6, name: "other satellite (dwarf galaxy or globular cluster)", n: countsById[6] ?? 0 },
  ],
};

writeFileSync(OUT_JSON, JSON.stringify(sidecar, null, 2) + "\n");
console.log(`Wrote ${path.relative(REPO_ROOT, OUT_JSON)}`);
