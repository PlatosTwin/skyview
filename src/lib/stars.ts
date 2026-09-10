/**
 * Star catalog loading and lookup.
 *
 * Binary layout of `public/data/stars-full.bin` and `public/data/stars.bin`
 * (little-endian), per SPEC.md — both files share the exact same layout,
 * version 3:
 *   header: 4 bytes ASCII "STAR", uint32 version=3, uint32 N
 *   then, concatenated typed arrays (each N long, this order):
 *     pos Float32 x 3N, dist Float32 x N, distErr Float32 x N,
 *     mag Float32 x N, absmag Float32 x N, ci Float32 x N, nameIdx Int32 x N,
 *     hygId Int32 x N, hip Int32 x N, gaiaId BigInt64 x N, src Uint8 x N
 *     (src is padded with zero bytes at the very end so the file length is a
 *     multiple of 4).
 * `dist` is ascending — the whole file is sorted by distance, which is what
 * makes `shellIndices` a binary search rather than a scan. `hygId` is the
 * HYG catalog `id` column (a stable catalog identifier, not the position in
 * this distance-sorted array), `hip` is the Hipparcos number (-1 if none),
 * `gaiaId` is the Gaia EDR3 `source_id` (0n if the star has no Gaia match —
 * HYG stars too bright for Gaia, such as Sirius or Alpha Centauri, are kept
 * from HYG with `gaiaId` 0n), and `src` records which catalog a star's
 * distance/position/photometry ultimately came from: 0 = HYG only, 1 = GCNS
 * only, 2 = merged (GCNS position/distance, HYG name/HIP/photometry).
 *
 * `nameIdx` indexes into `names.named[]` (from `stars-names.json`). That
 * array's indices are shared between the full and lite files — they do not
 * mean "position in this particular bin file" but rather "entry number in
 * the flat named-star list", so the very same `stars-names.json` serves
 * both `stars-full.bin` and `stars.bin` without needing to know which one
 * is asking.
 */

export interface NamedStar {
  i: number;
  name?: string;
  bayer?: string;
  flam?: string;
  hip?: number;
  gl?: string;
  con?: string;
  spect?: string;
}

export interface StarsNamesFile {
  count: number;
  source: string;
  built: string;
  named: NamedStar[];
}

/** Which catalog a star's distance/position/photometry ultimately came from. */
export const SRC_HYG = 0;
export const SRC_GCNS = 1;
export const SRC_MERGED = 2;

export interface StarCatalog {
  n: number;
  /** galactic xyz in ly, length 3n, [x0,y0,z0,x1,y1,z1,...] */
  pos: Float32Array;
  /** distance in ly, ascending */
  dist: Float32Array;
  /** 1-sigma distance uncertainty in ly, NaN if unknown */
  distErr: Float32Array;
  mag: Float32Array;
  absmag: Float32Array;
  /** B-V colour index, NaN if unknown */
  ci: Float32Array;
  /** index into names.named[], or -1 */
  nameIdx: Int32Array;
  /** HYG catalog `id` column — a stable catalog identifier, not an array index */
  hygId: Int32Array;
  /** Hipparcos catalog number, or -1 if none */
  hip: Int32Array;
  /**
   * Gaia EDR3 `source_id`, or 0n if this star has no Gaia counterpart.
   * Optional so hand-built fixtures (e.g. in tests) that predate this field
   * keep compiling; every real loader (`loadStarsNode`/`loadStarsBrowser`)
   * always populates it.
   */
  gaiaId?: BigInt64Array;
  /**
   * Per-star catalog provenance: 0 = HYG only, 1 = GCNS only, 2 = merged
   * (see module doc comment). Optional for the same reason as `gaiaId`.
   */
  src?: Uint8Array;
  names: StarsNamesFile;
}

const MAGIC = "STAR";
const VERSION = 3;

/**
 * Exported so `stars.node.ts` (the Node-only loader) can reuse it without this
 * module ever importing `node:fs`/`node:path` at the top level — that import
 * would otherwise get pulled into the browser bundle wherever `loadStarsBrowser`
 * is used from a client component, since bundlers analyze a module's imports
 * as a whole regardless of which export is actually referenced.
 */
