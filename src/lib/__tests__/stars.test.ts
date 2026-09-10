import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseStarsBin,
  starDeepLinkId,
  parseStarDeepLinkId,
  buildStarIdLookup,
  resolveStarDeepLinkId,
} from "../stars.ts";
import type { StarsNamesFile, StarCatalog } from "../stars.ts";

const EMPTY_NAMES: StarsNamesFile = { count: 0, source: "test", built: "test", named: [] };

/**
 * Builds a synthetic version-3 stars.bin buffer for N stars with
 * deterministic, round-trippable values in every field. Mirrors the layout
 * in SPEC.md / the doc comment atop `parseStarsBin`.
 */
function buildStarsBin(n: number): ArrayBuffer {
  const headerLen = 12;
  const f32Fields = 3 + 1 + 1 + 1 + 1 + 1; // pos(3N) + dist + distErr + mag + absmag + ci, in units of N floats
  const i32Fields = 3; // nameIdx + hygId + hip
  const bodyLen = f32Fields * n * 4 + i32Fields * n * 4 + n * 8 /* gaiaId */ + n /* src */;
  const totalLen = headerLen + bodyLen;
  const padded = Math.ceil(totalLen / 4) * 4;

  const buf = new ArrayBuffer(padded);
  const dv = new DataView(buf);

  dv.setUint8(0, "S".charCodeAt(0));
  dv.setUint8(1, "T".charCodeAt(0));
  dv.setUint8(2, "A".charCodeAt(0));
  dv.setUint8(3, "R".charCodeAt(0));
  dv.setUint32(4, 3, true); // version
  dv.setUint32(8, n, true); // N

  let off = 12;
  const putF32 = (count: number, value: (i: number) => number) => {
    for (let i = 0; i < count; i++) dv.setFloat32(off + i * 4, value(i), true);
    off += count * 4;
  };
  const putI32 = (count: number, value: (i: number) => number) => {
    for (let i = 0; i < count; i++) dv.setInt32(off + i * 4, value(i), true);
    off += count * 4;
  };

  putF32(n * 3, (i) => i); // pos
  putF32(n, (i) => i * 1.5); // dist
  putF32(n, () => 0.1); // distErr
  putF32(n, () => 10); // mag
  putF32(n, () => 5); // absmag
  putF32(n, () => 0.5); // ci
  putI32(n, (i) => i); // nameIdx
  putI32(n, (i) => i); // hygId
  putI32(n, (i) => i + 1); // hip
  for (let i = 0; i < n; i++) dv.setBigInt64(off + i * 8, 4000000000000000000n + BigInt(i), true);
  off += n * 8;
  for (let i = 0; i < n; i++) dv.setUint8(off + i, i % 3);
  off += n;

  return buf;
}

test("gaiaId section byte offset (12 + 44N) is 8-byte misaligned for even N=2", () => {
  assert.equal((12 + 44 * 2) % 8, 4);
});

test("gaiaId section byte offset (12 + 44N) is 8-byte aligned for odd N=3", () => {
  assert.equal((12 + 44 * 3) % 8, 0);
});

for (const n of [2, 3]) {
  test(`parseStarsBin round-trips all fields for N=${n}`, () => {
    const buf = buildStarsBin(n);
    const catalog = parseStarsBin(buf, EMPTY_NAMES);

    assert.equal(catalog.n, n);
    for (let i = 0; i < n; i++) {
      assert.equal(catalog.hip![i], i + 1);
      assert.equal(catalog.dist[i], i * 1.5);
      assert.equal(catalog.src![i], i % 3);
      assert.equal(catalog.gaiaId![i], 4000000000000000000n + BigInt(i));
    }
  });
}

test("buffer length is 12 + 53N + padding, and a multiple of 4", () => {
  for (const n of [2, 3]) {
    const buf = buildStarsBin(n);
    const unpadded = 12 + 53 * n;
    const pad = (4 - (unpadded % 4)) % 4;
    assert.equal(buf.byteLength, unpadded + pad);
    assert.equal(buf.byteLength % 4, 0);
  }
});

test("parseStarsBin does not throw on a plain ArrayBuffer (no byteOffset trickery needed)", () => {
  const buf = buildStarsBin(2);
  assert.equal(Object.getPrototypeOf(buf), ArrayBuffer.prototype);
  assert.doesNotThrow(() => parseStarsBin(buf, EMPTY_NAMES));
});

