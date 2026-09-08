#!/usr/bin/env node
// Downloads the Gaia Catalogue of Nearby Stars (GCNS; Gaia Collaboration,
// Smart et al. 2021, A&A 649, A6) main "confirmed member" table
// (VizieR "J/A+A/649/A6/table1c", ~331k rows) via the VizieR TAP sync
// endpoint, as CSV. Falls back to the VizieR ASCII (asu-tsv) interface if
// TAP is unreachable. Streams the HTTP response straight to a cache file
// on disk (never buffers the whole ~40 MB body in memory).
//
// Usage: node scripts/fetch-gcns.mjs
//
// Output: scripts/.cache/gcns.csv (cached; re-run is a no-op if present).

import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { createWriteStream, existsSync, mkdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = path.join(__dirname, '.cache');
export const GCNS_CACHE_CSV = path.join(CACHE_DIR, 'gcns.csv');

const TAP_SYNC_URL = 'https://tapvizier.cds.unistra.fr/TAPVizieR/tap/sync';
// VizieR quotes table names containing "/" for ADQL FROM clauses; the columns
// below are the ones this pipeline needs: Gaia EDR3 source id, ICRS position,
// parallax + error, proper motion (for the HYG cross-match search radius),
// Gaia G/BP/RP photometry, and the Bayesian distance percentiles. NOTE: VizieR
// serves Dist16/Dist50/Dist84 for this table in **kiloparsecs**, not parsecs
// (confirmed via the TAP VOTABLE column metadata) — build-stars.mjs converts.
//
// Parallax precision: the CDS ReadMe for J/A+A/649/A6 (byte-by-byte
// description of table1c.dat) declares Plx as format F9.3 (3 decimal mas)
// and e_Plx as F7.5 (5 decimal mas) — this is the catalog's actual published
// precision, not something this fetch step rounds down further. RA_ICRS and
// DE_ICRS are already requested here and come back at full TAP precision
// (many decimal degrees), so no re-fetch of those is needed either.
// build-stars.mjs uses Plx/e_Plx directly (d = 1000/plx) rather than the
// coarser, pre-rounded Dist50 column wherever the parallax SNR allows it.
const GCNS_TABLE = 'J/A+A/649/A6/table1c';
const COLUMNS = [
  'GaiaEDR3',
  'RA_ICRS',
  'DE_ICRS',
  'Plx',
  'e_Plx',
  'pmRA',
  'pmDE',
  'Gmag',
  'BPmag',
  'RPmag',
  'Dist16',
  'Dist50',
  'Dist84',
];
// Expected row count is ~331k (Gaia Collaboration, Smart et al. 2021); used
// only as a sanity check, not a hard requirement.
const EXPECTED_ROWS_APPROX = 331312;
// The service does not fix a MAXREC ceiling low enough to matter for this
// table, but we ask for headroom above the expected row count anyway so a
// silent truncation (VOTABLE OVERFLOW) would be obvious from the row count.
const MAXREC = 400000;

async function fetchOk(url, opts) {
  const res = await fetch(url, opts);
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} for ${url}`);
    err.status = res.status;
    throw err;
  }
  return res;
}

function tapQuery(query, extraParams = {}) {
  const params = new URLSearchParams({
    REQUEST: 'doQuery',
    LANG: 'ADQL',
    FORMAT: 'csv',
    QUERY: query,
    ...extraParams,
  });
  return `${TAP_SYNC_URL}?${params.toString()}`;
}

/** Quote a comma-separated column list for ADQL (VizieR mixes upper/lower-case
 * duplicate columns, e.g. Gmag vs gmag, so every identifier must be quoted). */
function quotedColumnList(cols) {
  return cols.map((c) => `"${c}"`).join(',');
}

/**
 * Step 1 of the spec: inspect the table's real column list with a
 * `SELECT TOP 1 *` before trusting the hard-coded COLUMNS list above. Logs
 * the discovered columns and throws if any expected column is missing (the
 * schema changed, or the table name is wrong).
 */
async function inspectColumns() {
  const query = `SELECT TOP 1 * FROM "${GCNS_TABLE}"`;
  console.log(`Inspecting columns: ${query}`);
  const res = await fetchOk(tapQuery(query), { headers: { 'user-agent': 'star-history-build-script' } });
  const text = await res.text();
  if (text.trimStart().startsWith('<?xml')) {
    throw new Error(`TAP returned an error document instead of CSV for column inspection:\n${text.slice(0, 500)}`);
  }
  const header = text.split('\n')[0].trim().split(',');
  console.log(`Discovered ${header.length} columns: ${header.join(', ')}`);
  const missing = COLUMNS.filter((c) => !header.includes(c));
  if (missing.length > 0) {
    throw new Error(
      `GCNS table "${GCNS_TABLE}" is missing expected column(s): ${missing.join(', ')}. ` +
        `Update scripts/fetch-gcns.mjs COLUMNS to match the real schema (see header above).`,
    );
  }
  return header;
}

/** Stream the full column-limited query result straight to disk. */
async function downloadViaTap() {
  await inspectColumns();
  const query = `SELECT ${quotedColumnList(COLUMNS)} FROM "${GCNS_TABLE}"`;
  const url = tapQuery(query, { MAXREC: String(MAXREC) });
  console.log(`Downloading GCNS via TAP sync (MAXREC=${MAXREC})...`);
  console.log(url);
  const res = await fetchOk(url, { headers: { 'user-agent': 'star-history-build-script' } });
  const tmpPath = GCNS_CACHE_CSV + '.tmp';
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmpPath));

  // TAP error responses are VOTABLE XML with a 200 status; detect that case
  // by peeking at the first bytes we just wrote.
  const head = await peekFirstBytes(tmpPath, 200);
  if (head.trimStart().startsWith('<?xml')) {
    unlinkSync(tmpPath);
    throw new Error(`TAP returned an error document instead of CSV:\n${head}`);
  }

  return tmpPath;
}

function peekFirstBytes(filePath, n) {
  return new Promise((resolve, reject) => {
    const stream = createReadStream(filePath, { start: 0, end: n - 1, encoding: 'utf8' });
    let out = '';
    stream.on('data', (chunk) => (out += chunk));
    stream.on('end', () => resolve(out));
    stream.on('error', reject);
  });
}

async function countLines(filePath) {
  let count = 0;
  const rl = createInterface({ input: createReadStream(filePath), crlfDelay: Infinity });
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  for await (const _line of rl) count++;
  return count;
}

/**
 * Fallback: the VizieR ASCII "asu-tsv" interface, used only if TAP sync is
 * blocked (network policy, outage). Produces a VizieR-native TSV with
 * commented header lines starting with "#"; the caller in build-stars.mjs
 * only ever reads the TAP-shaped CSV cache, so this fallback rewrites the
 * TSV into the same CSV shape before caching it.
 */
async function downloadViaAsuTsv() {
  console.log('TAP sync failed — falling back to VizieR asu-tsv interface...');
  const params = new URLSearchParams({
    '-source': GCNS_TABLE,
    '-out.max': 'unlimited',
    '-out.form': 'TSV',
    '-out': COLUMNS.join(','),
  });
  const url = `https://vizier.cds.unistra.fr/viz-bin/asu-tsv?${params.toString()}`;
  console.log(url);
  const res = await fetchOk(url, { headers: { 'user-agent': 'star-history-build-script' } });
  const text = await res.text();
  const lines = text.split('\n');
  const dataLines = lines.filter((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('---'));
  // First non-comment, non-separator line is the header; asu-tsv separates
  // columns with tabs.
  const csvLines = dataLines.map((l) => l.split('\t').map((f) => f.trim()).join(','));
  const tmpPath = GCNS_CACHE_CSV + '.tmp';
  writeFileSync(tmpPath, csvLines.join('\n') + '\n');
  return tmpPath;
}

export async function fetchGcns() {
  mkdirSync(CACHE_DIR, { recursive: true });
  const gitignorePath = path.join(CACHE_DIR, '.gitignore');
  if (!existsSync(gitignorePath)) writeFileSync(gitignorePath, '*\n!.gitignore\n');

  if (existsSync(GCNS_CACHE_CSV)) {
    const { size } = statSync(GCNS_CACHE_CSV);
    console.log(`Using cached GCNS CSV at ${GCNS_CACHE_CSV} (${size} bytes)`);
    return GCNS_CACHE_CSV;
  }

  let tmpPath;
  try {
    tmpPath = await downloadViaTap();
  } catch (err) {
    console.error(`TAP download failed: ${err.message}`);
    tmpPath = await downloadViaAsuTsv();
  }

  const nLines = await countLines(tmpPath);
  const nRows = nLines - 1; // minus header
  console.log(`Downloaded ${nRows} data rows (expected ~${EXPECTED_ROWS_APPROX}).`);
  if (nRows < EXPECTED_ROWS_APPROX * 0.9) {
    console.warn(
      `WARNING: row count ${nRows} is far below the expected ~${EXPECTED_ROWS_APPROX} — ` +
        `the download may have been truncated (check MAXREC / OVERFLOW).`,
    );
  }

  const { renameSync } = await import('node:fs');
  renameSync(tmpPath, GCNS_CACHE_CSV);
  console.log(`Cached GCNS CSV at ${GCNS_CACHE_CSV}`);
  return GCNS_CACHE_CSV;
}

// Allow `node scripts/fetch-gcns.mjs` standalone as well as import from build-stars.mjs.
if (import.meta.url === `file://${process.argv[1]}`) {
  fetchGcns().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
