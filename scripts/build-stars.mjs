#!/usr/bin/env node
// Builds public/data/stars-full.bin, public/data/stars.bin, and
// public/data/stars-names.json by merging two catalogs:
//   - HYG v4.1 (astronexus/HYG-Database, CC BY-SA 4.0) — all-sky, bright-star
//     complete, Hipparcos-era (J1991.25) parallax distances rounded to
//     0.01 mas, which makes them quantised (see SPEC.md / the about page).
//   - GCNS, the Gaia Catalogue of Nearby Stars (Gaia Collaboration, Smart
//     et al. 2021, A&A 649, A6; VizieR "J/A+A/649/A6/table1c", ~331k stars
//     within 100 pc), Gaia EDR3 (epoch J2016.0), continuous parallaxes with
//     real per-star uncertainties, far more complete for faint nearby stars.
//
// Usage: node scripts/build-stars.mjs
//
// Data contracts: see SPEC.md ("Physics / conventions" and "Data contracts").

import { createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchGcns } from './fetch-gcns.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const CACHE_DIR = path.join(__dirname, '.cache');
const OUT_BIN_FULL = path.join(REPO_ROOT, 'public', 'data', 'stars-full.bin');
const OUT_BIN_LITE = path.join(REPO_ROOT, 'public', 'data', 'stars.bin');
const OUT_NAMES = path.join(REPO_ROOT, 'public', 'data', 'stars-names.json');

const PC_TO_LY = 3.26156;
const D2R = Math.PI / 180;

// Lite-file (client) size budget. See "5. Build the lite subset" below.
const LITE_SIZE_BUDGET_BYTES = 9 * 1024 * 1024;

// ---------------------------------------------------------------------------
// 1. Download HYG (with cache) -----------------------------------------------
// ---------------------------------------------------------------------------

const PRIMARY_URL =
  'https://raw.githubusercontent.com/astronexus/HYG-Database/main/hyg/CURRENT/hyg_v41.csv.gz';
const TREE_API_URL =
  'https://api.github.com/repos/astronexus/HYG-Database/git/trees/main?recursive=1';
