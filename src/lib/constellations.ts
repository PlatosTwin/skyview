/**
 * Which IAU constellation a star sits in, computed from its actual sky
 * position rather than read from `stars-names.json` (which only carries a
 * `con` field for the 6,766 stars that also have a proper/Bayer/Flamsteed
 * name or Gliese designation — 1.6% of the catalog; see
 * docs/review-2026-09-09.md and this repo's own measurement of that gap).
 * Every star has a position, so this covers effectively every star instead.
 *
 * Pipeline, run at render time for the handful of stars a page actually
 * shows (never at build time, and never stored back into the `.bin` files —
 * see the AGENTS task brief this module was written for):
 *
 *   1. galactic cartesian (x,y,z, as stored in `stars.pos`) -> equatorial
 *      J2000 unit vector, by inverting the same rotation
 *      `scripts/build-stars.mjs` used to build `pos` in the first place
 *      (`equatorialUnitFromGalacticJ2000`).
 *   2. precess that J2000 position to the B1875.0 equinox
 *      (`precessJ2000ToB1875`) — the equinox the IAU's official
 *      constellation boundaries are defined against.
 *   3. look up the B1875 RA/Dec against the Roman (1987) boundary table
 *      (`lookupConstellationAbbrev`), the same ~360-row list ("Identification
 *      of a Constellation From Position", Publ. Astron. Soc. Pacific 99,
 *      695-699) used by SIMBAD, astropy, and effectively every other catalog
 *      tool that answers this question.
 *
 * Steps 1-3 are each exported separately so they can be tested in isolation
 * against known values (galactic-centre/Sirius round-trip for step 1; the
 * reference program's own worked examples for steps 2-3 combined); the
 * combined pipeline is `constellationForGalacticPosition`.
 */

// ---------------------------------------------------------------------------
// 1. Galactic -> equatorial J2000
// ---------------------------------------------------------------------------

const D2R = Math.PI / 180;

// Defining angles of the galactic coordinate system (IAU 1958), identical to
// the constants `scripts/build-stars.mjs` uses to build `pos` — duplicated
// here (rather than imported) because that script is out of this module's
// ownership and this file must never depend on Node-only build tooling. Kept
// in sync by `constellations.test.ts`, which reproduces that script's own
// galactic-centre/Sirius sanity check through this module's inverse.
const RA_NGP = 192.85948 * D2R;
const DEC_NGP = 27.12825 * D2R;
const L_NCP = 122.93192 * D2R;

/** Same construction as `buildGalacticRotationMatrix` in
 * `scripts/build-stars.mjs`: column i is the galactic-frame image of the
 * i-th equatorial unit vector, so `[xg,yg,zg]^T = GAL_MATRIX * [xe,ye,ze]^T`. */
function buildGalacticRotationMatrix(): number[][] {
  function eqUnitToGal(raRad: number, decRad: number): [number, number, number] {
    const b = Math.asin(
      Math.sin(decRad) * Math.sin(DEC_NGP) +
        Math.cos(decRad) * Math.cos(DEC_NGP) * Math.cos(raRad - RA_NGP),
    );
    const l =
      L_NCP -
      Math.atan2(
        Math.cos(decRad) * Math.sin(raRad - RA_NGP),
        Math.cos(DEC_NGP) * Math.sin(decRad) - Math.sin(DEC_NGP) * Math.cos(decRad) * Math.cos(raRad - RA_NGP),
      );
    return [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)];
  }
  const col0 = eqUnitToGal(0, 0);
  const col1 = eqUnitToGal(Math.PI / 2, 0);
  const col2 = eqUnitToGal(0, Math.PI / 2);
  return [
    [col0[0], col1[0], col2[0]],
    [col0[1], col1[1], col2[1]],
    [col0[2], col1[2], col2[2]],
  ];
}

const GAL_MATRIX = buildGalacticRotationMatrix();

/**
 * Galactic unit vector -> equatorial J2000 unit vector. `GAL_MATRIX` is
 * orthogonal (built from three orthonormal basis images), so its inverse is
 * its transpose: `equatorial = GAL_MATRIX^T * galactic`.
 */
