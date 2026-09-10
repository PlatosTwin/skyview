import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseStarsBin,
  starDeepLinkId,
  parseStarDeepLinkId,
  buildStarIdLookup,
  resolveStarDeepLinkId,
  isBareCatalogLabel,
  spectralColorLabel,
  spectralDescriptor,
  bvColorLabel,
  bvDescriptor,
  starColorLabel,
  starDescriptor,
  unnamedStarDescription,
  starListLabel,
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

// --- Unnamed-star readable labels (docs/review-2026-09-09.md Phase 2 / catalog-id-wall fix) --
//
// `displayName` still falls back to a bare "HIP n" / "Gaia DR3 n" / "HYG n"
// for a star with no proper name, Bayer, Flamsteed or Gliese designation.
// These helpers turn that bare id into something a reader can hold in their
// head, without losing the id itself.

test("isBareCatalogLabel recognizes all three displayName fallback tiers", () => {
  assert.equal(isBareCatalogLabel("HIP 1589"), true);
  assert.equal(isBareCatalogLabel("Gaia DR3 2877184645833112064"), true);
  assert.equal(isBareCatalogLabel("HYG 9907"), true);
});

test("isBareCatalogLabel rejects real names and designations", () => {
  assert.equal(isBareCatalogLabel("Sirius"), false);
  assert.equal(isBareCatalogLabel("Alpha Centauri"), false);
  assert.equal(isBareCatalogLabel("61 Cygni"), false);
  assert.equal(isBareCatalogLabel("Gliese 710"), false);
  // A name that merely contains a fallback-shaped substring must not match
  // the whole-string pattern.
  assert.equal(isBareCatalogLabel("HIP 1589 B"), false);
});

test("spectralColorLabel maps main-sequence classes to plain colour words", () => {
  assert.equal(spectralColorLabel("K2V"), "orange");
  assert.equal(spectralColorLabel("B5IV"), "blue-white");
  assert.equal(spectralColorLabel("G2V"), "yellow");
  assert.equal(spectralColorLabel("M4V"), "red");
});

test("spectralColorLabel returns null for missing or unrecognized codes", () => {
  assert.equal(spectralColorLabel(undefined), null);
  assert.equal(spectralColorLabel(""), null);
  assert.equal(spectralColorLabel("DA2"), null); // white dwarf, not glossed
});

test("spectralDescriptor pairs a heat word with the colour", () => {
  assert.equal(spectralDescriptor("K2V"), "cooler orange");
  assert.equal(spectralDescriptor("B5IV"), "hot blue-white");
  assert.equal(spectralDescriptor(undefined), null);
});

test("unnamedStarDescription builds a readable stand-in from constellation and spectral type", () => {
  assert.equal(unnamedStarDescription("Cygnus", "K2V"), "an unnamed orange star in Cygnus");
  assert.equal(unnamedStarDescription(undefined, "B5IV"), "an unnamed blue-white star");
  assert.equal(unnamedStarDescription("Orion", undefined), "an unnamed star in Orion");
  assert.equal(unnamedStarDescription(undefined, undefined), "an unnamed star");
});

test("starListLabel passes named stars through untouched", () => {
  assert.deepEqual(starListLabel("Sirius", "Canis Major", "A1V"), { label: "Sirius" });
});

test("starListLabel replaces a bare id with a readable description and keeps the id as secondary", () => {
  assert.deepEqual(starListLabel("Gaia DR3 2877184645833112064", "Cygnus", "K2V"), {
    label: "an unnamed orange star in Cygnus",
    secondary: "Gaia DR3 2877184645833112064",
  });
  assert.deepEqual(starListLabel("HIP 1589", undefined, undefined), {
    label: "an unnamed star",
    secondary: "HIP 1589",
  });
});

// --- B-V colour index fallback (the 98.4%-of-stars-have-no-spectral-type
// fix: docs/review-2026-09-09.md's task brief) -----------------------------
//
// Boundaries per `BV_BUCKETS`' doc comment in stars.ts: <0.0 blue-white,
// 0.0-0.3 white, 0.3-0.6 yellow-white, 0.6-0.9 yellow, 0.9-1.4 orange,
// >=1.4 red.

test("bvColorLabel maps B-V colour index to the conventional main-sequence colour words", () => {
  assert.equal(bvColorLabel(-0.2), "blue-white");
  assert.equal(bvColorLabel(0.0), "white"); // boundary belongs to the upper bucket
  assert.equal(bvColorLabel(0.15), "white");
  assert.equal(bvColorLabel(0.3), "yellow-white");
  assert.equal(bvColorLabel(0.45), "yellow-white");
  assert.equal(bvColorLabel(0.6), "yellow");
  assert.equal(bvColorLabel(0.65), "yellow"); // the Sun
  assert.equal(bvColorLabel(0.9), "orange");
  assert.equal(bvColorLabel(1.1), "orange");
  assert.equal(bvColorLabel(1.4), "red");
  assert.equal(bvColorLabel(1.8), "red");
});

test("bvColorLabel returns null for missing or NaN colour index", () => {
  assert.equal(bvColorLabel(undefined), null);
  assert.equal(bvColorLabel(NaN), null);
});

test("bvDescriptor pairs a heat word with the B-V-derived colour", () => {
  assert.equal(bvDescriptor(1.1), "cooler orange");
  assert.equal(bvDescriptor(-0.2), "hot blue-white");
  assert.equal(bvDescriptor(undefined), null);
});

test("starColorLabel prefers a real spectral type over the B-V fallback", () => {
  // K2V's spectral-type colour is "orange", same as bvColorLabel(1.1) here,
  // so use a case where they'd disagree to prove which one wins: an O/B
  // star (spectral type says "blue"/"blue-white") with a ci value that
  // would, read alone, fall in the "white" bucket.
  assert.equal(starColorLabel("O5V", 0.1), "blue");
  assert.equal(starColorLabel("B5IV", 0.1), "blue-white");
});

test("starColorLabel falls back to ci when there is no spectral type", () => {
  assert.equal(starColorLabel(undefined, 1.1), "orange");
  assert.equal(starColorLabel("", -0.1), "blue-white");
});

test("starColorLabel returns null when neither spectral type nor a usable ci is available", () => {
  assert.equal(starColorLabel(undefined, undefined), null);
  assert.equal(starColorLabel(undefined, NaN), null);
  assert.equal(starColorLabel("DA2", NaN), null); // white dwarf spectral type isn't glossed either
});

test("starDescriptor mirrors starColorLabel's spectral-type-first, ci-fallback preference", () => {
  assert.equal(starDescriptor("K2V", 0.1), "cooler orange");
  assert.equal(starDescriptor(undefined, 1.1), "cooler orange");
  assert.equal(starDescriptor(undefined, undefined), null);
});

test("unnamedStarDescription falls back to the B-V colour index when there is no spectral type", () => {
  assert.equal(unnamedStarDescription("Cygnus", undefined, 1.1), "an unnamed orange star in Cygnus");
  assert.equal(unnamedStarDescription(undefined, undefined, -0.2), "an unnamed blue-white star");
  assert.equal(unnamedStarDescription("Orion", undefined, NaN), "an unnamed star in Orion");
});

test("starListLabel replaces a bare id using the B-V colour index when there is no spectral type", () => {
  assert.deepEqual(starListLabel("Gaia DR3 2877184645833112064", "Cygnus", undefined, 1.1), {
    label: "an unnamed orange star in Cygnus",
    secondary: "Gaia DR3 2877184645833112064",
  });
});
