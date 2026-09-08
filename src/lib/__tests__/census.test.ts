import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateStarsWithin, estimateStarsInShell, formatCount } from "../census.ts";
import { EPOCHS } from "@/data/epochs";

// Sanity anchors the model MUST hold (see SPEC.md and docs/census-model.md).
// Ranges are on the *estimate*, not the low/high band — the band is an
// additional, separately-tested property (see below).

test("within 16.3 ly (5 pc): about 50-70 stars", () => {
  const { estimate } = estimateStarsWithin(16.3);
  assert.ok(estimate >= 50 && estimate <= 70, `expected 50-70, got ${estimate}`);
});

test("within 32.6 ly (10 pc): about 350-450 stars", () => {
  const { estimate } = estimateStarsWithin(32.6);
  assert.ok(estimate >= 350 && estimate <= 450, `expected 350-450, got ${estimate}`);
});

test("within 100 pc (326.156 ly): about 3.0e5-4.5e5 stars", () => {
  const { estimate } = estimateStarsWithin(326.156);
  assert.ok(estimate >= 3.0e5 && estimate <= 4.5e5, `expected 3.0e5-4.5e5, got ${estimate}`);
});

test("within 1,000 ly: about 0.6e7-1.5e7 stars", () => {
  const { estimate } = estimateStarsWithin(1000);
  assert.ok(estimate >= 0.6e7 && estimate <= 1.5e7, `expected 0.6e7-1.5e7, got ${estimate}`);
});

test("within 100,000 ly: about 0.8e11-2.5e11 stars", () => {
  const { estimate } = estimateStarsWithin(100000);
  assert.ok(estimate >= 0.8e11 && estimate <= 2.5e11, `expected 0.8e11-2.5e11, got ${estimate}`);
});

test("within 1,000,000 ly is within 300,000 ly plus a small (<=3%) dwarf-galaxy contribution, and monotonic", () => {
  const at300k = estimateStarsWithin(300000).estimate;
  const at1M = estimateStarsWithin(1000000).estimate;
  assert.ok(at1M >= at300k, "1,000,000 ly estimate must not be smaller than the 300,000 ly estimate");
  const increase = (at1M - at300k) / at300k;
  assert.ok(increase <= 0.03, `expected <=3% increase, got ${(increase * 100).toFixed(2)}%`);
});

test("estimateStarsWithin is monotonically non-decreasing across the whole modelled range", () => {
  const radii = [1, 5, 16.3, 32.6, 100, 326.156, 1000, 5000, 32600, 100000, 163000, 300000, 500000, 1000000];
  let prev = -Infinity;
  for (const r of radii) {
    const { estimate } = estimateStarsWithin(r);
    assert.ok(estimate >= prev, `estimate decreased at r=${r} ly (${estimate} < ${prev})`);
    prev = estimate;
  }
});

test("estimateStarsWithin is monotonically non-decreasing across the six epoch legend outer radii, and cumulative", () => {
  // The /sky epoch legend's "details" view shows, per epoch band, a
  // cumulative "within R ly" figure via estimateStarsWithin(maxLy) — it
  // must never appear to shrink as the reader scans from the nearest epoch
  // (Common Era) out to the farthest (Deep time), or the UI would look
  // broken exactly the way the un-contextualised per-band counts did
  // before this fix (see docs/census-model.md, "300,000-1,000,000 ly
  // band"). EPOCHS' own (non-live-resolved) maxLy values are used here —
  // "common"'s is a fixed reference-year convenience value (see
  // src/data/epochs.ts), not the live year-1-CE boundary, but that only
  // ever *increases* by a few thousand ly, which cannot change the ordering
  // of a sequence that is otherwise separated by whole factors of the epoch
  // radii below it.
  const outerRadiiLy = EPOCHS.map((e) => e.maxLy).sort((a, b) => a - b);
  assert.deepEqual(outerRadiiLy, [2026, 5000, 10000, 50000, 300000, 1000000]);

  let prev = -Infinity;
  for (const rLy of outerRadiiLy) {
    const { estimate } = estimateStarsWithin(rLy);
    assert.ok(estimate >= prev, `cumulative estimate decreased at r=${rLy} ly (${estimate} < ${prev})`);
    prev = estimate;
  }
});