const RAW_BASE = 'https://raw.githubusercontent.com/astronexus/HYG-Database/main/';

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'star-history-build-script' } });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} for ${url}`);
    err.status = res.status;
    throw err;
  }
  return res;
}

/** Find the current HYG v4.1 CSV path by walking the repo tree via the GitHub API. */
async function discoverCsvPath() {
  console.log('Primary URL 404 — inspecting repo tree via GitHub API...');
  const res = await fetchText(TREE_API_URL);
  const json = await res.json();
  const candidates = json.tree
    .filter((t) => t.type === 'blob')
    .map((t) => t.path)
    .filter((p) => /hyg.*v4\.?1.*\.csv(\.gz)?$/i.test(p) && /CURRENT/i.test(p));
  if (candidates.length === 0) {
    // Fall back to any v41 csv/csv.gz anywhere in the repo.
    const fallback = json.tree
      .filter((t) => t.type === 'blob')
      .map((t) => t.path)
      .filter((p) => /v4\.?1.*\.csv(\.gz)?$/i.test(p));
    if (fallback.length === 0) {
      throw new Error('Could not locate a HYG v4.1 CSV in the repo tree.');
    }
    candidates.push(...fallback);
  }
  // Prefer .csv.gz over plain .csv if both exist.
  candidates.sort((a, b) => (a.endsWith('.gz') ? -1 : 1) - (b.endsWith('.gz') ? -1 : 1));
  const chosen = candidates[0];
  console.log(`Discovered CSV path: ${chosen}`);
  return RAW_BASE + chosen;
}

async function downloadHygCsv() {
  mkdirSync(CACHE_DIR, { recursive: true });
  const gitignorePath = path.join(CACHE_DIR, '.gitignore');
  if (!existsSync(gitignorePath)) writeFileSync(gitignorePath, '*\n!.gitignore\n');

  const cachedCsv = path.join(CACHE_DIR, 'hygdata_v41.csv');
  const cachedUrlFile = path.join(CACHE_DIR, 'source-url.txt');
  if (existsSync(cachedCsv) && existsSync(cachedUrlFile)) {
    const url = readFileSync(cachedUrlFile, 'utf8').trim();
    console.log(`Using cached CSV at ${cachedCsv} (source: ${url})`);
    return { csvPath: cachedCsv, url };
  }

  let url = PRIMARY_URL;
  let res;
  try {
    res = await fetchText(PRIMARY_URL);
  } catch (err) {
    if (err.status !== 404) throw err;
    url = await discoverCsvPath();
    res = await fetchText(url);
  }

  console.log(`Downloading ${url} ...`);
  const isGz = url.endsWith('.gz');
  if (isGz) {
    const gunzip = createGunzip();
    const out = createWriteStream(cachedCsv);
    await pipeline(Readable.fromWeb(res.body), gunzip, out);
  } else {
    const out = createWriteStream(cachedCsv);
    await pipeline(Readable.fromWeb(res.body), out);
  }
  writeFileSync(cachedUrlFile, url + '\n');
  console.log(`Saved CSV to ${cachedCsv}`);
  return { csvPath: cachedCsv, url };
}

// ---------------------------------------------------------------------------
// 2. Robust CSV parsing (quoted fields, commas inside quotes) ---------------
// ---------------------------------------------------------------------------

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const n = text.length;
  for (let i = 0; i < n; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      if (text[i - 1] !== '\r' || field.length > 0 || row.length > 0) {
        row.push(field);
        rows.push(row);
      }
      row = [];
      field = '';
    } else if (c === '\r') {
      // skip; handled by \n
    } else {
      field += c;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// 3. Galactic coordinate rotation (J2000) -----------------------------------
// ---------------------------------------------------------------------------

const RA_NGP = 192.85948 * D2R;
const DEC_NGP = 27.12825 * D2R;
const L_NCP = 122.93192 * D2R;

/** Build the equatorial->galactic rotation matrix from the defining angles. */
function buildGalacticRotationMatrix() {
  // Column i = galactic-frame cartesian image of the i-th equatorial unit vector,
  // derived from the standard spherical conversion formula.
  function eqUnitToGal(raRad, decRad) {
    const b = Math.asin(
      Math.sin(decRad) * Math.sin(DEC_NGP) +
        Math.cos(decRad) * Math.cos(DEC_NGP) * Math.cos(raRad - RA_NGP)
    );
    const l =
      L_NCP -
      Math.atan2(
        Math.cos(decRad) * Math.sin(raRad - RA_NGP),
        Math.cos(DEC_NGP) * Math.sin(decRad) - Math.sin(DEC_NGP) * Math.cos(decRad) * Math.cos(raRad - RA_NGP)
      );
    return [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)];
  }
  const col0 = eqUnitToGal(0, 0); // ex: ra=0, dec=0
  const col1 = eqUnitToGal(Math.PI / 2, 0); // ey: ra=90deg, dec=0
  const col2 = eqUnitToGal(0, Math.PI / 2); // ez: dec=90deg (ra irrelevant)
  // Row-major matrix M such that [xg,yg,zg]^T = M * [xe,ye,ze]^T
  return [
    [col0[0], col1[0], col2[0]],
    [col0[1], col1[1], col2[1]],
    [col0[2], col1[2], col2[2]],
  ];
}

const GAL_MATRIX = buildGalacticRotationMatrix();

function eqToGalCartesian(x, y, z) {
  const m = GAL_MATRIX;
  return [
    m[0][0] * x + m[0][1] * y + m[0][2] * z,
    m[1][0] * x + m[1][1] * y + m[1][2] * z,
    m[2][0] * x + m[2][1] * y + m[2][2] * z,
  ];
}

/** RA/Dec (deg) + distance (any consistent unit) -> equatorial cartesian, then galactic. */
function raDecDistToGalactic(raDeg, decDeg, dist) {
  const ra = raDeg * D2R;
  const dec = decDeg * D2R;
  const x = dist * Math.cos(dec) * Math.cos(ra);
  const y = dist * Math.cos(dec) * Math.sin(ra);
  const z = dist * Math.sin(dec);
  return eqToGalCartesian(x, y, z);
}

function cartesianToLB(x, y, z) {
  const r = Math.hypot(x, y, z);
  const b = Math.asin(z / r) / D2R;
  let l = Math.atan2(y, x) / D2R;
  if (l < 0) l += 360;
  return { l, b };
}

function sanityCheck() {
  // Galactic centre: RA 17h45m40s, Dec -29d00m28s (J2000) -> l~=0, b~=0.
  const raGC = (17 + 45 / 60 + 40 / 3600) * 15 * D2R;
  const decGC = -(29 + 0 / 60 + 28 / 3600) * D2R;
  const [xg, yg, zg] = eqToGalCartesian(Math.cos(decGC) * Math.cos(raGC), Math.cos(decGC) * Math.sin(raGC), Math.sin(decGC));
  const gc = cartesianToLB(xg, yg, zg);
  const gcOk = Math.abs(((gc.l + 180) % 360) - 180) < 1 && Math.abs(gc.b) < 1;

  // Sirius: ra=6.752481h, dec=-16.716116 deg -> l~=227.2, b~=-8.9
  const raSir = 6.752481 * 15 * D2R;
  const decSir = -16.716116 * D2R;
  const [xs, ys, zs] = eqToGalCartesian(
    Math.cos(decSir) * Math.cos(raSir),
    Math.cos(decSir) * Math.sin(raSir),
    Math.sin(decSir)
  );
  const sir = cartesianToLB(xs, ys, zs);
  const sirOk = Math.abs(sir.l - 227.2) < 1 && Math.abs(sir.b - -8.9) < 1;

  console.log(`Sanity check — galactic centre: l=${gc.l.toFixed(3)}, b=${gc.b.toFixed(3)} (expect ~0,~0)`);
  console.log(`Sanity check — Sirius: l=${sir.l.toFixed(3)}, b=${sir.b.toFixed(3)} (expect ~227.2,~-8.9)`);
  if (!gcOk || !sirOk) {
    throw new Error('Galactic rotation sanity check failed.');
  }
}

// ---------------------------------------------------------------------------
// 4. B-V from Gaia BP-RP -----------------------------------------------------
// ---------------------------------------------------------------------------
//
// Jordi et al. 2010 (A&A 523, A48, "Gaia broad band photometry"), Table 3,
// give a synthetic-photometry polynomial fit in the *forward* direction,
// GBP-GRP as a function of Johnson (B-V):
//   GBP-GRP = 0.0981 + 1.4290*(B-V) - 0.0269*(B-V)^2 + 0.0061*(B-V)^3
// (fit to the BaSeL 3.1 spectral library at four reddening values; the
// paper's quoted residual is sigma=0.43 mag in this particular direction,
// large — B-V is one of the noisier transformations in that table). The
// paper does not tabulate the reverse direction, so we invert this cubic
// numerically (bisection; the function is monotonic increasing over the
// range of colours GCNS stars actually have). Treat the result as a rough
// colour proxy, not a photometric B-V measurement.
function gbpMinusGrpFromBV(bv) {
  return 0.0981 + 1.429 * bv - 0.0269 * bv * bv + 0.0061 * bv * bv * bv;
}

function approxBVFromBPRP(bpRp) {
  if (!Number.isFinite(bpRp)) return NaN;
  let lo = -0.5;
  let hi = 6.0;
  const fLo = gbpMinusGrpFromBV(lo);
  const fHi = gbpMinusGrpFromBV(hi);
  if (bpRp <= fLo) return lo;
  if (bpRp >= fHi) return hi;
  for (let iter = 0; iter < 60; iter++) {
    const mid = (lo + hi) / 2;
    const f = gbpMinusGrpFromBV(mid);
    if (f < bpRp) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// ---------------------------------------------------------------------------
// 5. Parse HYG -----------------------------------------------------------
// ---------------------------------------------------------------------------

async function loadHygRecords() {
  const { csvPath } = await downloadHygCsv();
  console.log(`Reading ${csvPath} ...`);
  const text = readFileSync(csvPath, 'utf8');
  const rows = parseCsv(text);
  const header = rows[0];
  const col = Object.fromEntries(header.map((h, i) => [h, i]));

  const required = [
    'id', 'hip', 'gl', 'bf', 'proper', 'dist', 'mag', 'absmag', 'spect', 'ci',
    'x', 'y', 'z', 'bayer', 'flam', 'con', 'ra', 'dec', 'pmra', 'pmdec',
  ];
  for (const c of required) {
    if (!(c in col)) throw new Error(`Expected CSV column "${c}" not found in header: ${header.join(',')}`);
  }

  // Detect an optional parallax-error column (HYG v41 CURRENT does not have one,
  // but stay robust to future revisions).
  const plxErrCol = ['e_plx', 'plx_err', 'e_parallax', 'plx_error'].find((c) => c in col);
  const plxCol = ['plx', 'parallax'].find((c) => c in col);

  console.log(`Parsed ${rows.length - 1} data rows from HYG CSV.`);
  if (plxErrCol && plxCol) {
    console.log(`Found parallax columns: ${plxCol} / ${plxErrCol} — will compute distErr from these.`);
  } else {
    console.log('No parallax-error column in HYG — distErr will be NaN for unmatched HYG stars.');
  }

  const records = [];
  let droppedSun = 0;
  let droppedBadDist = 0;

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (r.length < header.length) continue; // skip malformed/blank trailing lines
    const id = r[col.id];
    if (id === '0') {
      droppedSun++;
      continue;
    }
    const distPc = parseFloat(r[col.dist]);
    if (!Number.isFinite(distPc) || distPc <= 0 || distPc === 100000) {
      droppedBadDist++;
      continue;
    }

    const xEq = parseFloat(r[col.x]);
    const yEq = parseFloat(r[col.y]);
    const zEq = parseFloat(r[col.z]);
    const [xGalPc, yGalPc, zGalPc] = eqToGalCartesian(xEq, yEq, zEq);

    const distLy = distPc * PC_TO_LY;
    let distErrLy = NaN;
    if (plxErrCol && plxCol) {
      const plx = parseFloat(r[col[plxCol]]);
      const plxErr = parseFloat(r[col[plxErrCol]]);
      if (Number.isFinite(plx) && plx > 0 && Number.isFinite(plxErr)) {
        const distErrPc = (1000 * plxErr) / (plx * plx);
        distErrLy = distErrPc * PC_TO_LY;
      }
    }

    const mag = parseFloat(r[col.mag]);
    const absmag = parseFloat(r[col.absmag]);
    const ciRaw = r[col.ci];
    const ci = ciRaw === '' ? NaN : parseFloat(ciRaw);

    const proper = r[col.proper].trim();
    const bayer = r[col.bayer].trim();
    const flam = r[col.flam].trim();
    const gl = r[col.gl].trim();
    const hipRaw = r[col.hip].trim();
    const hip = hipRaw === '' ? null : parseInt(hipRaw, 10);
    const con = r[col.con].trim();
    const spect = r[col.spect].trim();
    const hygId = parseInt(id, 10);

    const raH = parseFloat(r[col.ra]);
    const decDeg = parseFloat(r[col.dec]);
    const pmraRaw = parseFloat(r[col.pmra]);
    const pmdecRaw = parseFloat(r[col.pmdec]);

    records.push({
      pos: [xGalPc * PC_TO_LY, yGalPc * PC_TO_LY, zGalPc * PC_TO_LY],
      dist: distLy,
      distErr: distErrLy,
      mag,
      absmag,
      ci,
      proper,
      bayer,
      flam,
      gl,
      hip,
      con,
      spect,
      hygId,
      distPc,
      raDeg: Number.isFinite(raH) ? raH * 15 : NaN,
      decDeg,
      pmTotalMasYr: Number.isFinite(pmraRaw) && Number.isFinite(pmdecRaw) ? Math.hypot(pmraRaw, pmdecRaw) : 0,
      // Filled in by the matcher; left null for stars never checked (>110 pc).
      gcnsMatch: null,
    });
  }

  console.log(`Dropped Sun rows: ${droppedSun}; dropped bad/unknown-distance rows: ${droppedBadDist}`);
  console.log(`HYG stars kept: ${records.length}`);
  return records;
}

// ---------------------------------------------------------------------------
// 6. Parse GCNS ------------------------------------------------------------
// ---------------------------------------------------------------------------

// Minimum parallax signal-to-noise (plx / e_plx) for the direct inverse-
// parallax distance estimate to be used in place of GCNS's own Bayesian
// dist50 median. Below this SNR the 1/plx estimator becomes biased (its
// error distribution is skewed by the nonlinear 1/x transform), which is
// exactly why GCNS publishes a Bayesian posterior (dist16/50/84) instead —
// see Gaia Collaboration, Smart et al. 2021, A&A 649, A6, Section 4. Above
// SNR~10 the bias is negligible (well under 1%), and in practice essentially
// every GCNS row clears this bar (GCNS is a nearby, well-measured sample).
const PARALLAX_SNR_MIN = 10;

async function loadGcnsRecords() {
  const csvPath = await fetchGcns();
  console.log(`Reading ${csvPath} ...`);
  const records = [];
  let directCount = 0;
  let fallbackCount = 0;
  const rl = createInterface({ input: createReadStream(csvPath, 'utf8'), crlfDelay: Infinity });
  let col = null;
  for await (const line of rl) {
    if (!line) continue;
    if (!col) {
      const header = line.split(',');
      col = Object.fromEntries(header.map((h, i) => [h, i]));
      continue;
    }
    const f = line.split(',');
    const gaiaId = BigInt(f[col.GaiaEDR3]);
    const raDeg = parseFloat(f[col.RA_ICRS]);
    const decDeg = parseFloat(f[col.DE_ICRS]);
    // Plx/e_Plx as served by the TAP query are full Gaia EDR3 precision
    // (typically 3-5 decimal mas), NOT rounded to the same 0.00001 kpc grid
    // as Dist16/50/84 below — see fetch-gcns.mjs. No parallax zero-point
    // offset is applied here: Gaia EDR3 has a well-known global zero point of
    // about -17 microarcsec (Lindegren et al. 2021, A&A 649, A2), i.e. Gaia
    // parallaxes read slightly low, but at GCNS's typical parallaxes (tens to
    // hundreds of mas for stars within 100 pc) a 17 uas shift is a
    // fractional effect of 1e-4 to 1e-3, far below the per-star parallax
    // error itself, so it is negligible for this pipeline.
    const plx = parseFloat(f[col.Plx]);
    const plxErr = parseFloat(f[col.e_Plx]);
    const pmRA = parseFloat(f[col.pmRA]);
    const pmDE = parseFloat(f[col.pmDE]);
    const gMagRaw = f[col.Gmag];
    const bpMagRaw = f[col.BPmag];
    const rpMagRaw = f[col.RPmag];
    // NOTE: VizieR's Dist1/Dist16/Dist50/Dist84 columns for this table are in
    // **kiloparsecs**, not parsecs (confirmed via the TAP VOTABLE column
    // metadata: unit="kpc") — a easy trap, since every other distance-like
    // column in this pipeline is in pc or ly. Convert to pc first. These
    // columns are also rounded by VizieR to 0.00001 kpc = 0.01 pc (~0.0326
    // ly), which is coarse enough to be visible as a stair-step in nearby
    // stars' distances (e.g. Proxima Centauri) — hence the direct
    // inverse-parallax estimate below, which is not subject to that rounding.
    const dist16 = parseFloat(f[col.Dist16]) * 1000;
    const dist50 = parseFloat(f[col.Dist50]) * 1000;
    const dist84 = parseFloat(f[col.Dist84]) * 1000;

    if (!Number.isFinite(dist50) || dist50 <= 0) continue; // no usable distance

    const gMag = gMagRaw === '' ? NaN : parseFloat(gMagRaw);
    const bpMag = bpMagRaw === '' ? NaN : parseFloat(bpMagRaw);
    const rpMag = rpMagRaw === '' ? NaN : parseFloat(rpMagRaw);
    const bpRp = Number.isFinite(bpMag) && Number.isFinite(rpMag) ? bpMag - rpMag : NaN;

    // Distance: prefer the direct inverse-parallax estimate d = 1000/plx
    // (pc, plx in mas) with sigma_d = 1000*sigma_plx/plx^2, whenever the
    // parallax SNR clears PARALLAX_SNR_MIN. At these fractional errors
    // (typically <1%, since GCNS is a nearby/bright sample) the simple
    // inverse-parallax estimate and GCNS's own Bayesian dist50 median agree
    // to well under the ~0.0326 ly rounding step of the published Dist50
    // column, so this is not "a different distance", just a higher-precision
    // read of the same measurement. Fall back to the Bayesian percentiles
    // (dist50, with error from (dist84-dist16)/2) for the rare row that
    // doesn't clear the SNR bar, where the 1/plx estimator's nonlinear bias
    // would matter.
    //
    // Residual quantisation: the CDS-published Plx column is itself only
    // printed to 3 decimal mas (format F9.3 per the table's ReadMe), so a
    // "step" of 0.001 mas in the source data maps to a distance step of
    // (d_pc^2/1000)*0.001 pc — negligible for a nearby star like Proxima
    // (~1.7e-6 pc at 1.3 pc) but comparable to the old ~0.0326 ly Dist50
    // rounding once d approaches GCNS's ~100 pc / 326 ly edge, where
    // parallaxes are small and that fixed-decimal step is a larger fraction
    // of the value. That is an intrinsic limit of the published catalog
    // (verified against the CDS ReadMe), not a shortfall of this fetch step,
    // and it is why distinct-distance counts near 326 ly remain far below
    // 1:1 even after this fix, while nearby stars (<100 ly) go from ~23% to
    // ~85% distinct (see verify-stars.mjs output).
    const plxSnr = Number.isFinite(plx) && plx > 0 && Number.isFinite(plxErr) && plxErr > 0 ? plx / plxErr : 0;
    let distPc;
    let distErrPc;
    if (plxSnr >= PARALLAX_SNR_MIN) {
      distPc = 1000 / plx;
      distErrPc = (1000 * plxErr) / (plx * plx);
      directCount++;
    } else {
      distPc = dist50;
      distErrPc =
        Number.isFinite(dist16) && Number.isFinite(dist84) ? (dist84 - dist16) / 2 : NaN;
      fallbackCount++;
    }

    const distLy = distPc * PC_TO_LY;
    const distErrLy = Number.isFinite(distErrPc) ? distErrPc * PC_TO_LY : NaN;

    const [xg, yg, zg] = raDecDistToGalactic(raDeg, decDeg, distLy);
    const absmag = Number.isFinite(gMag) ? gMag - 5 * Math.log10(distPc / 10) : NaN;
    const ci = approxBVFromBPRP(bpRp);

    records.push({
      gaiaId,
      raDeg,
      decDeg,
      plx,
      pmTotalMasYr: Number.isFinite(pmRA) && Number.isFinite(pmDE) ? Math.hypot(pmRA, pmDE) : 0,
      pos: [xg, yg, zg],
      dist: distLy,
      distErr: distErrLy,
      mag: gMag,
      absmag,
      ci,
      distPc,
    });
  }
  console.log(`GCNS stars parsed: ${records.length}`);
  console.log(
    `GCNS distance method: direct inverse-parallax (SNR>=${PARALLAX_SNR_MIN}) for ${directCount}, ` +
      `Bayesian dist50/percentiles fallback for ${fallbackCount}.`,
  );
  return records;
}

// ---------------------------------------------------------------------------
// 7. HYG <-> GCNS cross-match ------------------------------------------------
// ---------------------------------------------------------------------------
//
// For every HYG star within 110 pc, look for the nearest GCNS star within
// 3 arcsec (widened to allow for proper motion between the catalog epochs,
// HYG/Hipparcos J1991.25 and Gaia EDR3 J2016.0 — a ~24.75 year gap, rounded
// to 25 in the widening term below) whose parallax agrees with the HYG
// nominal parallax (1000/dist_pc) to within 20%.

const MATCH_RADIUS_BASE_ARCSEC = 3;
const MATCH_EPOCH_GAP_YEARS = 25;
const MATCH_PLX_TOLERANCE = 0.2;
const DEC_BIN_DEG = 0.5;

function haversineDeg(ra1, dec1, ra2, dec2) {
  const r1 = dec1 * D2R;
  const r2 = dec2 * D2R;
  const dRa = (ra2 - ra1) * D2R;
  const dDec = r2 - r1;
  const a = Math.sin(dDec / 2) ** 2 + Math.cos(r1) * Math.cos(r2) * Math.sin(dRa / 2) ** 2;
  return (2 * Math.asin(Math.min(1, Math.sqrt(a)))) / D2R;
}

/** Bucket GCNS stars by declination band for cheap radius queries. */
function buildDecBins(gcnsRecords) {
  const bins = new Map();
  gcnsRecords.forEach((rec, idx) => {
    const bin = Math.floor((rec.decDeg + 90) / DEC_BIN_DEG);
    let arr = bins.get(bin);
    if (!arr) {
      arr = [];
      bins.set(bin, arr);
    }
    arr.push(idx);
  });
  return bins;
}

/**
 * Nearest GCNS candidate to (raDeg,decDeg) within radiusDeg whose parallax
 * agrees with plxHyg to within MATCH_PLX_TOLERANCE, excluding indices
 * already claimed. Returns { idx, sepDeg } or null.
 */
function findBestMatch(gcnsRecords, decBins, raDeg, decDeg, radiusDeg, plxHyg, claimed) {
  const decLo = Math.floor((decDeg - radiusDeg + 90) / DEC_BIN_DEG);
  const decHi = Math.floor((decDeg + radiusDeg + 90) / DEC_BIN_DEG);
  const cosDec = Math.max(Math.cos(decDeg * D2R), 0.02);
  const raSpan = Math.min(180, radiusDeg / cosDec);

  let best = null;
  for (let bin = decLo; bin <= decHi; bin++) {
    const arr = decBins.get(bin);
    if (!arr) continue;
    for (const idx of arr) {
      if (claimed.has(idx)) continue;
      const cand = gcnsRecords[idx];
      let dRa = Math.abs(cand.raDeg - raDeg);
      if (dRa > 180) dRa = 360 - dRa;
      if (dRa > raSpan) continue;
      if (Math.abs(cand.decDeg - decDeg) > radiusDeg) continue;
      const sep = haversineDeg(raDeg, decDeg, cand.raDeg, cand.decDeg);
      if (sep > radiusDeg) continue;
      if (!Number.isFinite(cand.plx) || cand.plx <= 0) continue;
      const denom = Math.max(plxHyg, cand.plx);
      if (Math.abs(plxHyg - cand.plx) > MATCH_PLX_TOLERANCE * denom) continue;
      if (!best || sep < best.sepDeg) best = { idx, sepDeg: sep };
    }
  }
  return best;
}

function crossMatch(hygRecords, gcnsRecords) {
  const decBins = buildDecBins(gcnsRecords);
  const claimed = new Set();
  let candidateCount = 0;
  let matchCount = 0;

  for (const hyg of hygRecords) {
    if (hyg.distPc > 110) continue;
    if (!Number.isFinite(hyg.raDeg) || !Number.isFinite(hyg.decDeg)) continue;
    candidateCount++;

    const radiusDeg = (MATCH_RADIUS_BASE_ARCSEC + (MATCH_EPOCH_GAP_YEARS * hyg.pmTotalMasYr) / 1000) / 3600;
    const plxHyg = 1000 / hyg.distPc;

    const match = findBestMatch(gcnsRecords, decBins, hyg.raDeg, hyg.decDeg, radiusDeg, plxHyg, claimed);
    if (match) {
      claimed.add(match.idx);
      hyg.gcnsMatch = gcnsRecords[match.idx];
      matchCount++;
    }
  }

  console.log(`Cross-match candidates (HYG stars within 110 pc): ${candidateCount}`);
  console.log(`Cross-match matches: ${matchCount} (${((100 * matchCount) / candidateCount).toFixed(1)}% of candidates)`);
  return { claimed, matchCount, candidateCount };
}

// ---------------------------------------------------------------------------
// 8. Merge into unified star records -----------------------------------------
// ---------------------------------------------------------------------------

const SRC_HYG = 0;
const SRC_GCNS = 1;
const SRC_MERGED = 2;

function buildUnifiedRecords(hygRecords, gcnsRecords, claimed) {
  const unified = [];

  for (const hyg of hygRecords) {
    if (hyg.gcnsMatch) {
      const g = hyg.gcnsMatch;
      unified.push({
        pos: g.pos,
        dist: g.dist,
        distErr: g.distErr,
        mag: hyg.mag,
        absmag: hyg.absmag,
        ci: hyg.ci,
        proper: hyg.proper,
        bayer: hyg.bayer,
        flam: hyg.flam,
        gl: hyg.gl,
        hip: hyg.hip,
        con: hyg.con,
        spect: hyg.spect,
        hygId: hyg.hygId,
        gaiaId: g.gaiaId,
        src: SRC_MERGED,
      });
    } else {
      unified.push({
        pos: hyg.pos,
        dist: hyg.dist,
        distErr: hyg.distErr,
        mag: hyg.mag,
        absmag: hyg.absmag,
        ci: hyg.ci,
        proper: hyg.proper,
        bayer: hyg.bayer,
        flam: hyg.flam,
        gl: hyg.gl,
        hip: hyg.hip,
        con: hyg.con,
        spect: hyg.spect,
        hygId: hyg.hygId,
        gaiaId: 0n,
        src: SRC_HYG,
      });
    }
  }

  gcnsRecords.forEach((g, idx) => {
    if (claimed.has(idx)) return;
    unified.push({
      pos: g.pos,
      dist: g.dist,
      distErr: g.distErr,
      mag: g.mag,
      absmag: g.absmag,
      ci: g.ci,
      proper: '',
      bayer: '',
      flam: '',
      gl: '',
      hip: null,
      con: '',
      spect: '',
      hygId: null,
      gaiaId: g.gaiaId,
      src: SRC_GCNS,
    });
  });

  unified.sort((a, b) => a.dist - b.dist);
  return unified;
}

// ---------------------------------------------------------------------------
// 9. Binary serialization ----------------------------------------------------
// ---------------------------------------------------------------------------

const BIN_VERSION = 3;

/**
 * Serialize a (sorted) subset of unified records to the version-3 stars.bin
 * layout. `nameIdxOf` maps a record to its index into the *shared* named[]
 * array (or -1) — the same named[] array (and the same indices) is used by
 * both the full and lite files, so stars-names.json never needs to know
 * which file a given index belongs to.
 */
function serializeStarsBin(records, nameIdxOf) {
  const N = records.length;
  const pos = new Float32Array(3 * N);
  const dist = new Float32Array(N);
  const distErr = new Float32Array(N);
  const mag = new Float32Array(N);
  const absmag = new Float32Array(N);
  const ci = new Float32Array(N);
  const nameIdxArr = new Int32Array(N);
  const hygIdArr = new Int32Array(N);
  const hipArr = new Int32Array(N);
  const gaiaIdArr = new BigInt64Array(N);
  const srcArr = new Uint8Array(N);

  records.forEach((rec, i) => {
    pos[3 * i] = rec.pos[0];
    pos[3 * i + 1] = rec.pos[1];
    pos[3 * i + 2] = rec.pos[2];
    dist[i] = rec.dist;
    distErr[i] = rec.distErr;
    mag[i] = rec.mag;
    absmag[i] = rec.absmag;
    ci[i] = rec.ci;
    nameIdxArr[i] = nameIdxOf(rec);
    hygIdArr[i] = Number.isFinite(rec.hygId) && rec.hygId !== null ? rec.hygId : -1;
    hipArr[i] = rec.hip !== null && Number.isFinite(rec.hip) ? rec.hip : -1;
    gaiaIdArr[i] = rec.gaiaId ?? 0n;
    srcArr[i] = rec.src;
  });

  const headerBuf = Buffer.alloc(12);
  headerBuf.write('STAR', 0, 'ascii');
  headerBuf.writeUInt32LE(BIN_VERSION, 4);
  headerBuf.writeUInt32LE(N, 8);

  const srcBuf = Buffer.from(srcArr.buffer, srcArr.byteOffset, srcArr.byteLength);
  const padLen = (4 - (srcBuf.length % 4)) % 4;
  const padBuf = Buffer.alloc(padLen);

  return Buffer.concat([
    headerBuf,
    Buffer.from(pos.buffer, pos.byteOffset, pos.byteLength),
    Buffer.from(dist.buffer, dist.byteOffset, dist.byteLength),
    Buffer.from(distErr.buffer, distErr.byteOffset, distErr.byteLength),
    Buffer.from(mag.buffer, mag.byteOffset, mag.byteLength),
    Buffer.from(absmag.buffer, absmag.byteOffset, absmag.byteLength),
    Buffer.from(ci.buffer, ci.byteOffset, ci.byteLength),
    Buffer.from(nameIdxArr.buffer, nameIdxArr.byteOffset, nameIdxArr.byteLength),
    Buffer.from(hygIdArr.buffer, hygIdArr.byteOffset, hygIdArr.byteLength),
    Buffer.from(hipArr.buffer, hipArr.byteOffset, hipArr.byteLength),
    Buffer.from(gaiaIdArr.buffer, gaiaIdArr.byteOffset, gaiaIdArr.byteLength),
    srcBuf,
    padBuf,
  ]);
}

/** Bytes a lite file of N records (mixed src) would take, for the size-budget search. */
function estimateBytes(n) {
  // pos(3)+dist+distErr+mag+absmag+ci = 8 float32 fields; nameIdx+hygId+hip = 3 int32
  // fields; gaiaId = 1 int64 field; src = 1 uint8 field.
  const perRecord = 8 * 4 + 3 * 4 + 8 + 1;
  return 12 + n * perRecord; // ignores the <=3-byte end padding, negligible at this scale
}

// ---------------------------------------------------------------------------
// 10. Main build --------------------------------------------------------
// ---------------------------------------------------------------------------

async function main() {
  sanityCheck();

  const hygRecords = await loadHygRecords();
  const gcnsRecords = await loadGcnsRecords();

  const { claimed, matchCount, candidateCount } = crossMatch(hygRecords, gcnsRecords);

  const unified = buildUnifiedRecords(hygRecords, gcnsRecords, claimed);
  console.log(`Unified (full) star count: ${unified.length}`);

  // ---- Shared named[] list, indices independent of which file (full/lite)
  // a star ends up in. Only HYG-derived records (src HYG or MERGED) ever
  // carry a name/Bayer/Flamsteed/Gliese designation.
  const named = [];
  const namedIndexOf = new Map(); // record -> index into named[]
  unified.forEach((rec, i) => {
    const hasName = rec.proper || rec.bayer || rec.flam || rec.gl;
    if (!hasName) return;
    // `i` here is descriptive metadata only (this star's position in the
    // full sorted array at build time) — runtime lookups always index
    // named[] directly via nameIdx, never search for a matching `.i`.
    const entry = { i };
    if (rec.proper) entry.name = rec.proper;
    if (rec.bayer) entry.bayer = rec.bayer;
    if (rec.flam) entry.flam = rec.flam;
    if (rec.hip !== null && Number.isFinite(rec.hip)) entry.hip = rec.hip;
    if (rec.gl) entry.gl = rec.gl;
    if (rec.con) entry.con = rec.con;
    if (rec.spect) entry.spect = rec.spect;
    namedIndexOf.set(rec, named.length);
    named.push(entry);
  });
  console.log(`Named stars: ${named.length}`);

  const nameIdxOf = (rec) => namedIndexOf.get(rec) ?? -1;

  // ---- Full file: everything. ----
  const fullBuf = serializeStarsBin(unified, nameIdxOf);
  mkdirSync(path.dirname(OUT_BIN_FULL), { recursive: true });
  writeFileSync(OUT_BIN_FULL, fullBuf);
  console.log(`Wrote ${OUT_BIN_FULL} (${fullBuf.length} bytes, N=${unified.length})`);

  // ---- Lite file: all HYG-derived stars (src HYG or MERGED) plus GCNS-only
  // stars brighter than a magnitude cutoff, chosen so the file stays under
  // the size budget. `unified` is already sorted by distance, and any
  // subset of it stays sorted, so no re-sort is needed. ----
  const hygDerived = unified.filter((r) => r.src !== SRC_GCNS);
  const gcnsOnlySortedByMag = unified.filter((r) => r.src === SRC_GCNS).sort((a, b) => a.mag - b.mag);

  let gCutoff = 13.0;
  let liteN = hygDerived.length + gcnsOnlySortedByMag.filter((r) => r.mag <= gCutoff).length;
  while (estimateBytes(liteN) > LITE_SIZE_BUDGET_BYTES && gCutoff > 8) {
    gCutoff -= 0.1;
    liteN = hygDerived.length + gcnsOnlySortedByMag.filter((r) => r.mag <= gCutoff).length;
  }
  gCutoff = Math.round(gCutoff * 10) / 10;
  console.log(`Lite file G-magnitude cutoff for GCNS-only stars: G <= ${gCutoff.toFixed(1)}`);

  const liteSet = new Set(hygDerived);
  for (const r of gcnsOnlySortedByMag) {
    if (r.mag <= gCutoff) liteSet.add(r);
  }
  const liteRecords = unified.filter((r) => liteSet.has(r));
  console.log(`Lite star count: ${liteRecords.length}`);

  const liteBuf = serializeStarsBin(liteRecords, nameIdxOf);
  writeFileSync(OUT_BIN_LITE, liteBuf);
  console.log(`Wrote ${OUT_BIN_LITE} (${liteBuf.length} bytes, N=${liteRecords.length})`);
  if (liteBuf.length > LITE_SIZE_BUDGET_BYTES) {
    console.warn(
      `WARNING: lite file is ${(liteBuf.length / 1024 / 1024).toFixed(2)} MB, over the ~9 MB budget even at G<=${gCutoff.toFixed(1)}.`,
    );
  }

  // ---- Write stars-names.json (shared by both files) ----
  const namesJson = {
    count: named.length,
    source:
      'HYG v4.1 (astronexus, CC BY-SA 4.0) merged with GCNS (Gaia Collaboration, Smart et al. 2021, ' +
      'A&A 649, A6; Gaia DR3/EDR3, ESA, CC BY-SA 3.0 IGO)',
    built: new Date().toISOString().slice(0, 10),
    named,
  };
  writeFileSync(OUT_NAMES, JSON.stringify(namesJson));
  console.log(`Wrote ${OUT_NAMES} (${named.length} named entries)`);

  // ---- Summary ----
  const distinctDistances = new Set(Array.from(unified, (r) => Math.fround(r.dist))).size;
  const finiteDistErr = unified.filter((r) => Number.isFinite(r.distErr)).length;
  console.log('\n--- Summary ---');
  console.log(`HYG stars: ${hygRecords.length}`);
  console.log(`GCNS stars: ${gcnsRecords.length}`);
  console.log(`Cross-match candidates (HYG within 110 pc): ${candidateCount}`);
  console.log(`Cross-match matches: ${matchCount} (${((100 * matchCount) / candidateCount).toFixed(1)}% of candidates)`);
  console.log(`Full file: N=${unified.length}, ${(fullBuf.length / 1024 / 1024).toFixed(2)} MB`);
  console.log(`Lite file: N=${liteRecords.length}, ${(liteBuf.length / 1024 / 1024).toFixed(2)} MB, G<=${gCutoff.toFixed(1)}`);
  console.log(`Distinct distance values (full file, float32-rounded): ${distinctDistances}`);
  console.log(`Fraction with finite distErr: ${((100 * finiteDistErr) / unified.length).toFixed(1)}%`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
