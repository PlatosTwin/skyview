import { test } from "node:test";
import assert from "node:assert/strict";
import { formatArrivalSummaryLine } from "../format.ts";

// formatArrivalSummaryLine is the one-line stand-in used wherever a page has
// more matching events than it can afford to show in full (see its doc
// comment in format.ts). Its "nearest" star used to print `displayName`'s
// raw output verbatim, including bare catalog ids like
// "Gaia DR3 2877184645833112064" — exactly the ID-wall problem SPEC.md
// Phase 2 calls out. It now runs that name through `starListLabel` first.

test("formatArrivalSummaryLine prints a named star's name unchanged", () => {
  const line = formatArrivalSummaryLine("Fall of Constantinople", 1453, 3, {
    name: "Sirius",
    distLy: 374,
    distErrLy: null,
    constellation: "Canis Major",
    spectralType: "A1V",
  });
  assert.equal(line, "Fall of Constantinople, 1453: 3 stars, nearest Sirius at 374 ly");
});

test("formatArrivalSummaryLine replaces a bare catalog id with a readable description", () => {
  const line = formatArrivalSummaryLine("Fall of Constantinople", 1453, 3, {
    name: "Gaia DR3 2877184645833112064",
    distLy: 374,
    distErrLy: 2,
    constellation: "Cygnus",
    spectralType: "K2V",
  });
  assert.equal(
    line,
    "Fall of Constantinople, 1453: 3 stars, nearest an unnamed orange star in Cygnus at 374 ± 2 ly",
  );
});

test("formatArrivalSummaryLine omits the nearest-star clause when there is none", () => {
  const line = formatArrivalSummaryLine("Fall of Constantinople", 1453, 3, null);
  assert.equal(line, "Fall of Constantinople, 1453: 3 stars");
});

test("formatArrivalSummaryLine uses singular 'star' for a count of one", () => {
  const line = formatArrivalSummaryLine("Some event", 2000, 1, null);
  assert.equal(line, "Some event, 2000: 1 star");
});
