import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  equatorialUnitFromGalacticJ2000,
  lookupConstellationAbbrev,
  constellationForGalacticPosition,
} from "../constellations.ts";

const D2R = Math.PI / 180;

// --- Step 1: galactic <-> equatorial round trip ---------------------------
//
// `equatorialUnitFromGalacticJ2000` must be the exact inverse of the
// equatorial->galactic rotation `scripts/build-stars.mjs` uses to build
// `stars.pos` in the first place (that script's own sanity check reproduces
// the galactic centre and Sirius; this reproduces the same two checks
// through the *inverse* direction, which is what this module actually adds).

/** Forward rotation, duplicated from `scripts/build-stars.mjs` (same
 * constants `constellations.ts` uses) so this test can build known galactic
 * positions from known RA/Dec without importing that (Node-only, unrelated)
 * build script. */
function galacticFromEquatorial(raRad: number, decRad: number): [number, number, number] {
  const RA_NGP = 192.85948 * D2R;
  const DEC_NGP = 27.12825 * D2R;
  const L_NCP = 122.93192 * D2R;
  const b = Math.asin(
    Math.sin(decRad) * Math.sin(DEC_NGP) + Math.cos(decRad) * Math.cos(DEC_NGP) * Math.cos(raRad - RA_NGP),
  );
  const l =
    L_NCP -
    Math.atan2(
      Math.cos(decRad) * Math.sin(raRad - RA_NGP),
      Math.cos(DEC_NGP) * Math.sin(decRad) - Math.sin(DEC_NGP) * Math.cos(decRad) * Math.cos(raRad - RA_NGP),
    );
  return [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)];
}

function raDecToGalactic(raHours: number, decDeg: number): [number, number, number] {
  return galacticFromEquatorial((raHours * 15 * Math.PI) / 180, decDeg * D2R);
}

test("equatorialUnitFromGalacticJ2000 inverts the galactic centre round trip", () => {
  // RA 17h45m40s, Dec -29d00m28s (J2000) -> l~0, b~0 (same case
  // build-stars.mjs's own sanity check uses).
  const raH = 17 + 45 / 60 + 40 / 3600;
  const decDeg = -(29 + 0 / 60 + 28 / 3600);
  const [gx, gy, gz] = raDecToGalactic(raH, decDeg);
  const [ex, ey, ez] = equatorialUnitFromGalacticJ2000(gx, gy, gz);
  const raBack = Math.atan2(ey, ex) / D2R;
  const decBack = Math.asin(ez) / D2R;
  assert.ok(Math.abs(((raBack - raH * 15 + 540) % 360) - 180) < 1e-3, `RA round-trip: ${raBack} vs ${raH * 15}`);
  assert.ok(Math.abs(decBack - decDeg) < 1e-3, `Dec round-trip: ${decBack} vs ${decDeg}`);
});

test("equatorialUnitFromGalacticJ2000 inverts Sirius", () => {
  const raH = 6.752481;
  const decDeg = -16.716116;
  const [gx, gy, gz] = raDecToGalactic(raH, decDeg);
  const [ex, ey, ez] = equatorialUnitFromGalacticJ2000(gx, gy, gz);
  let raBack = Math.atan2(ey, ex) / D2R;
  if (raBack < 0) raBack += 360;
  const decBack = Math.asin(ez) / D2R;
  assert.ok(Math.abs(raBack - raH * 15) < 1e-3, `RA round-trip: ${raBack} vs ${raH * 15}`);
  assert.ok(Math.abs(decBack - decDeg) < 1e-3, `Dec round-trip: ${decBack} vs ${decDeg}`);
});

// --- Step 2/3: precession + boundary lookup, against the reference
// program's own worked examples ------------------------------------------
//
// VI/42's ReadMe ships example output for its reference program at equinox
// 1950.0. We instead exercise `lookupConstellationAbbrev` directly at
// B1875.0 coordinates taken straight from `data.dat`'s own rows (a point
// just inside a named box must resolve to that box's constellation), since
// this module only ever precesses J2000 -> B1875, not 1950 -> 1875.

test("lookupConstellationAbbrev resolves points from the boundary table's own rows", () => {
  assert.equal(lookupConstellationAbbrev(9, 65), "UMa"); // RA 9h Dec 65 -> UMa (matches VI/42's own worked example)
  assert.equal(lookupConstellationAbbrev(23.5, -20), "Aqr"); // RA 23.5h Dec -20 -> Aqr (ditto)
  assert.equal(lookupConstellationAbbrev(0, 0), "Psc"); // RA 0h Dec 0: "0.0000 2.0000 2.0000 Psc" preceded by nothing more restrictive
  assert.equal(lookupConstellationAbbrev(23.9999, -89.9999), "Oct"); // deep south: the whole-sky Oct row
  assert.equal(lookupConstellationAbbrev(0, 89.9999), "UMi"); // north pole: the whole-sky UMi row
});

