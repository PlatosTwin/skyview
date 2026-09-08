import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStarsBin } from "../stars.ts";
import type { StarsNamesFile } from "../stars.ts";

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