test("uncertainty bands follow the stated factors: +/-20% inside 1,000 ly, x1.5 to 10,000 ly, x2 beyond", () => {
  const near = estimateStarsWithin(500);
  assert.ok(Math.abs(near.high / near.estimate - 1.2) < 1e-9);
  assert.ok(Math.abs(near.estimate / near.low - 1.2) < 1e-9);

  const mid = estimateStarsWithin(5000);
  assert.ok(Math.abs(mid.high / mid.estimate - 1.5) < 1e-9);

  const far = estimateStarsWithin(50000);
  assert.ok(Math.abs(far.high / far.estimate - 2) < 1e-9);

  for (const est of [near, mid, far]) {
    assert.ok(est.low <= est.estimate);
    assert.ok(est.estimate <= est.high);
  }
});

test("a named satellite (LMC, ~163,000 ly) ramps into the estimate around its own distance", () => {
  const before = estimateStarsWithin(150000).estimate; // well short of LMC's near edge
  const after = estimateStarsWithin(180000).estimate; // well past LMC's far edge
  const jump = after - before;
  // LMC alone is ~5.4e9 stars (van der Marel 2002 stellar mass / 0.5 Msun);
  // the shell 150,000-180,000 ly should show a jump of that rough order,
  // clearly larger than the smooth Milky Way continuum's own growth there.
  assert.ok(jump > 1e9, `expected a multi-billion-star jump from the LMC crossing, got ${jump.toExponential(2)}`);
});

test("the 300,000-1,000,000 ly ('Deep time') shell is not dominated by an unbounded-bulge artefact", () => {
  // Regression test for the owner-reported "490M in Deep time vs 15B in
  // Modern humans emerge" bug (docs/census-model.md, "300,000-1,000,000 ly
  // band"): an untruncated Hernquist bulge tail was adding ~3e8 stars to
  // this shell, several times the ~6e7 the named satellites out there
  // (Fornax, Leo I, Leo II, Carina, etc.) actually contribute. The fixed
  // model should land closer to that satellite-dominated figure than to
  // the old, bulge-inflated one.
  const shell = estimateStarsInShell(300000, 1000000).estimate;
  assert.ok(shell < 2e8, `expected the fixed shell estimate well under 2e8, got ${shell.toExponential(3)}`);
  assert.ok(shell > 5e7, `expected the shell estimate to still exceed the ~6e7 satellite floor, got ${shell.toExponential(3)}`);
});

test("estimateStarsInShell(rMin, rMax) equals estimateStarsWithin(rMax) - estimateStarsWithin(rMin)", () => {
  const rMin = 1000;
  const rMax = 10000;
  const shell = estimateStarsInShell(rMin, rMax);
  const expected = estimateStarsWithin(rMax).estimate - estimateStarsWithin(rMin).estimate;
  assert.ok(Math.abs(shell.estimate - expected) / expected < 1e-9);
});

test("estimateStarsInShell handles reversed arguments the same as ordered ones", () => {
  const a = estimateStarsInShell(1000, 10000);
  const b = estimateStarsInShell(10000, 1000);
  assert.equal(a.estimate, b.estimate);
});

test("estimateStarsWithin(0) is 0", () => {
  const { estimate, low, high } = estimateStarsWithin(0);
  assert.equal(estimate, 0);
  assert.equal(low, 0);
  assert.equal(high, 0);
});

test("formatCount produces the documented plain-English magnitudes", () => {
  assert.equal(formatCount(2000), "about 2,000");
  assert.equal(formatCount(59000), "about 59,000");
  assert.equal(formatCount(65_000_000), "about 65 million");
  assert.equal(formatCount(120_000_000_000), "roughly 120 billion");
});

test("formatCount rounds small counts sensibly and never crashes on the edges", () => {
  assert.equal(formatCount(0), "0");
  assert.equal(formatCount(-5), "0");
  assert.equal(formatCount(1), "about 1");
  assert.equal(formatCount(61), "about 61");
});