// --- Deep-link id round-trip (the Critical bug fix: SPEC.md 0.1) ---------
//
// A star's position in a distance-sorted array is only meaningful within
// that one array — stars-full.bin (server) and stars.bin (client) diverge
// almost immediately since the client file omits ~248k faint stars. These
// tests cover the replacement: a stable catalog id (`hip:n` / `gaia:n` /
// `hyg:n`) that names the same star in both files, and the lookup used to
// resolve one against a specific loaded catalog.

/** Minimal StarCatalog fixture with only the fields the id functions read. */
function makeIdCatalog(rows: { hip: number; hygId: number; gaiaId: bigint }[]): StarCatalog {
  const n = rows.length;
  return {
    n,
    pos: new Float32Array(3 * n),
    dist: Float32Array.from(rows, (_, i) => i),
    distErr: new Float32Array(n).fill(NaN),
    mag: new Float32Array(n),
    absmag: new Float32Array(n),
    ci: new Float32Array(n).fill(NaN),
    nameIdx: new Int32Array(n).fill(-1),
    hygId: Int32Array.from(rows, (r) => r.hygId),
    hip: Int32Array.from(rows, (r) => r.hip),
    gaiaId: BigInt64Array.from(rows, (r) => r.gaiaId),
    names: { count: 0, source: "test", built: "test", named: [] },
  };
}

test("starDeepLinkId prefers HIP, then Gaia, then HYG id", () => {
  const catalog = makeIdCatalog([
    { hip: 1589, hygId: 42, gaiaId: 2877184645833112064n }, // HIP present: wins over both
    { hip: -1, hygId: -1, gaiaId: 2877184645833112064n }, // GCNS-only: no HIP, no HYG id
    { hip: -1, hygId: 9907, gaiaId: 0n }, // HYG-only, no Gaia match
  ]);
  assert.equal(starDeepLinkId(catalog, 0), "hip:1589");
  assert.equal(starDeepLinkId(catalog, 1), "gaia:2877184645833112064");
  assert.equal(starDeepLinkId(catalog, 2), "hyg:9907");
});

test("parseStarDeepLinkId round-trips every kind and rejects malformed input", () => {
  assert.deepEqual(parseStarDeepLinkId("hip:1589"), { kind: "hip", value: 1589 });
  assert.deepEqual(parseStarDeepLinkId("gaia:2877184645833112064"), {
    kind: "gaia",
    value: 2877184645833112064n,
  });
  assert.deepEqual(parseStarDeepLinkId("hyg:9907"), { kind: "hyg", value: 9907 });

  assert.equal(parseStarDeepLinkId("not-an-id"), null);
  assert.equal(parseStarDeepLinkId("hip:not-a-number"), null);
  assert.equal(parseStarDeepLinkId("gaia:not-a-number"), null);
  assert.equal(parseStarDeepLinkId("moon:1"), null);
});

test("buildStarIdLookup + resolveStarDeepLinkId resolves each star by its own id", () => {
  const catalog = makeIdCatalog([
    { hip: 1589, hygId: 42, gaiaId: 0n },
    { hip: -1, hygId: -1, gaiaId: 2877184645833112064n },
    { hip: -1, hygId: 9907, gaiaId: 0n },
  ]);
  const lookup = buildStarIdLookup(catalog);

  for (let i = 0; i < catalog.n; i++) {
    const id = starDeepLinkId(catalog, i);
    assert.equal(resolveStarDeepLinkId(lookup, id), i);
  }
});

test("resolveStarDeepLinkId returns null for a star absent from the loaded catalog", () => {
  // Mirrors the real "too faint for stars.bin" case: a star that exists in
  // the full server catalog (and so has a real deep-link id) but was never
  // loaded into this smaller client one — must resolve to null, not to
  // whatever unrelated star happens to sit at the same array position.
  const fullCatalog = makeIdCatalog([
    { hip: 1589, hygId: 42, gaiaId: 0n },
    { hip: 70890, hygId: 1, gaiaId: 0n }, // too faint: never makes it into the client subset
  ]);
  const idOfFaintStar = starDeepLinkId(fullCatalog, 1);

  const clientCatalog = makeIdCatalog([{ hip: 1589, hygId: 42, gaiaId: 0n }]);
  const clientLookup = buildStarIdLookup(clientCatalog);

  assert.equal(resolveStarDeepLinkId(clientLookup, idOfFaintStar), null);
});

test("resolveStarDeepLinkId returns null for a malformed id", () => {
  const catalog = makeIdCatalog([{ hip: 1589, hygId: 42, gaiaId: 0n }]);
  const lookup = buildStarIdLookup(catalog);
  assert.equal(resolveStarDeepLinkId(lookup, "garbage"), null);
});
