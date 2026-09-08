#!/usr/bin/env node
// Reads back public/data/stars-full.bin, public/data/stars.bin, and
// stars-names.json and sanity-checks them against the SPEC.md data contract
// (version 3: HYG v4.1 merged with GCNS).
//
// Usage: node scripts/verify-stars.mjs

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const BIN_PATH_FULL = path.join(REPO_ROOT, 'public', 'data', 'stars-full.bin');
const BIN_PATH_LITE = path.join(REPO_ROOT, 'public', 'data', 'stars.bin');
const NAMES_PATH = path.join(REPO_ROOT, 'public', 'data', 'stars-names.json');

const SRC_HYG = 0;
const SRC_GCNS = 1;
const SRC_MERGED = 2;
const SRC_LABEL = { [SRC_HYG]: 'HYG', [SRC_GCNS]: 'GCNS', [SRC_MERGED]: 'merged' };

let anyFail = false;
function fail(msg) {
  console.error(`FAIL: ${msg}`);
  anyFail = true;
}

function readBin(binPath) {
  const buf = readFileSync(binPath);
  const magic = buf.toString('ascii', 0, 4);
  const version = buf.readUInt32LE(4);
  const N = buf.readUInt32LE(8);

  let off = 12;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  function readF32Array(n) {
    const arr = new Float32Array(n);
    for (let i = 0; i < n; i++) arr[i] = dv.getFloat32(off + i * 4, true);
    off += n * 4;
    return arr;
  }
  function readI32Array(n) {
    const arr = new Int32Array(n);
    for (let i = 0; i < n; i++) arr[i] = dv.getInt32(off + i * 4, true);
    off += n * 4;
    return arr;
  }
  function readBigI64Array(n) {
    const arr = new BigInt64Array(n);
    for (let i = 0; i < n; i++) arr[i] = dv.getBigInt64(off + i * 8, true);
    off += n * 8;
    return arr;
  }
  function readU8Array(n) {
    const arr = new Uint8Array(n);
    for (let i = 0; i < n; i++) arr[i] = dv.getUint8(off + i);
    off += n;
    return arr;
  }

  const pos = readF32Array(3 * N);
  const dist = readF32Array(N);
  const distErr = readF32Array(N);
  const mag = readF32Array(N);
  const absmag = readF32Array(N);
  const ci = readF32Array(N);
  const nameIdx = readI32Array(N);
  const hygId = readI32Array(N);
  const hip = readI32Array(N);
  const gaiaId = readBigI64Array(N);
  const src = readU8Array(N);
  const dataEnd = off;
  const padLen = buf.length - dataEnd;

  return { buf, magic, version, N, pos, dist, distErr, mag, absmag, ci, nameIdx, hygId, hip, gaiaId, src, dataEnd, padLen };
}

function expectedSizeFor(N) {
  const perRecord = (3 + 1 + 1 + 1 + 1 + 1) * 4 + 3 * 4 + 8 + 1; // pos+dist+distErr+mag+absmag+ci, nameIdx+hygId+hip, gaiaId, src
  const raw = 12 + N * perRecord;
  const pad = (4 - (raw % 4)) % 4;
  return raw + pad;
}

function displayName(cat, namedByIdx, i) {
  const idx = cat.nameIdx[i];
  const e = idx >= 0 ? namedByIdx.get(idx) : undefined;
  if (e) {
    if (e.name) return e.name;
    const con = e.con ? ` ${e.con}` : '';
    if (e.bayer) return `${e.bayer}${con}`;
    if (e.flam) return `${e.flam}${con}`;
    if (e.gl) return e.gl;
  }
  if (cat.hip[i] !== -1) return `HIP ${cat.hip[i]}`;
  if (cat.gaiaId[i] !== 0n) return `Gaia DR3 ${cat.gaiaId[i]}`;
  return `HYG ${cat.hygId[i]}`;
}