export function equatorialUnitFromGalacticJ2000(
  xg: number,
  yg: number,
  zg: number,
): [number, number, number] {
  const m = GAL_MATRIX;
  return [
    m[0][0] * xg + m[1][0] * yg + m[2][0] * zg,
    m[0][1] * xg + m[1][1] * yg + m[2][1] * zg,
    m[0][2] * xg + m[1][2] * yg + m[2][2] * zg,
  ];
}

// ---------------------------------------------------------------------------
// 2. Precession, J2000.0 -> B1875.0
// ---------------------------------------------------------------------------

/**
 * Herget precession (see p.9 of Publ. Cincinnati Obs. No. 24), the method
 * Roman (1987) ships alongside the boundary table specifically so positions
 * at another equinox can be precessed to the 1875.0 the table is defined
 * against. Ported term-for-term from the reference `program.c` distributed
 * with the data (`HGTPRC`, CDS VI/42) rather than re-derived, so the
 * arithmetic matches exactly. `EP1`/`EP2` are fixed at 2000.0/1875.0 here
 * (this module only ever precesses one direction), so the rotation matrix
 * below is a module-scope constant computed once instead of recomputed per
 * call the way the reference implementation (which supports arbitrary
 * epoch pairs) does it.
 */
const EP1 = 2000;
const EP2 = 1875;

function buildPrecessionMatrix(ep1: number, ep2: number): number[][] {
  const CSR = D2R / 3600;
  const T = 0.001 * (ep2 - ep1);
  const ST = 0.001 * (ep1 - 1900);
  const A = CSR * T * (23042.53 + ST * (139.75 + 0.06 * ST) + T * (30.23 - 0.27 * ST + 18.0 * T));
  const B = CSR * T * T * (79.27 + 0.66 * ST + 0.32 * T) + A;
  const C = CSR * T * (20046.85 - ST * (85.33 + 0.37 * ST) + T * (-42.67 - 0.37 * ST - 41.8 * T));
  const sinA = Math.sin(A);
  const sinB = Math.sin(B);
  const sinC = Math.sin(C);
  const cosA = Math.cos(A);
  const cosB = Math.cos(B);
  const cosC = Math.cos(C);
  return [
    [cosA * cosB * cosC - sinA * sinB, -cosA * sinB - sinA * cosB * cosC, -cosB * sinC],
    [sinA * cosB + cosA * sinB * cosC, cosA * cosB - sinA * sinB * cosC, -sinB * sinC],
    [cosA * sinC, -sinA * sinC, cosC],
  ];
}

const PRECESSION_J2000_TO_B1875 = buildPrecessionMatrix(EP1, EP2);

/** Precess a J2000.0 mean-place equatorial unit vector to B1875.0, via the
 * fixed rotation matrix above (`X2 = R * X1`, exactly as `HGTPRC` computes
 * it). */
export function precessJ2000ToB1875(
  xe: number,
  ye: number,
  ze: number,
): [number, number, number] {
  const r = PRECESSION_J2000_TO_B1875;
  return [
    r[0][0] * xe + r[0][1] * ye + r[0][2] * ze,
    r[1][0] * xe + r[1][1] * ye + r[1][2] * ze,
    r[2][0] * xe + r[2][1] * ye + r[2][2] * ze,
  ];
}

// ---------------------------------------------------------------------------
// 3. Roman (1987) boundary table lookup
// ---------------------------------------------------------------------------

/**
 * The Roman (1987) constellation-boundary table, "Identification of a
 * Constellation From Position" (Publ. Astron. Soc. Pacific 99, 695-699),
 * fetched verbatim from CDS VizieR catalog VI/42 (`data.dat`,
 * cdsarc.cds.unistra.fr/ftp/VI/42/data.dat, 357 records). Columns:
 * RA_low, RA_up (decimal hours, B1875.0), DE_low (degrees, B1875.0),
 * three-letter constellation abbreviation. Rows are in the file's original
 * order — declination descending, then by the eastern terminus of each
 * declination arc — which is what makes the simple top-to-bottom scan in
 * `lookupConstellationAbbrev` below correct (see its doc comment): this is
 * the exact same data, in the exact same order, that the reference `program.c`
 * shipped with VI/42 scans.
 */