test("lookupConstellationAbbrev picks the innermost (highest decLow) matching row, not the first RA match", () => {
  // Near RA=9.5h, Dec=61: table has "7.0000 7.9667 60.0000 Cam" (RA doesn't
  // match) and a UMa row further down at dec_low=42 covering RA 9.1667-10.1667.
  // A naive "first row whose RA range contains the point" scan (ignoring
  // declination ordering) could get this wrong; the real answer is Cam,
  // since "9.1667 10.6667 82.0000 Cam" 's dec_low=82 doesn't apply (61<82),
  // but "7.9667 9.1667 73.5000 Cam" doesn't cover RA 9.5 either. Use a
  // cleaner probe instead: RA=9.5, Dec=48 should be UMa (dec_low=42 row),
  // not the Cas row at dec_low=48 covering a disjoint RA range.
  assert.equal(lookupConstellationAbbrev(9.5, 48), "UMa");
});

// --- Full pipeline: the five stars named in the task brief ----------------

interface KnownStar {
  name: string;
  raH: number;
  decDeg: number;
  expect: string;
}

const KNOWN_STARS: KnownStar[] = [
  { name: "Proxima Centauri", raH: 14 + 29 / 60 + 42.9487 / 3600, decDeg: -(62 + 40 / 60 + 46.141 / 3600), expect: "Centaurus" },
  { name: "Sirius", raH: 6 + 45 / 60 + 8.9173 / 3600, decDeg: -(16 + 42 / 60 + 58.017 / 3600), expect: "Canis Major" },
  { name: "Vega", raH: 18 + 36 / 60 + 56.3364 / 3600, decDeg: 38 + 47 / 60 + 1.291 / 3600, expect: "Lyra" },
  { name: "Polaris", raH: 2 + 31 / 60 + 49.09 / 3600, decDeg: 89 + 15 / 60 + 50.8 / 3600, expect: "Ursa Minor" },
  { name: "Betelgeuse", raH: 5 + 55 / 60 + 10.3053 / 3600, decDeg: 7 + 24 / 60 + 25.43 / 3600, expect: "Orion" },
];

for (const star of KNOWN_STARS) {
  test(`constellationForGalacticPosition places ${star.name} in ${star.expect}`, () => {
    const [x, y, z] = raDecToGalactic(star.raH, star.decDeg);
    assert.equal(constellationForGalacticPosition(x, y, z), star.expect);
  });
}

test("constellationForGalacticPosition returns null for a zero vector", () => {
  assert.equal(constellationForGalacticPosition(0, 0, 0), null);
});

test("constellationForGalacticPosition returns null for a non-finite vector", () => {
  assert.equal(constellationForGalacticPosition(NaN, 0, 0), null);
});

// --- Oracle: agreement against stars-names.json's own `con` field ---------
//
// docs/review-2026-09-09.md's task brief: "run your computed constellation
// against all 6,766 [named stars with a real `con`] and report the
// agreement rate. It should be very high; investigate any systematic
// disagreement rather than waving it off." This test does exactly that
// against the real, checked-in catalog files (skips gracefully if they
// aren't present, e.g. in a checkout that hasn't fetched LFS-style data
// assets) and asserts a floor well below the measured rate so a real
// regression still fails the suite.

const ABBR_TO_NAME: Record<string, string> = {
  And: "Andromeda", Ant: "Antlia", Aps: "Apus", Aql: "Aquila", Aqr: "Aquarius", Ara: "Ara", Ari: "Aries",
  Aur: "Auriga", Boo: "Boötes", CMa: "Canis Major", CMi: "Canis Minor", CVn: "Canes Venatici", Cae: "Caelum",
  Cam: "Camelopardalis", Cap: "Capricornus", Car: "Carina", Cas: "Cassiopeia", Cen: "Centaurus", Cep: "Cepheus",
  Cet: "Cetus", Cha: "Chamaeleon", Cir: "Circinus", Cnc: "Cancer", Col: "Columba", Com: "Coma Berenices",
  CrA: "Corona Australis", CrB: "Corona Borealis", Crt: "Crater", Cru: "Crux", Crv: "Corvus", Cyg: "Cygnus",
  Del: "Delphinus", Dor: "Dorado", Dra: "Draco", Equ: "Equuleus", Eri: "Eridanus", For: "Fornax", Gem: "Gemini",
  Gru: "Grus", Her: "Hercules", Hor: "Horologium", Hya: "Hydra", Hyi: "Hydrus", Ind: "Indus", LMi: "Leo Minor",
  Lac: "Lacerta", Leo: "Leo", Lep: "Lepus", Lib: "Libra", Lup: "Lupus", Lyn: "Lynx", Lyr: "Lyra", Men: "Mensa",
  Mic: "Microscopium", Mon: "Monoceros", Mus: "Musca", Nor: "Norma", Oct: "Octans", Oph: "Ophiuchus", Ori: "Orion",
  Pav: "Pavo", Peg: "Pegasus", Per: "Perseus", Phe: "Phoenix", Pic: "Pictor", PsA: "Piscis Austrinus", Psc: "Pisces",
  Pup: "Puppis", Pyx: "Pyxis", Ret: "Reticulum", Scl: "Sculptor", Sco: "Scorpius", Sct: "Scutum", Ser: "Serpens",
  Sex: "Sextans", Sge: "Sagitta", Sgr: "Sagittarius", Tau: "Taurus", Tel: "Telescopium", TrA: "Triangulum Australe",
  Tri: "Triangulum", Tuc: "Tucana", UMa: "Ursa Major", UMi: "Ursa Minor", Vel: "Vela", Vir: "Virgo", Vol: "Volans",
  Vul: "Vulpecula",
};