export function parseStarsBin(buffer: ArrayBuffer, names: StarsNamesFile): StarCatalog {
  const dv = new DataView(buffer);
  const magic = String.fromCharCode(
    dv.getUint8(0),
    dv.getUint8(1),
    dv.getUint8(2),
    dv.getUint8(3),
  );
  if (magic !== MAGIC) {
    throw new Error(`stars.bin: bad magic "${magic}", expected "${MAGIC}"`);
  }
  const version = dv.getUint32(4, true);
  if (version !== VERSION) {
    throw new Error(`stars.bin: unsupported version ${version}, expected ${VERSION}`);
  }
  const n = dv.getUint32(8, true);

  let offset = 12;
  const nextF32 = (count: number) => {
    const arr = new Float32Array(buffer, offset, count);
    offset += count * 4;
    return arr;
  };
  const nextI32 = (count: number) => {
    const arr = new Int32Array(buffer, offset, count);
    offset += count * 4;
    return arr;
  };
  const nextBigI64 = (count: number) => {
    // Not `new BigInt64Array(buffer, offset, count)`: that constructor
    // requires `offset` to be a multiple of 8, but this field sits after an
    // odd number of 4-byte fields (pos/dist/distErr/mag/absmag/ci/nameIdx/
    // hygId/hip), so `offset` is only ever 4-byte aligned, not 8 — it lands
    // on a multiple of 8 only when `n` happens to be odd. Reading each value
    // through DataView.getBigInt64 has no alignment requirement.
    const arr = new BigInt64Array(count);
    for (let i = 0; i < count; i++) {
      arr[i] = dv.getBigInt64(offset + i * 8, true);
    }
    offset += count * 8;
    return arr;
  };
  const nextU8 = (count: number) => {
    const arr = new Uint8Array(buffer, offset, count);
    offset += count;
    return arr;
  };

  const pos = nextF32(n * 3);
  const dist = nextF32(n);
  const distErr = nextF32(n);
  const mag = nextF32(n);
  const absmag = nextF32(n);
  const ci = nextF32(n);
  const nameIdx = nextI32(n);
  const hygId = nextI32(n);
  const hip = nextI32(n);
  const gaiaId = nextBigI64(n);
  const src = nextU8(n);

  return { n, pos, dist, distErr, mag, absmag, ci, nameIdx, hygId, hip, gaiaId, src, names };
}

/**
 * Load the catalog via fetch (browser only). Does not cache — caller decides
 * lifetime. Defaults to the client-subset file (`/data/stars.bin`): all HYG
 * stars plus GCNS stars with G <= 13, kept under ~9 MB. Pass a different
 * `url` (e.g. for a debug/full view) if ever needed.
 */
export async function loadStarsBrowser(url = "/data/stars.bin"): Promise<StarCatalog> {
  const [binRes, namesRes] = await Promise.all([
    fetch(url),
    fetch("/data/stars-names.json"),
  ]);
  if (!binRes.ok) throw new Error(`failed to fetch ${url}: ${binRes.status}`);
  if (!namesRes.ok) throw new Error(`failed to fetch stars-names.json: ${namesRes.status}`);
  const [buffer, names] = await Promise.all([
    binRes.arrayBuffer(),
    namesRes.json() as Promise<StarsNamesFile>,
  ]);
  return parseStarsBin(buffer, names);
}