const BOUNDARY_TABLE = `
  0.0000 24.0000  88.0000 UMi
  8.0000 14.5000  86.5000 UMi
 21.0000 23.0000  86.1667 UMi
 18.0000 21.0000  86.0000 UMi
  0.0000  8.0000  85.0000 Cep
  9.1667 10.6667  82.0000 Cam
  0.0000  5.0000  80.0000 Cep
 10.6667 14.5000  80.0000 Cam
 17.5000 18.0000  80.0000 UMi
 20.1667 21.0000  80.0000 Dra
  0.0000  3.5083  77.0000 Cep
 11.5000 13.5833  77.0000 Cam
 16.5333 17.5000  75.0000 UMi
 20.1667 20.6667  75.0000 Cep
  7.9667  9.1667  73.5000 Cam
  9.1667 11.3333  73.5000 Dra
 13.0000 16.5333  70.0000 UMi
  3.1000  3.4167  68.0000 Cas
 20.4167 20.6667  67.0000 Dra
 11.3333 12.0000  66.5000 Dra
  0.0000  0.3333  66.0000 Cep
 14.0000 15.6667  66.0000 UMi
 23.5833 24.0000  66.0000 Cep
 12.0000 13.5000  64.0000 Dra
 13.5000 14.4167  63.0000 Dra
 23.1667 23.5833  63.0000 Cep
  6.1000  7.0000  62.0000 Cam
 20.0000 20.4167  61.5000 Dra
 20.5367 20.6000  60.9167 Cep
  7.0000  7.9667  60.0000 Cam
  7.9667  8.4167  60.0000 UMa
 19.7667 20.0000  59.5000 Dra
 20.0000 20.5367  59.5000 Cep
 22.8667 23.1667  59.0833 Cep
  0.0000  2.4333  58.5000 Cas
 19.4167 19.7667  58.0000 Dra
  1.7000  1.9083  57.5000 Cas
  2.4333  3.1000  57.0000 Cas
  3.1000  3.1667  57.0000 Cam
 22.3167 22.8667  56.2500 Cep
  5.0000  6.1000  56.0000 Cam
 14.0333 14.4167  55.5000 UMa
 14.4167 19.4167  55.5000 Dra
  3.1667  3.3333  55.0000 Cam
 22.1333 22.3167  55.0000 Cep
 20.6000 21.9667  54.8333 Cep
  0.0000  1.7000  54.0000 Cas
  6.1000  6.5000  54.0000 Lyn
 12.0833 13.5000  53.0000 UMa
 15.2500 15.7500  53.0000 Dra
 21.9667 22.1333  52.7500 Cep
  3.3333  5.0000  52.5000 Cam
 22.8667 23.3333  52.5000 Cas
 15.7500 17.0000  51.5000 Dra
  2.0417  2.5167  50.5000 Per
 17.0000 18.2333  50.5000 Dra
  0.0000  1.3667  50.0000 Cas
  1.3667  1.6667  50.0000 Per
  6.5000  6.8000  50.0000 Lyn
 23.3333 24.0000  50.0000 Cas
 13.5000 14.0333  48.5000 UMa
  0.0000  1.1167  48.0000 Cas
 23.5833 24.0000  48.0000 Cas
 18.1750 18.2333  47.5000 Her
 18.2333 19.0833  47.5000 Dra
 19.0833 19.1667  47.5000 Cyg
  1.6667  2.0417  47.0000 Per
  8.4167  9.1667  47.0000 UMa
  0.1667  0.8667  46.0000 Cas
 12.0000 12.0833  45.0000 UMa
  6.8000  7.3667  44.5000 Lyn
 21.9083 21.9667  44.0000 Cyg
 21.8750 21.9083  43.7500 Cyg
 19.1667 19.4000  43.5000 Cyg
  9.1667 10.1667  42.0000 UMa
 10.1667 10.7833  40.0000 UMa
 15.4333 15.7500  40.0000 Boo
 15.7500 16.3333  40.0000 Her
  9.2500  9.5833  39.7500 Lyn
  0.0000  2.5167  36.7500 And
  2.5167  2.5667  36.7500 Per
 19.3583 19.4000  36.5000 Lyr
  4.5000  4.6917  36.0000 Per
 21.7333 21.8750  36.0000 Cyg
 21.8750 22.0000  36.0000 Lac
  6.5333  7.3667  35.5000 Aur
  7.3667  7.7500  35.5000 Lyn
  0.0000  2.0000  35.0000 And
 22.0000 22.8167  35.0000 Lac
 22.8167 22.8667  34.5000 Lac
 22.8667 23.5000  34.5000 And
  2.5667  2.7167  34.0000 Per
 10.7833 11.0000  34.0000 UMa
 12.0000 12.3333  34.0000 CVn
  7.7500  9.2500  33.5000 Lyn
  9.2500  9.8833  33.5000 LMi
  0.7167  1.4083  33.0000 And
 15.1833 15.4333  33.0000 Boo
 23.5000 23.7500  32.0833 And
 12.3333 13.2500  32.0000 CVn
 23.7500 24.0000  31.3333 And
 13.9583 14.0333  30.7500 CVn
  2.4167  2.7167  30.6667 Tri
  2.7167  4.5000  30.6667 Per
  4.5000  4.7500  30.0000 Aur
 18.1750 19.3583  30.0000 Lyr
 11.0000 12.0000  29.0000 UMa
 19.6667 20.9167  29.0000 Cyg
  4.7500  5.8833  28.5000 Aur
  9.8833 10.5000  28.5000 LMi
 13.2500 13.9583  28.5000 CVn
  0.0000  0.0667  28.0000 And
  1.4083  1.6667  28.0000 Tri
  5.8833  6.5333  28.0000 Aur
  7.8833  8.0000  28.0000 Gem
 20.9167 21.7333  28.0000 Cyg
 19.2583 19.6667  27.5000 Cyg
  1.9167  2.4167  27.2500 Tri
 16.1667 16.3333  27.0000 CrB
 15.0833 15.1833  26.0000 Boo
 15.1833 16.1667  26.0000 CrB
 18.3667 18.8667  26.0000 Lyr
 10.7500 11.0000  25.5000 LMi
 18.8667 19.2583  25.5000 Lyr
  1.6667  1.9167  25.0000 Tri
  0.7167  0.8500  23.7500 Psc
 10.5000 10.7500  23.5000 LMi
 21.2500 21.4167  23.5000 Vul
  5.7000  5.8833  22.8333 Tau
  0.0667  0.1417  22.0000 And
 15.9167 16.0333  22.0000 Ser
  5.8833  6.2167  21.5000 Gem
 19.8333 20.2500  21.2500 Vul
 18.8667 19.2500  21.0833 Vul
  0.1417  0.8500  21.0000 And
 20.2500 20.5667  20.5000 Vul
  7.8083  7.8833  20.0000 Gem
 20.5667 21.2500  19.5000 Vul
 19.2500 19.8333  19.1667 Vul
  3.2833  3.3667  19.0000 Ari
 18.8667 19.0000  18.5000 Sge
  5.7000  5.7667  18.0000 Ori
  6.2167  6.3083  17.5000 Gem
 19.0000 19.8333  16.1667 Sge
  4.9667  5.3333  16.0000 Tau
 15.9167 16.0833  16.0000 Her
 19.8333 20.2500  15.7500 Sge
  4.6167  4.9667  15.5000 Tau
  5.3333  5.6000  15.5000 Tau
 12.8333 13.5000  15.0000 Com
 17.2500 18.2500  14.3333 Her
 11.8667 12.8333  14.0000 Com
  7.5000  7.8083  13.5000 Gem
 16.7500 17.2500  12.8333 Her
  0.0000  0.1417  12.5000 Peg
  5.6000  5.7667  12.5000 Tau
  7.0000  7.5000  12.5000 Gem
 21.1167 21.3333  12.5000 Peg
  6.3083  6.9333  12.0000 Gem
 18.2500 18.8667  12.0000 Her
 20.8750 21.0500  11.8333 Del
 21.0500 21.1167  11.8333 Peg
 11.5167 11.8667  11.0000 Leo
  6.2417  6.3083  10.0000 Ori
  6.9333  7.0000  10.0000 Gem
  7.8083  7.9250  10.0000 Cnc
 23.8333 24.0000  10.0000 Peg
  1.6667  3.2833   9.9167 Ari
 20.1417 20.3000   8.5000 Del
 13.5000 15.0833   8.0000 Boo
 22.7500 23.8333   7.5000 Peg
  7.9250  9.2500   7.0000 Cnc
  9.2500 10.7500   7.0000 Leo
 18.2500 18.6622   6.2500 Oph
 18.6622 18.8667   6.2500 Aql
 20.8333 20.8750   6.0000 Del
  7.0000  7.0167   5.5000 CMi
 18.2500 18.4250   4.5000 Ser
 16.0833 16.7500   4.0000 Her
 18.2500 18.4250   3.0000 Oph
 21.4667 21.6667   2.7500 Peg
  0.0000  2.0000   2.0000 Psc
 18.5833 18.8667   2.0000 Ser
 20.3000 20.8333   2.0000 Del
 20.8333 21.3333   2.0000 Equ
 21.3333 21.4667   2.0000 Peg
 22.0000 22.7500   2.0000 Peg
 21.6667 22.0000   1.7500 Peg
  7.0167  7.2000   1.5000 CMi
  3.5833  4.6167   0.0000 Tau
  4.6167  4.6667   0.0000 Ori
  7.2000  8.0833   0.0000 CMi
 14.6667 15.0833   0.0000 Vir
 17.8333 18.2500   0.0000 Oph
  2.6500  3.2833 -01.7500 Cet
  3.2833  3.5833 -01.7500 Tau
 15.0833 16.2667 -03.2500 Ser
  4.6667  5.0833 -04.0000 Ori
  5.8333  6.2417 -04.0000 Ori
 17.8333 17.9667 -04.0000 Ser
 18.2500 18.5833 -04.0000 Ser
 18.5833 18.8667 -04.0000 Aql
 22.7500 23.8333 -04.0000 Psc
 10.7500 11.5167 -06.0000 Leo
 11.5167 11.8333 -06.0000 Vir
  0.0000 00.3333 -07.0000 Psc
 23.8333 24.0000 -07.0000 Psc
 14.2500 14.6667 -08.0000 Vir
 15.9167 16.2667 -08.0000 Oph
 20.0000 20.5333 -09.0000 Aql
 21.3333 21.8667 -09.0000 Aqr
 17.1667 17.9667 -10.0000 Oph
  5.8333  8.0833 -11.0000 Mon
  4.9167  5.0833 -11.0000 Eri
  5.0833  5.8333 -11.0000 Ori
  8.0833  8.3667 -11.0000 Hya
  9.5833 10.7500 -11.0000 Sex
 11.8333 12.8333 -11.0000 Vir
 17.5833 17.6667 -11.6667 Oph
 18.8667 20.0000 -12.0333 Aql
  4.8333  4.9167 -14.5000 Eri
 20.5333 21.3333 -15.0000 Aqr
 17.1667 18.2500 -16.0000 Ser
 18.2500 18.8667 -16.0000 Sct
  8.3667  8.5833 -17.0000 Hya
 16.2667 16.3750 -18.2500 Oph
  8.5833  9.0833 -19.0000 Hya
 10.7500 10.8333 -19.0000 Crt
 16.2667 16.3750 -19.2500 Sco
 15.6667 15.9167 -20.0000 Lib
 12.5833 12.8333 -22.0000 Crv
 12.8333 14.2500 -22.0000 Vir
  9.0833  9.7500 -24.0000 Hya
  1.6667  2.6500 -24.3833 Cet
  2.6500  3.7500 -24.3833 Eri
 10.8333 11.8333 -24.5000 Crt
 11.8333 12.5833 -24.5000 Crv
 14.2500 14.9167 -24.5000 Lib
 16.2667 16.7500 -24.5833 Oph
  0.0000  1.6667 -25.5000 Cet
 21.3333 21.8667 -25.5000 Cap
 21.8667 23.8333 -25.5000 Aqr
 23.8333 24.0000 -25.5000 Cet
  9.7500 10.2500 -26.5000 Hya
  4.7000  4.8333 -27.2500 Eri
  4.8333  6.1167 -27.2500 Lep
 20.0000 21.3333 -28.0000 Cap
 10.2500 10.5833 -29.1667 Hya
 12.5833 14.9167 -29.5000 Hya
 14.9167 15.6667 -29.5000 Lib
 15.6667 16.0000 -29.5000 Sco
  4.5833  4.7000 -30.0000 Eri
 16.7500 17.6000 -30.0000 Oph
 17.6000 17.8333 -30.0000 Sgr
 10.5833 10.8333 -31.1667 Hya
  6.1167  7.3667 -33.0000 CMa
 12.2500 12.5833 -33.0000 Hya
 10.8333 12.2500 -35.0000 Hya
  3.5000  3.7500 -36.0000 For
  8.3667  9.3667 -36.7500 Pyx
  4.2667  4.5833 -37.0000 Eri
 17.8333 19.1667 -37.0000 Sgr
 21.3333 23.0000 -37.0000 PsA
 23.0000 23.3333 -37.0000 Scl
  3.0000  3.5000 -39.5833 For
  9.3667 11.0000 -39.7500 Ant
  0.0000  1.6667 -40.0000 Scl
  1.6667  3.0000 -40.0000 For
  3.8667  4.2667 -40.0000 Eri
 23.3333 24.0000 -40.0000 Scl
 14.1667 14.9167 -42.0000 Cen
 15.6667 16.0000 -42.0000 Lup
 16.0000 16.4208 -42.0000 Sco
  4.8333  5.0000 -43.0000 Cae
  5.0000  6.5833 -43.0000 Col
  8.0000  8.3667 -43.0000 Pup
  3.4167  3.8667 -44.0000 Eri
 16.4208 17.8333 -45.5000 Sco
 17.8333 19.1667 -45.5000 CrA
 19.1667 20.3333 -45.5000 Sgr
 20.3333 21.3333 -45.5000 Mic
  3.0000  3.4167 -46.0000 Eri
  4.5000  4.8333 -46.5000 Cae
 15.3333 15.6667 -48.0000 Lup
  0.0000  2.3333 -48.1667 Phe
  2.6667  3.0000 -49.0000 Eri
  4.0833  4.2667 -49.0000 Hor
  4.2667  4.5000 -49.0000 Cae
 21.3333 22.0000 -50.0000 Gru
  6.0000  8.0000 -50.7500 Pup
  8.0000  8.1667 -50.7500 Vel
  2.4167  2.6667 -51.0000 Eri
  3.8333  4.0833 -51.0000 Hor
  0.0000  1.8333 -51.5000 Phe
  6.0000  6.1667 -52.5000 Car
  8.1667  8.4500 -53.0000 Vel
  3.5000  3.8333 -53.1667 Hor
  3.8333  4.0000 -53.1667 Dor
  0.0000  1.5833 -53.5000 Phe
  2.1667  2.4167 -54.0000 Eri
  4.5000  5.0000 -54.0000 Pic
 15.0500 15.3333 -54.0000 Lup
  8.4500  8.8333 -54.5000 Vel
  6.1667  6.5000 -55.0000 Car
 11.8333 12.8333 -55.0000 Cen
 14.1667 15.0500 -55.0000 Lup
 15.0500 15.3333 -55.0000 Nor
  4.0000  4.3333 -56.5000 Dor
  8.8333 11.0000 -56.5000 Vel
 11.0000 11.2500 -56.5000 Cen
 17.5000 18.0000 -57.0000 Ara
 18.0000 20.3333 -57.0000 Tel
 22.0000 23.3333 -57.0000 Gru
  3.2000  3.5000 -57.5000 Hor
  5.0000  5.5000 -57.5000 Pic
  6.5000  6.8333 -58.0000 Car
  0.0000  1.3333 -58.5000 Phe
  1.3333  2.1667 -58.5000 Eri
 23.3333 24.0000 -58.5000 Phe
  4.3333  4.5833 -59.0000 Dor
 15.3333 16.4208 -60.0000 Nor
 20.3333 21.3333 -60.0000 Ind
  5.5000  6.0000 -61.0000 Pic
 15.1667 15.3333 -61.0000 Cir
 16.4208 16.5833 -61.0000 Ara
 14.9167 15.1667 -63.5833 Cir
 16.5833 16.7500 -63.5833 Ara
  6.0000  6.8333 -64.0000 Pic
  6.8333  9.0333 -64.0000 Car
 11.2500 11.8333 -64.0000 Cen
 11.8333 12.8333 -64.0000 Cru
 12.8333 14.5333 -64.0000 Cen
 13.5000 13.6667 -65.0000 Cir
 16.7500 16.8333 -65.0000 Ara
  2.1667  3.2000 -67.5000 Hor
  3.2000  4.5833 -67.5000 Ret
 14.7500 14.9167 -67.5000 Cir
 16.8333 17.5000 -67.5000 Ara
 17.5000 18.0000 -67.5000 Pav
 22.0000 23.3333 -67.5000 Tuc
  4.5833  6.5833 -70.0000 Dor
 13.6667 14.7500 -70.0000 Cir
 14.7500 17.0000 -70.0000 TrA
  0.0000  1.3333 -75.0000 Tuc
  3.5000  4.5833 -75.0000 Hyi
  6.5833  9.0333 -75.0000 Vol
  9.0333 11.2500 -75.0000 Car
 11.2500 13.6667 -75.0000 Mus
 18.0000 21.3333 -75.0000 Pav
 21.3333 23.3333 -75.0000 Ind
 23.3333 24.0000 -75.0000 Tuc
  0.7500  1.3333 -76.0000 Tuc
  0.0000  3.5000 -82.5000 Hyi
  7.6667 13.6667 -82.5000 Cha
 13.6667 18.0000 -82.5000 Aps
  3.5000  7.6667 -85.0000 Men
  0.0000 24.0000 -90.0000 Oct
`.trim();