function countWithin(dist, ly) {
  let lo = 0,
    hi = dist.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (dist[mid] <= ly) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function verifyFile(label, binPath, named, namedByIdx) {
  console.log(`\n=== ${label}: ${binPath} ===`);
  const cat = readBin(binPath);
  console.log(`Size: ${cat.buf.length} bytes`);
  if (cat.magic !== 'STAR') fail(`${label}: bad magic header: "${cat.magic}"`);
  else console.log(`Header magic: "${cat.magic}" (ok)`);

  console.log(`Version: ${cat.version}`);
  console.log(`N: ${cat.N}`);
  if (cat.version !== 3) fail(`${label}: unexpected version ${cat.version}, expected 3`);

  const expectedSize = expectedSizeFor(cat.N);
  if (cat.buf.length !== expectedSize) {
    fail(`${label}: file size ${cat.buf.length} != expected ${expectedSize} for N=${cat.N}`);
  } else {
    console.log(`File size matches expected v3 layout for N=${cat.N}: ${expectedSize} bytes (ok)`);
  }
  if (cat.padLen < 0 || cat.padLen > 3) fail(`${label}: trailing padding ${cat.padLen} bytes, expected 0-3`);

  // Monotonic distance check.
  let monotonic = true;
  for (let i = 1; i < cat.N; i++) {
    if (cat.dist[i] < cat.dist[i - 1]) {
      monotonic = false;
      console.error(`  distance not ascending at index ${i}: ${cat.dist[i - 1]} -> ${cat.dist[i]}`);
      break;
    }
  }
  if (monotonic) console.log('Distances are monotonically ascending (ok)');
  else fail(`${label}: distances are not monotonically ascending`);

  // src distribution + basic invariants.
  const srcCounts = { [SRC_HYG]: 0, [SRC_GCNS]: 0, [SRC_MERGED]: 0 };
  let hygIdPresentCount = 0;
  let gaiaIdPresentCount = 0;
  for (let i = 0; i < cat.N; i++) {
    const s = cat.src[i];
    if (!(s in srcCounts)) fail(`${label}: unexpected src value ${s} at index ${i}`);
    else srcCounts[s]++;
    if (cat.hygId[i] !== -1) hygIdPresentCount++;
    if (cat.gaiaId[i] !== 0n) gaiaIdPresentCount++;
    if (s === SRC_HYG && cat.gaiaId[i] !== 0n) fail(`${label}: src=HYG but gaiaId != 0 at index ${i}`);
    if (s === SRC_GCNS && cat.hygId[i] !== -1) fail(`${label}: src=GCNS but hygId != -1 at index ${i}`);
    if ((s === SRC_GCNS || s === SRC_MERGED) && cat.gaiaId[i] === 0n) {
      fail(`${label}: src=${SRC_LABEL[s]} but gaiaId == 0 at index ${i}`);
    }
  }
  console.log(
    `src distribution: HYG=${srcCounts[SRC_HYG]}, GCNS=${srcCounts[SRC_GCNS]}, merged=${srcCounts[SRC_MERGED]} ` +
      `(hygId present on ${hygIdPresentCount}, gaiaId present on ${gaiaIdPresentCount})`,
  );

  console.log('\nNearest 10 stars:');
  for (let i = 0; i < Math.min(10, cat.N); i++) {
    const name = displayName(cat, namedByIdx, i);
    const de = Number.isFinite(cat.distErr[i]) ? cat.distErr[i].toFixed(5) : 'NaN';
    console.log(
      `  ${i.toString().padStart(2)}  ${name.padEnd(24)} dist=${cat.dist[i].toFixed(4)} ly  ±${de}  mag=${cat.mag[i].toFixed(2)}  ci=${Number.isFinite(cat.ci[i]) ? cat.ci[i].toFixed(3) : 'NaN'}  src=${SRC_LABEL[cat.src[i]]}`,
    );
  }

  // Proxima Centauri: should now be a Gaia-based (merged) distance, ~4.2465 ly
  // with a small nonzero error (GCNS's dist16/dist50/dist84 columns are only
  // published to 5 decimal kpc places, so the derived distErr for very near
  // stars is coarse — a few hundredths of a ly — not photon-noise precise).
  let proximaIdx = -1;
  for (const e of named) {
    if (e.name === 'Proxima Centauri') {
      proximaIdx = cat.nameIdx.indexOf(named.indexOf(e));
      break;
    }
  }
  if (proximaIdx === -1) {
    fail(`${label}: Proxima Centauri not found`);
  } else {
    const d = cat.dist[proximaIdx];
    const de = cat.distErr[proximaIdx];
    console.log(
      `\nProxima Centauri (index ${proximaIdx}): dist=${d.toFixed(4)} ly ± ${Number.isFinite(de) ? de.toFixed(4) : 'NaN'} ly, src=${SRC_LABEL[cat.src[proximaIdx]]}`,
    );
    console.log('  expected: ~4.2465 ly, small nonzero error, src=merged');
    if (Math.abs(d - 4.2465) > 0.05) fail(`${label}: Proxima distance ${d} far from expected ~4.2465 ly`);
    if (cat.src[proximaIdx] !== SRC_MERGED) fail(`${label}: Proxima src is not "merged"`);
  }

  console.log('\nCounts within radius:');
  console.log(`  <= 100 ly:    ${countWithin(cat.dist, 100)}`);
  console.log(`  <= 326 ly:    ${countWithin(cat.dist, 326)} (100 pc — GCNS's nominal completeness edge)`);
  console.log(`  <= 1,000 ly:  ${countWithin(cat.dist, 1000)}`);
  console.log(`  <= 10,000 ly: ${countWithin(cat.dist, 10000)}`);

  const distinctDistances = new Set(cat.dist).size;
  const finiteDistErrCount = Array.from(cat.distErr).filter((x) => Number.isFinite(x)).length;
  console.log(`\nDistinct distance values: ${distinctDistances} (of ${cat.N})`);
  console.log(`Fraction with finite distErr: ${((100 * finiteDistErrCount) / cat.N).toFixed(1)}%`);

  // Same stat, restricted to GCNS/merged stars (the ones whose distance now
  // comes from the direct inverse-parallax estimate, d=1000/plx, rather than
  // GCNS's own dist50 median, which VizieR rounds to 0.00001 kpc = 0.01 pc
  // ~ 0.0326 ly — see build-stars.mjs). This ratio should be close to 1 for
  // nearby stars, since a 0.001-mas step in the *published* Plx column (the
  // catalog's real printed precision, per the CDS ReadMe: format F9.3) maps
  // to a distance step that grows as d^2, so it is negligible for stars like
  // Proxima but becomes comparable to the old 0.0326 ly floor only near
  // GCNS's ~100 pc / 326 ly completeness edge — an intrinsic limit of the
  // published catalog, not a fetch/precision bug in this pipeline.
  const gcnsOrMergedDistances = new Set();
  let gcnsOrMergedCount = 0;
  for (let i = 0; i < cat.N; i++) {
    if (cat.src[i] === SRC_GCNS || cat.src[i] === SRC_MERGED) {
      gcnsOrMergedDistances.add(cat.dist[i]);
      gcnsOrMergedCount++;
    }
  }
  console.log(
    `Distinct distance values among GCNS/merged stars: ${gcnsOrMergedDistances.size} (of ${gcnsOrMergedCount}, ` +
      `${((100 * gcnsOrMergedDistances.size) / gcnsOrMergedCount).toFixed(1)}%)`,
  );
  const gcnsOrMergedNear = { distinct: new Set(), count: 0 };
  for (let i = 0; i < cat.N; i++) {
    if ((cat.src[i] === SRC_GCNS || cat.src[i] === SRC_MERGED) && cat.dist[i] < 100) {
      gcnsOrMergedNear.distinct.add(cat.dist[i]);
      gcnsOrMergedNear.count++;
    }
  }
  console.log(
    `  ...restricted to < 100 ly: ${gcnsOrMergedNear.distinct.size} (of ${gcnsOrMergedNear.count}, ` +
      `${((100 * gcnsOrMergedNear.distinct.size) / gcnsOrMergedNear.count).toFixed(1)}%)`,
  );

  // Same stat, restricted to HYG-only stars (the ones still subject to the
  // 0.01 mas parallax quantisation described on /about).
  const hygOnlyDistances = new Set();
  for (let i = 0; i < cat.N; i++) if (cat.src[i] === SRC_HYG) hygOnlyDistances.add(cat.dist[i]);
  console.log(`Distinct distance values among HYG-only stars: ${hygOnlyDistances.size} (of ${srcCounts[SRC_HYG]})`);

  console.log('\nFive sample GCNS-only display names (no HYG name/HIP — "Gaia DR3 <id>" fallback):');
  let shown = 0;
  for (let i = 0; i < cat.N && shown < 5; i++) {
    if (cat.src[i] === SRC_GCNS) {
      console.log(`  index ${i}: dist=${cat.dist[i].toFixed(4)} ly  mag=${cat.mag[i].toFixed(2)}  -> "${displayName(cat, namedByIdx, i)}"`);
      shown++;
    }
  }
  if (shown === 0) console.log('  (none found)');

  // Find Sirius and report l,b computed back from galactic cartesian pos.
  let siriusIdx = -1;
  for (const e of named) {
    if (e.name === 'Sirius') {
      siriusIdx = cat.nameIdx.indexOf(named.indexOf(e));
      break;
    }
  }
  if (siriusIdx === -1) {
    fail(`${label}: Sirius not found in named[] (name field "Sirius")`);
  } else {
    const x = cat.pos[3 * siriusIdx];
    const y = cat.pos[3 * siriusIdx + 1];
    const z = cat.pos[3 * siriusIdx + 2];
    const r = Math.hypot(x, y, z);
    const b = (Math.asin(z / r) * 180) / Math.PI;
    let l = (Math.atan2(y, x) * 180) / Math.PI;
    if (l < 0) l += 360;
    console.log(`\nSirius (index ${siriusIdx}): dist=${cat.dist[siriusIdx].toFixed(4)} ly, l=${l.toFixed(3)} deg, b=${b.toFixed(3)} deg, src=${SRC_LABEL[cat.src[siriusIdx]]}`);
    console.log('  expected: l ~ 227.2, b ~ -8.9');
    if (Math.abs(l - 227.2) > 1 || Math.abs(b - -8.9) > 1) {
      fail(`${label}: Sirius galactic l,b out of expected tolerance`);
    }
  }

  return cat;
}

function main() {
  const namesJson = JSON.parse(readFileSync(NAMES_PATH, 'utf8'));
  const named = namesJson.named;
  console.log(`stars-names.json: count=${namesJson.count}, named.length=${named.length}, source="${namesJson.source}", built=${namesJson.built}`);
  // named[] indices are shared between files (see stars.ts doc comment) — the
  // lookup is by array position, `.i` is descriptive metadata only.
  const namedByIdx = new Map(named.map((e, i) => [i, e]));

  const full = verifyFile('FULL', BIN_PATH_FULL, named, namedByIdx);
  const lite = verifyFile('LITE', BIN_PATH_LITE, named, namedByIdx);

  console.log('\n=== Cross-file checks ===');
  if (lite.N > full.N) fail('lite file has more stars than the full file');
  console.log(`Full N=${full.N}, Lite N=${lite.N} (${((100 * lite.N) / full.N).toFixed(1)}% of full)`);
  console.log(`Lite file size: ${(lite.buf.length / 1024 / 1024).toFixed(2)} MB (budget ~9 MB)`);
  if (lite.buf.length > 9.5 * 1024 * 1024) fail('lite file is more than 9.5 MB — over budget');

  // Every HYG-derived star (src HYG or merged) in the full file must also be
  // present in the lite file (by hygId), since the lite file is defined as
  // "all HYG stars plus bright GCNS-only stars".
  const liteHygIds = new Set();
  for (let i = 0; i < lite.N; i++) if (lite.hygId[i] !== -1) liteHygIds.add(lite.hygId[i]);
  let missingHyg = 0;
  for (let i = 0; i < full.N; i++) {
    if (full.hygId[i] !== -1 && !liteHygIds.has(full.hygId[i])) missingHyg++;
  }
  if (missingHyg > 0) fail(`${missingHyg} HYG-derived stars from the full file are missing from the lite file`);
  else console.log('Every HYG-derived star in the full file is present in the lite file (ok)');

  if (anyFail) {
    console.error('\nVerification FAILED — see FAIL lines above.');
    process.exitCode = 1;
  } else {
    console.log('\nVerification PASSED.');
  }
}

main();