/** Smallest index i such that arr[i] > x (arr must be ascending). */
function upperBound(arr: Float32Array, x: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Half-open index range [start, end) of stars with rMin < dist <= rMax,
 * via binary search on the ascending `dist` array.
 */
export function shellIndices(
  dist: Float32Array,
  rMin: number,
  rMax: number,
): { start: number; end: number } {
  const start = upperBound(dist, rMin);
  const end = upperBound(dist, rMax);
  return { start, end };
}

/**
 * Display name: proper -> Bayer+con -> Flamsteed+con -> Gliese -> "HIP n" ->
 * "Gaia DR3 n" -> "HYG n".
 *
 * The "HYG n" fallback uses the star's real HYG catalog `id` (`stars.hygId[i]`),
 * not its position `i` in this distance-sorted array — two unrelated stars
 * that happen to be neighbours in sort order must never render as consecutive
 * "HYG" ids. The "Gaia DR3 n" tier (GCNS-only stars, which have no HYG name,
 * Bayer/Flamsteed designation, or HIP number) uses the Gaia EDR3 `source_id`
 * carried in `stars.gaiaId[i]` — EDR3 source ids are stable into DR3, so the
 * label says "DR3" even though the id itself comes from the EDR3-based GCNS.
 */
export function displayName(stars: StarCatalog, i: number): string {
  const idx = stars.nameIdx[i];
  if (idx >= 0) {
    const entry = stars.names.named[idx];
    if (entry) {
      if (entry.name) return entry.name;
      const con = entry.con ? ` ${entry.con}` : "";
      if (entry.bayer) return `${entry.bayer}${con}`;
      if (entry.flam) return `${entry.flam}${con}`;
      if (entry.gl) return entry.gl;
    }
  }
  const hip = stars.hip[i];
  if (hip >= 0) return `HIP ${hip}`;
  const gaiaId = stars.gaiaId?.[i];
  if (gaiaId && gaiaId !== BigInt(0)) return `Gaia DR3 ${gaiaId}`;
  return `HYG ${stars.hygId[i]}`;
}

/**
 * A star's position `i` in a distance-sorted array (`stars.dist[i]`, etc.) is
 * only meaningful within *that one array*. `stars-full.bin` (server, ~420k
 * stars) and `stars.bin` (client, ~172k stars — every HYG star plus GCNS
 * stars brighter than G <= 13) are both sorted by distance, but the client
 * file omits ~248k faint stars, so the two index spaces diverge almost
 * immediately past the first few dozen entries: index 100 already names a
 * different star in each file. Putting a raw index in a URL that crosses
 * that boundary (server-rendered `/` or `/next` linking into client-side
 * `/sky`) silently highlights an unrelated star.
 *
 * `starDeepLinkId`/`parseStarDeepLinkId`/`resolveStarDeepLinkId` instead
 * carry one of the catalog's own stable identifiers — `hip:<n>`,
 * `gaia:<source_id>`, or `hyg:<id>` — which name the same star in every
 * build of every file. The three-way fallback mirrors `displayName`'s tiers
 * (skipping the proper-name/Bayer/Flamsteed/Gliese lookup, which isn't a
 * stable machine key): HIP number first (shortest, most recognizable),
 * then Gaia DR3 `source_id`, then the HYG catalog `id`. Every star has
 * exactly one of the three fields set to a real value (see the module doc
 * comment), so this always returns something.
 */
export function starDeepLinkId(stars: StarCatalog, i: number): string {
  const hip = stars.hip[i];
  if (hip >= 0) return `hip:${hip}`;
  const gaiaId = stars.gaiaId?.[i];
  if (gaiaId && gaiaId !== BigInt(0)) return `gaia:${gaiaId}`;
  return `hyg:${stars.hygId[i]}`;
}

export type StarDeepLinkId =
  | { kind: "hip"; value: number }
  | { kind: "gaia"; value: bigint }
  | { kind: "hyg"; value: number };

/** Parse a `starDeepLinkId` string (e.g. from a `?star=` URL param) back
 * into its kind/value pair, or null if it isn't in that form. */
export function parseStarDeepLinkId(raw: string): StarDeepLinkId | null {
  const sep = raw.indexOf(":");
  if (sep < 0) return null;
  const kind = raw.slice(0, sep);
  const valueStr = raw.slice(sep + 1);
  if (kind === "hip" || kind === "hyg") {
    const value = Number(valueStr);
    return Number.isFinite(value) ? { kind, value } : null;
  }
  if (kind === "gaia") {
    try {
      return { kind: "gaia", value: BigInt(valueStr) };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Maps from each id kind's value to that star's position in one loaded
 * `StarCatalog`, built once per catalog (see `SkyApp`) so resolving a
 * deep-linked star is a `Map.get` rather than a linear scan on every
 * navigation or URL change.
 */
export interface StarIdLookup {
  hip: Map<number, number>;
  gaia: Map<bigint, number>;
  hyg: Map<number, number>;
}

/** Build a `StarIdLookup` for `stars` — O(n) once, not per lookup. */
export function buildStarIdLookup(stars: StarCatalog): StarIdLookup {
  const hip = new Map<number, number>();
  const gaia = new Map<bigint, number>();
  const hyg = new Map<number, number>();
  for (let i = 0; i < stars.n; i++) {
    const h = stars.hip[i];
    if (h >= 0) hip.set(h, i);
    const g = stars.gaiaId?.[i];
    if (g && g !== BigInt(0)) gaia.set(g, i);
    const hy = stars.hygId[i];
    if (hy >= 0) hyg.set(hy, i);
  }
  return { hip, gaia, hyg };
}

/**
 * Resolve a `starDeepLinkId` string against a `StarIdLookup`. Returns null
 * both when `raw` isn't a well-formed id and — the common real case for a
 * link minted from the full server catalog — when the star it names is one
 * of the ~248k faint stars genuinely absent from the client's `stars.bin`
 * subset. Callers must tell those two apart from context (a malformed id
 * shouldn't occur from this site's own links) and treat either as "not
 * drawable here," never as "fall back to some other star."
 */
export function resolveStarDeepLinkId(lookup: StarIdLookup, raw: string): number | null {
  const id = parseStarDeepLinkId(raw);
  if (!id) return null;
  switch (id.kind) {
    case "hip":
      return lookup.hip.get(id.value) ?? null;
    case "hyg":
      return lookup.hyg.get(id.value) ?? null;
    case "gaia":
      return lookup.gaia.get(id.value) ?? null;
  }
}

/**
 * Read just the 12-byte header (magic + version + star count) of a stars
 * bin file via an HTTP Range request, without downloading its multi-MB
 * body. Used client-side to show the *full* server catalog's size next to
 * the client subset actually drawn (see HUD's star-count line) — the
 * honest-disclosure fix for the fact that `stars.bin` is 41% of
 * `stars-full.bin`. Reads real data instead of hard-coding a count that
 * would silently go stale the next time the catalog is rebuilt.
 */
export async function fetchStarsBinCount(url = "/data/stars-full.bin"): Promise<number> {
  const res = await fetch(url, { headers: { Range: "bytes=0-11" } });
  if (!res.ok) throw new Error(`failed to fetch header of ${url}: ${res.status}`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength < 12) throw new Error(`${url}: short header (${buf.byteLength} bytes)`);
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== MAGIC) throw new Error(`${url}: bad magic "${magic}", expected "${MAGIC}"`);
  return dv.getUint32(8, true);
}