interface BoundaryRow {
  raLow: number;
  raUp: number;
  decLow: number;
  abbrev: string;
}

const BOUNDARY_ROWS: BoundaryRow[] = BOUNDARY_TABLE.split("\n").map((line) => {
  const [raLow, raUp, decLow, abbrev] = line.trim().split(/\s+/);
  return { raLow: Number(raLow), raUp: Number(raUp), decLow: Number(decLow), abbrev };
});

/** Full English name for each of the 88 IAU constellation abbreviations
 * used in `BOUNDARY_ROWS`. */
const CONSTELLATION_NAMES: Record<string, string> = {
  And: "Andromeda",
  Ant: "Antlia",
  Aps: "Apus",
  Aql: "Aquila",
  Aqr: "Aquarius",
  Ara: "Ara",
  Ari: "Aries",
  Aur: "Auriga",
  Boo: "Boötes",
  CMa: "Canis Major",
  CMi: "Canis Minor",
  CVn: "Canes Venatici",
  Cae: "Caelum",
  Cam: "Camelopardalis",
  Cap: "Capricornus",
  Car: "Carina",
  Cas: "Cassiopeia",
  Cen: "Centaurus",
  Cep: "Cepheus",
  Cet: "Cetus",
  Cha: "Chamaeleon",
  Cir: "Circinus",
  Cnc: "Cancer",
  Col: "Columba",
  Com: "Coma Berenices",
  CrA: "Corona Australis",
  CrB: "Corona Borealis",
  Crt: "Crater",
  Cru: "Crux",
  Crv: "Corvus",
  Cyg: "Cygnus",
  Del: "Delphinus",
  Dor: "Dorado",
  Dra: "Draco",
  Equ: "Equuleus",
  Eri: "Eridanus",
  For: "Fornax",
  Gem: "Gemini",
  Gru: "Grus",
  Her: "Hercules",
  Hor: "Horologium",
  Hya: "Hydra",
  Hyi: "Hydrus",
  Ind: "Indus",
  LMi: "Leo Minor",
  Lac: "Lacerta",
  Leo: "Leo",
  Lep: "Lepus",
  Lib: "Libra",
  Lup: "Lupus",
  Lyn: "Lynx",
  Lyr: "Lyra",
  Men: "Mensa",
  Mic: "Microscopium",
  Mon: "Monoceros",
  Mus: "Musca",
  Nor: "Norma",
  Oct: "Octans",
  Oph: "Ophiuchus",
  Ori: "Orion",
  Pav: "Pavo",
  Peg: "Pegasus",
  Per: "Perseus",
  Phe: "Phoenix",
  Pic: "Pictor",
  PsA: "Piscis Austrinus",
  Psc: "Pisces",
  Pup: "Puppis",
  Pyx: "Pyxis",
  Ret: "Reticulum",
  Scl: "Sculptor",
  Sco: "Scorpius",
  Sct: "Scutum",
  Ser: "Serpens",
  Sex: "Sextans",
  Sge: "Sagitta",
  Sgr: "Sagittarius",
  Tau: "Taurus",
  Tel: "Telescopium",
  TrA: "Triangulum Australe",
  Tri: "Triangulum",
  Tuc: "Tucana",
  UMa: "Ursa Major",
  UMi: "Ursa Minor",
  Vel: "Vela",
  Vir: "Virgo",
  Vol: "Volans",
  Vul: "Vulpecula",
};

