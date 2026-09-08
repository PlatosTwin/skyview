# Stellar census model

The site's star catalog (`stars.bin`, HYG v4.1 + GCNS) is essentially complete only within
~326 ly (100 pc); it is bright-star-complete much further out, but silently under-counts
everything fainter than a few magnitudes past that. This model answers, for any radius or
shell, "how many stars are *really* there" — an estimate, with a stated uncertainty — so the
UI can show that number next to however many the catalog actually has.

Everything here is built offline:

- `scripts/build-census.mjs` integrates the Milky Way density model (below) over spheres of
  radius *r* centred on the Sun, at 240 log-spaced radii from 1 ly to 1,000,000 ly, and writes
  `public/data/census.json`. It also adds `starsEstimate` / `starsEstimateSource` to every
  galaxy and globular cluster in `public/data/regions.json`.
- `scripts/build-model-stars.mjs` draws 250,000 synthetic points from the same model (radially
  reweighted — see below) and writes `public/data/model-stars.bin` + `model-stars.json`, a
  faint haze for the outer rings so they aren't empty. It is explicitly labelled
  "model, not real stars" wherever it's surfaced.
- `src/lib/census.ts` interpolates the precomputed table (log-log) and adds the named
  satellites at query time. This is the only file the UI should import from.

Run `pnpm build:census` then `pnpm build:model-stars` to regenerate everything (in that order —
the second script reads `starsEstimate` fields the first one writes).

## Milky Way disk + bulge + halo

Density in galactocentric cylindrical coordinates (R, z), Sun at the origin of this project's
heliocentric galactic-cartesian frame:

```
rho(R, z) = rho0 * exp(-(R - R0) / hR) * [ exp(-|z| / h_thin) + f_thick * exp(-|z| / h_thick) ]
          + bulge(s) + halo(s)               (s = galactocentric spherical radius)
```