interface NamedEntry {
  i: number;
  name?: string;
  bayer?: string;
  flam?: string;
  con?: string;
}
interface NamesFile {
  named: NamedEntry[];
}

function loadOracleAgreement(): { total: number; agree: number; disagreements: { label: string; expect: string; got: string | null }[] } | null {
  const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
  const namesPath = path.join(repoRoot, "public", "data", "stars-names.json");
  const binPath = path.join(repoRoot, "public", "data", "stars-full.bin");
  if (!fs.existsSync(namesPath) || !fs.existsSync(binPath)) return null;

  const names = JSON.parse(fs.readFileSync(namesPath, "utf-8")) as NamesFile;
  const nodeBuf = fs.readFileSync(binPath);
  const buf = nodeBuf.buffer.slice(nodeBuf.byteOffset, nodeBuf.byteOffset + nodeBuf.byteLength) as ArrayBuffer;
  const dv = new DataView(buf);
  const n = dv.getUint32(8, true);
  let off = 12;
  const pos = new Float32Array(buf, off, n * 3);
  off += n * 3 * 4 + n * 4 * 4; // skip dist, distErr, mag, absmag
  off += n * 4; // skip ci
  const nameIdx = new Int32Array(buf, off, n);

  const starForNameIdx = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const ni = nameIdx[i];
    if (ni >= 0 && !starForNameIdx.has(ni)) starForNameIdx.set(ni, i);
  }

  let total = 0;
  let agree = 0;
  const disagreements: { label: string; expect: string; got: string | null }[] = [];
  for (let k = 0; k < names.named.length; k++) {
    const entry = names.named[k];
    if (!entry.con) continue;
    const starI = starForNameIdx.get(k);
    if (starI === undefined) continue;
    const expect = ABBR_TO_NAME[entry.con] ?? entry.con;
    total++;
    const got = constellationForGalacticPosition(pos[starI * 3], pos[starI * 3 + 1], pos[starI * 3 + 2]);
    if (got === expect) {
      agree++;
    } else {
      disagreements.push({ label: entry.name ?? entry.bayer ?? entry.flam ?? `#${k}`, expect, got });
    }
  }
  return { total, agree, disagreements };
}

test("constellationForGalacticPosition agrees with stars-names.json's `con` oracle for effectively every one of the 6,766 named stars", () => {
  const result = loadOracleAgreement();
  if (!result) {
    console.warn("skipping oracle test: public/data/stars-names.json or stars-full.bin not found");
    return;
  }
  const rate = result.agree / result.total;
  console.log(
    `constellation oracle: ${result.agree}/${result.total} agree (${(rate * 100).toFixed(3)}%), ` +
      `${result.disagreements.length} disagreement(s): ` +
      result.disagreements.map((d) => `${d.label} (expected ${d.expect}, got ${d.got})`).join("; "),
  );
  assert.equal(result.total, 6766, "oracle size should match the measured 6,766 named stars with a real `con`");
  // Measured rate is 99.97% (6764/6766); the two known disagreements are not
  // bugs (see constellations.ts's oracle investigation in the task report):
  // one is the well-known Rho Aquilae case (its Bayer designation is
  // historically "Aql", but the 1930 Delporte/Roman boundary genuinely
  // places it in Delphinus — this test's own answer is the astronomically
  // correct one), the other is a hairline (~32 arcsecond) boundary case
  // consistent with proper motion between the catalog's photometric epoch
  // and the position used here. A floor of 99.9% still fails on any real
  // regression.
  assert.ok(rate >= 0.999, `oracle agreement rate ${(rate * 100).toFixed(3)}% is below the 99.9% floor`);
});