/**
 * Find which boundary row a B1875.0 RA/Dec falls in. `raHours` must already
 * be wrapped into [0, 24). Returns the three-letter abbreviation, or null in
 * the (should-be-unreachable, since the table tiles the whole sky) case of
 * no match.
 *
 * This replicates the reference `program.c`'s search exactly: a plain
 * top-to-bottom scan of the table in its original order, returning the
 * *first* row whose RA range contains the point and whose southern
 * declination bound is at or below it. That is correct — not merely
 * "good enough" — specifically because the table's original order already
 * sorts by declination descending (per VI/42's own description: "listed in
 * order of declination and then by the eastern terminus of each declination
 * arc"): the first matching row encountered while scanning top-down is
 * necessarily the one with the *greatest* `decLow` satisfying `decLow <=
 * dec` for that RA, i.e. the innermost (northernmost) enclosing boundary —
 * exactly the constellation the point is in.
 */
export function lookupConstellationAbbrev(raHours: number, decDeg: number): string | null {
  for (const row of BOUNDARY_ROWS) {
    if (row.decLow <= decDeg && row.raLow <= raHours && raHours < row.raUp) {
      return row.abbrev;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Full pipeline
// ---------------------------------------------------------------------------

/** Clamp to [-1, 1] before `Math.asin` — normalizing a Float32-precision
 * vector can leave the z-component a hair past ±1 by rounding, which would
 * otherwise make `asin` return `NaN`. */
function clampUnit(v: number): number {
  return v < -1 ? -1 : v > 1 ? 1 : v;
}

/**
 * The full pipeline: galactic cartesian (ly, any scale — only the direction
 * matters) -> full English constellation name, or null when `x,y,z` is a
 * zero (or non-finite) vector, which has no direction to look up (the only
 * real-world case is a star placed exactly at the origin, which should never
 * happen for anything but the Sun itself).
 */
export function constellationForGalacticPosition(x: number, y: number, z: number): string | null {
  const r = Math.hypot(x, y, z);
  if (!(r > 0)) return null;

  const [ex, ey, ez] = equatorialUnitFromGalacticJ2000(x / r, y / r, z / r);
  const [px, py, pz] = precessJ2000ToB1875(ex, ey, ez);

  let raRad = Math.atan2(py, px);
  if (raRad < 0) raRad += 2 * Math.PI;
  const raHours = raRad / (Math.PI / 12);
  const decDeg = Math.asin(clampUnit(pz)) / D2R;

  const abbrev = lookupConstellationAbbrev(raHours >= 24 ? raHours - 24 : raHours, decDeg);
  return abbrev ? (CONSTELLATION_NAMES[abbrev] ?? abbrev) : null;
}