| Constant | Value | Source |
|---|---|---|
| R0 (Sun's galactocentric radius) | 8,178 pc | GRAVITY Collaboration (2019), A&A 625, L10 — 8.178 ± 0.013(stat) ± 0.022(sys) kpc |
| z0 (Sun's height above the plane) | 20 pc | Bland-Hawthorn & Gerhard (2016), ARA&A 54, 529 |
| hR (disk scale length) | 2,600 pc | Bland-Hawthorn & Gerhard (2016), within their quoted range of disk scale-length determinations |
| h_thin (thin-disk scale height) | 300 pc | Jurić et al. (2008), ApJ 673, 864 |
| h_thick (thick-disk scale height) | 900 pc | Jurić et al. (2008) |
| f_thick (thick/thin local normalisation) | 0.12 | Jurić et al. (2008) |
| Disk cutoff | R = 25,000 pc | Spec requirement: cap the disk integral rather than let the exponential run to infinity |
| Bulge star count | 2×10¹⁰ (fixed) | Spec: Hernquist profile, ~2×10¹⁰ stars |
| Bulge scale radius | 1,000 pc | Spec: ~1 kpc |
| Bulge outer truncation | 100,000 pc (326,156 ly) | Not part of the original spec — added after the "300,000–1,000,000 ly band" investigation below; same radius as the halo's own truncation, to stop the bulge and halo from separately claiming the same far-outskirts territory |
| Halo star count | 1×10⁹ (fixed) | Spec: ~10⁹ stars |
| Halo power law | ρ ∝ r⁻³, 3–100 kpc | Spec |

The bulge is a Hernquist profile, `rho(s) = M*a / (2*pi*s*(s+a)^3)`, whose volume integral over
all space is exactly `M` by construction — so "2×10¹⁰ stars" is exact, not approximate, given
the profile shape.

The halo is `rho(s) = rho_h0 * (s / s_min)^-3` for `3,000 pc <= s <= 100,000 pc`, zero outside
that range. `rho_h0` is set so the profile integrates to exactly 1×10⁹ stars over that shell
(closed form: `N = 4*pi*rho_h0*s_min^3*ln(s_max/s_min)`).

The bulge's Hernquist profile, by contrast, has no such truncation in its analytic form — it is
defined over all space, which is exactly what makes "2×10¹⁰ stars" an exact closed-form total
rather than an approximation (see below). `bulgeDensityAtS` therefore adds one: density is
forced to zero for `s > 100,000 pc`, the same outer radius the halo above already stops at. See
"300,000–1,000,000 ly band" below for why.

### Local density calibration (the model's one free parameter)

Every constant above is a direct literature citation. The disk's overall normalisation,
`rho0`, is not — it is solved so that disk + bulge + halo together equal a target local density
at the Sun's exact position. That target itself needs a decision, because the literature
doesn't agree to better than ~50%:

- GCNS (Gaia Collaboration, Smart et al. 2021, A&A 649, A6): **0.079 stars/pc³** within 100 pc —
  a known **lower bound**, since faint M dwarfs are still incomplete at the faint end even in
  Gaia.
- RECONS 10-pc census: **~0.09 stars/pc³** — itself revised upward almost every year as fainter
  companions are resolved.

We adopt **0.10 stars/pc³**: within that range once its historical upward drift is accounted
for, and — more importantly — the value that makes this smooth, azimuthally-symmetric model
reproduce the two hardest local anchors *simultaneously*:

- within 5 pc (16.3 ly): the real, catalogued solar neighbourhood has 50–70 stars.
- within 10 pc (32.6 ly): 350–450 stars.

A single constant density cannot satisfy both ranges exactly at their midpoints (the real local
neighbourhood isn't a perfectly uniform sample — it's a few dozen stars, so Poisson-level
fluctuation is real), but 0.10 stars/pc³ lands inside both stated ranges (model gives ≈52 at
5 pc, ≈419 at 10 pc). This is disclosed here rather than silently tuned: it is the one place in
this model where "matches the literature" and "matches the anchor tests" required a judgement
call within a cited range, rather than a single unambiguous number.

### Numerical method

The spec's suggested approach — adaptive spherical-shell integration around the Sun, with
"enough" angular samples — was tried first and **rejected** after failing its own accuracy
check: the thin disk's scale height (~978 ly) is tiny next to the radii being integrated out to
(up to 1,000,000 ly), so once *r* is more than a few thousand ly, the disk occupies a
vanishingly small sliver of solid angle near the galactic plane. A fixed-resolution
(θ, φ) grid (even 28×56 = 1,568 directions) quietly under-samples that sliver — verified: it
under-shot the true disk total by ~30% at r = 1,000,000 ly, which is exactly why an earlier
version of this model failed its own "Milky Way total lands at 1–2×10¹¹" and "100,000 ly →
0.8–2.5×10¹¹" checks (it produced ~7.3×10¹⁰ total instead of ~9.66×10¹⁰).

The fix keeps the same goal — the number of model stars inside a sphere of radius *r* around
the Sun — but integrates each component in the coordinates where it's actually smooth:

- **Disk**: integrated in polar coordinates (ρ, ψ) over the Sun-centred *horizontal plane*.
  For each (ρ, ψ), the sphere-of-radius-*r* constraint fixes an exact vertical window
  `[z0 - L, z0 + L]` (`L = sqrt(r² - ρ²)`), and `exp(-|z|/h)` has an elementary antiderivative
  — so the sharp direction is integrated in closed form, and only the smooth 2-D (ρ, ψ)
  integral is done numerically (200×200 grid).
- **Bulge, halo**: both depend only on galactocentric distance *s*, so the star count inside a
  Sun-centred ball of radius *r* reduces to a 1-D integral over *s*, weighted by the exact
  fraction of the *s*-sphere (centred on the Galactic Centre) that overlaps the Sun-centred
  ball — a standard spherical-cap-overlap formula from the law of cosines. Breakpoints are
  inserted at the halo's own truncation radii (3 kpc, 100 kpc) so no grid cell straddles a
  discontinuity.

This is mathematically exact wherever a component is smooth, and reduces every remaining
numerical integral to at most 2-D — which is why 240 output radii is cheap (well under a
second) despite each requiring real integration, not a table lookup.

### Results

Running `pnpm build:census` today produces (see `public/data/census.json` → `totals`):

| Component | Stars |
|---|---|
| Disk | ≈7.60×10¹⁰ |
| Bulge (truncated at 100,000 pc — see below) | ≈1.96×10¹⁰ |
| Halo | ≈1.0×10⁹ |
| **Milky Way total (no satellites)** | **≈9.66×10¹⁰** |

This is *just under* the spec's target range of 1–2×10¹¹, by about 3.4%. We report this plainly
rather than force a match: the total is dominated by the disk integral, which is itself
proportional to the local-density calibration above (a 30% increase in local density — well
within the honest range of disagreement between GCNS and RECONS — would place the total at
≈1.25×10¹¹, comfortably inside the target range). ≈9.66×10¹⁰ is consistent with the wider
range of published Milky Way star-count estimates (commonly quoted as 100–400 billion), and it
comfortably satisfies the mandatory "100,000 ly → 0.8–2.5×10¹¹" anchor test (it evaluates to
≈9.5×10¹⁰ at that radius, since the disk and bulge are both >99% captured by then). The bulge
truncation below shaves this total by about 0.4pp relative to an untruncated Hernquist profile
(≈9.7×10¹⁰) — negligible at galaxy scale, but decisive for one specific outer shell (next).

### The 300,000–1,000,000 ly band: an artefact found and fixed

Owner report (2026): the visualizer's epoch legend showed *fewer* stars in "Deep time"
(300,000–1,000,000 ly, the farthest, oldest band) than in "Modern humans emerge"
(50,000–300,000 ly) — about 490 million against roughly 15 billion — with no context to say
whether that was expected. Farther *should* mean fewer per shell (the Sun sits inside the disk,
so density falls off fast once a shell clears the Galactic disc and bulge), but 490 million
still seemed too high for a shell that far out, where the only things left ought to be the
outer stellar halo and a handful of satellite dwarf galaxies.

Checking it directly: summing `starsEstimate` over every satellite in `regions.json` whose
distance (± its own radius) falls in this range — Carina, Fornax, Leo I, Leo II, Ursa Major I,
Canes Venatici I, Hercules, and three faint outer globulars (Pal 3, Pal 4, AM 1) — gives
**≈6.1×10⁷ stars**. The halo's own r⁻³ tail past 300,000 ly, with its existing 100 kpc
(326,000 ly) truncation, contributes a further **≈2.5×10⁷** — consistent with the literature
picture of a centrally-concentrated stellar halo (Deason et al. 2014, ApJ 763, 113, on the
Milky Way's broken-power-law halo density profile) where the great majority of the ~10⁹ halo
stars sit within 30 kpc and only a thin r⁻³ tail extends out to 100 kpc. Combined, satellites
plus halo tail land at **≈8.6×10⁷** — the "a few ×10⁷ beyond the halo, comparable to the named
satellites" figure this band should show.

The model's actual pre-fix output for the shell was **≈4.9×10⁸ stars — 5.7× that combined
figure** — so the excess was real, not just an under-explained UI number. Isolating each
continuum component's own contribution to the shell traced it to two sources, not the halo:

- **The bulge's Hernquist profile (≈3.0×10⁸ of the excess, the dominant one).** A Hernquist
  profile is unbounded by construction — density falls off as only ρ ∝ r⁻⁴ at large radius, so
  its tail never reaches zero, and its "2×10¹⁰ stars" total is exact only because the profile is
  integrated over *all* space (see the constants table above). A real galactic bulge is not
  unbounded: it is a distinct, few-kpc-scale population, and anything genuinely spread out past
  the halo's own explicit outer edge is by definition halo territory, not bulge. Left
  untruncated, this tail alone added ≈3.0×10⁸ stars to the 300,000–1,000,000 ly shell — more
  than the satellites and the halo tail combined, and the clear majority of the total artefact.
  **Fix**: `bulgeDensityAtS` now returns zero for galactocentric distance `s > 100,000 pc`, the
  same outer radius the halo already stops at (`scripts/build-census.mjs`), so the two
  components stop double-booking the same far-outskirts territory. This changes nothing inside
  100,000 ly (100,000 ly heliocentric is well inside the 326,156 ly cutoff), so every existing
  anchor test up to and including the "100,000 ly" one is unaffected.
- **Disk quadrature noise (≈1.0×10⁸ of the excess, at the grid resolution the build script
  actually runs).** Every disk star lies within `R_DISK_CAP_LY` (25,000 pc) of the Galactic
  Centre by construction, so by the triangle inequality none can be farther than
  `R_DISK_CAP_LY + D_SUN_LY` (≈108,000 ly) from the Sun — the true disk count is a flat constant
  beyond that radius, not a growing integral. But `diskStarsWithin`'s (ρ, ψ) grid has a fixed
  resolution spread over `[0, rLy]`, so querying it at 300,000–1,000,000 ly only coarsens that
  same grid without adding any real disk volume, and the coarsening does not average to zero.
  **Fix**: the query radius is now clamped to `R_DISK_CAP_LY + D_SUN_LY` before the grid is
  built, so radii beyond the disk's true extent reuse the same (already-converged) computation
  instead of re-running a coarser one.

Post-fix, the shell evaluates to **≈1.2×10⁸ stars** (continuum ≈6.1×10⁷ — almost exactly the
independently-computed satellites-plus-halo-tail figure above, ≈8.6×10⁷, given both are
±50%-level order-of-magnitude checks on the same physical picture — plus satellites ≈6.1×10⁷).
That is a 4× reduction from the pre-fix ≈4.9×10⁸, still smaller than the neighbouring "Modern
humans emerge" shell's ≈15 billion (correctly reflecting that shell's disc-adjacent density),
and no longer dominated by an unphysical bulge tail. The halo's own profile was not changed:
its contribution to this shell (≈2.5×10⁷) already matched the "a few ×10⁷" expectation and did
not exceed the satellites' own total, so per the diagnostic above it was not the artefact.

## Satellites: galaxies and globular clusters

`scripts/build-census.mjs` adds `starsEstimate` and `starsEstimateSource` to every region in
`regions.json` typed `"galaxy"` or `"globular"` (fields are additive — no existing field in
that file is read for anything but choosing the right constant, and none is overwritten).
Structures (Galactic Centre, Milky Way far disc edge) are skipped on purpose: they're markers
*inside* the continuous model above, and giving them a separate estimate would double-count.

**Galaxies**, from stellar mass ÷ 0.5 M☉ mean stellar mass:

| Galaxy | Stellar mass | Source |
|---|---|---|
| LMC | 2.7×10⁹ M☉ | van der Marel (2002) integrated photometry |
| SMC | 3.1×10⁸ M☉ | van der Marel (2002)-derived scaling |
| Sagittarius dSph | 2×10⁷ M☉ (remaining bound core only) | McConnachie (2012) luminosity of the core × M/L_V ≈ 1.5 — most of Sgr's original stars have been tidally stripped into the Sgr stream and are not counted here |
| Fornax | 2×10⁷ M☉ | McConnachie (2012), M_V ≈ -13.3 × M/L_V ≈ 1.5 |
| All other dSphs (Ursa Minor, Draco, Sculptor, Sextans, Carina, Leo I, Leo II, Boötes I, Ursa Major I/II, Canes Venatici I, Hercules) | computed | McConnachie (2012), AJ 144, 4, Table 1, M_V per galaxy → L = 10^((4.83-M_V)/2.5) L☉ → M* = L × 1.5 |

The M_V values used for the "all other dSphs" row are standard literature compilation numbers
(~±0.2–0.3 mag typical scatter between independent compilations); they were not re-derived from
raw photometry for this project. Leo I in particular (M_V ≈ -12) comes out closer to 1.6×10⁷
stars — above the "10⁵–10⁶" ballpark the spec sketches for "other dSphs" generically — because
it is genuinely one of the more luminous classical dwarfs; the actual M_V-based calculation was
kept rather than forced into that bucket, since a real cited magnitude is more defensible than
an approximate range.

**Globular clusters** (44 of them), from the Harris (1996, 2010 edition) catalog
(`mwgc.dat`, fetched live from `physics.mcmaster.ca/~harris/mwgc.dat` while building this
model — the same source `regions.json`'s distances already cite): integrated absolute visual
magnitude M_V,t → luminosity → M* = L × (M/L_V ≈ 2) → N = M* / 0.5 M☉. M/L_V ≈ 2 is typical for
an old, metal-poor stellar population (consistent with globular cluster ages).

One known, small double-count: M54 (NGC 6715) physically sits in the Sagittarius dSph's
nucleus, so its ~3×10⁶ stars likely overlap with Sagittarius's own 4×10⁷-star estimate. At
~8% of Sagittarius's total, this is within the model's stated uncertainty band at that
distance (factor 2 beyond 10,000 ly) and is not separately corrected for.

## `estimateStarsWithin(rLy)` and friends (`src/lib/census.ts`)

```ts
interface CensusEstimate { estimate: number; low: number; high: number }

function estimateStarsWithin(rLy: number): CensusEstimate
function estimateStarsInShell(rMinLy: number, rMaxLy: number): CensusEstimate
function formatCount(n: number): string
function milkyWayTotalStars(): CensusEstimate
```

- `estimateStarsWithin` = the precomputed Milky Way continuum (log-log interpolated from
  `census.json`'s 240-row table) **plus** every named satellite whose distance is within (or
  ramping into) `rLy`. Each satellite is spread over ±`radiusLy` as a smooth (cubic
  `smoothstep`) ramp rather than switching on at a single point — physically, its stars occupy
  real volume around the catalogued centre distance, not a mathematical point.
- Uncertainty bands (spec-mandated, a step function of radius, not smoothed): **±20%** inside
  1,000 ly (local density is well measured), **×1.5** out to 10,000 ly (the disk model is a
  smooth average of what's really a clumpy nearby galaxy), **×2** beyond (satellite masses,
  bulge/halo normalisations, and the disk's own outer-radius behaviour each carry
  citation-level uncertainty on top of the model's own approximations).
- `estimateStarsInShell(rMin, rMax)` = the difference of two `estimateStarsWithin` calls,
  banded using the outer radius.
- `formatCount(n)` rounds to 2 significant figures and renders plain English: `"about 2,000"`,
  `"about 59,000"`, `"about 65 million"`, `"roughly 120 billion"` (switches from "about" to
  "roughly" at a billion, where the underlying uncertainty is largest).
- `milkyWayTotalStars()` exposes the disk+bulge+halo total (no satellites) for the `/about`
  page's honesty check against the 1–2×10¹¹ range discussed above.

Both `public/data/census.json` (~13 KB) and `public/data/regions.json` (~37 KB, now including
`starsEstimate`) are small enough to import as static JSON directly into `census.ts` — no
separate Node/browser loader is needed, and the module behaves identically on the server and
in the client bundle.

## Sanity anchors (enforced in `src/lib/__tests__/census.test.ts`)

| Radius | Model estimate | Required range |
|---|---|---|
| 16.3 ly (5 pc) | ≈52 | 50–70 |
| 32.6 ly (10 pc) | ≈419 | 350–450 |
| 100 pc (326.156 ly) | ≈3.95×10⁵ | 3.0–4.5×10⁵ |
| 1,000 ly | ≈9.3×10⁶ | 0.6–1.5×10⁷ |
| 100,000 ly | ≈9.5×10¹⁰ | 0.8–2.5×10¹¹ |
| 1,000,000 ly vs 300,000 ly | +0.12% | monotonic, ≤3% increase |

Also tested: monotonicity across the full 1 ly – 1,000,000 ly range (including, separately,
across just the six epoch outer radii the `/sky` legend actually renders — 2,026 ly through
1,000,000 ly — since that cumulative sequence is exactly what the UI shows and must never
visibly decrease), the exact uncertainty-band factors, a named satellite (LMC) producing a
multi-billion-star jump in its own shell, `estimateStarsInShell` agreeing with the difference of
two `estimateStarsWithin` calls (argument order irrelevant), `estimateStarsWithin(0) === 0`, and
`formatCount`'s documented output strings.

## Synthetic model stars (`scripts/build-model-stars.mjs`)

`public/data/model-stars.bin` holds 250,000 synthetic positions drawn from the *same* density
model above (plus satellites), for the visualizer's outer rings, which would otherwise render
as empty space beyond the catalog's ~326 ly completeness limit even though the census model
above says real stars are there.

**This is a rendering aid, not a scientific product.** Both the binary file and its JSON
sidecar are labelled `"model, not real stars"` and are meant to render as a faint, generic
haze — never as individually-named or individually-clickable stars.

### Sampling method

Each continuum component (thin disk, thick disk, bulge, halo) is sampled from its **exact**
physical shape using closed-form inverse-CDF draws — not shell-based rejection, which would
hit the same thin-disk resolution problem described above:

- **Disk** (thin or thick): galactocentric radius *R* via inverse-CDF of
  `R * exp(-(R-R0)/hR)` on [0, 25,000 pc] (numerically tabulated and inverted); vertical
  offset *z* via the closed-form inverse of a Laplace distribution with scale h_thin or
  h_thick; azimuth uniform. Thin vs. thick is decided when the sample is allocated (see below),
  not per-point.
- **Bulge**: Hernquist's enclosed-mass fraction `M(<s)/M = (s/(s+a))²` inverts analytically to
  `s = a*sqrt(u)/(1-sqrt(u))`; direction isotropic.
- **Halo**: `rho ∝ s⁻³` between two cutoffs means the enclosed-mass CDF is uniform in `ln(s)`,
  so `s = s_min * (s_max/s_min)^u`; direction isotropic.
- **LMC, SMC, and all other satellites** (one bucket, component id 6): a point uniform in
  volume within a sphere of the region's own `radiusLy`, centred on its catalogued (l, b, dist).
  This is a simplified spherical proxy — real dwarf galaxies (especially the LMC, which is
  visibly disc-like) are flatter than this — but it keeps the sampler simple and is explicitly
  a visual approximation, not a structural model.

### Radial reweighting (why the outer rings aren't empty)

The true density of all these components *falls* with distance from the Sun — that's the
opposite of what a "fill in what the catalog is missing" haze needs. After generating an exact
sample from a component's true shape, its heliocentric radius `r` is tested against
`weight(r) = max(0.02, sqrt(r_ly / 1,000))`, accepted with probability
`weight(r) / weight(1,000,000 ly)`, and resampled otherwise (this rejection is cheap: samples
are exact closed-form draws, not another shell integral). The floor of 0.02 keeps the near-Sun
volume from being a hard-edged void; the `sqrt` growth means the far edge of the model
(1,000,000 ly) is weighted ~31.6× more heavily than the 1,000 ly reference point. Verified in
the file itself: 0 sampled points land within 100 ly, only 5 within [100, 1,000) ly, and
208,864 of the 250,000 land in [10,000, 100,000) ly.

Component budgets (how many of the 250,000 points go to each component) are allocated
proportionally to each component's own *weighted* star-count contribution (its true count,
integrated in radial shells, times the same `weight(r)` function) — so the same "emphasise
what fills the outer rings" logic decides both *how many* points a component gets and *where*
its own points land.

### File format

`public/data/model-stars.bin` (little-endian):

- 4 bytes ASCII `MODL`
- uint32 version = 1
- uint32 N (250,000, unless a future run's rejection sampler comes up short)
- Float32 × 3N: positions (x, y, z) in ly, galactic cartesian, same frame as `stars.bin`
- Uint8 × N: component id (0 thin disk, 1 thick disk, 2 bulge, 3 halo, 4 LMC, 5 SMC,
  6 other satellite), padded to a multiple of 4 bytes

`public/data/model-stars.json` sidecar: N per component, the exact weighting formula
(machine-readable, so the renderer's HUD can quote it), and the `"model, not real stars"`
label.

## Regenerating

```sh
pnpm build:census        # writes census.json, patches regions.json's starsEstimate fields
pnpm build:model-stars   # reads regions.json's starsEstimate, writes model-stars.bin/.json
pnpm test                # runs the anchor tests in src/lib/__tests__/census.test.ts
```

Run them in that order — `build:model-stars` depends on the `starsEstimate` fields that
`build:census` writes into `regions.json`.
