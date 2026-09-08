# Light Horizon — project spec

A scientifically honest, elegant site: for every moment in Earth's history, light carrying that
moment is an expanding sphere. A star at distance d light-years "learns" of an event that
happened t years ago when d == t. We show which catalogued star systems cross that boundary
today, and which regions of the local universe are currently receiving light from each
epoch of human history.

Stack: Next.js 16 (App Router, `src/` dir, TypeScript, Tailwind v4, pnpm). Three.js for the
visualizer. No backend, no database. Everything is static data + client math.

## Tone and design principles

- Dark, restrained, editorial. Near-black background (#07080c-ish), warm off-white text,
  one accent hue family per epoch (muted, not neon). Generous whitespace. No emoji, no
  exclamation marks, no "mind-blowing" copy. Numbers with units, always.
- One reading measure per page for prose (~700px container). No per-element max-widths.
- Every claim has a caveat where physics demands one (distance uncertainties, catalog
  incompleteness, calendar conversions). Caveats are quiet footnotes, not warnings.
- Performance: visualizer must hold 60 fps with ~120k points on an integrated GPU.
  Single `THREE.Points` with custom ShaderMaterial; no per-star objects, no React re-renders
  per frame.

## Physics / conventions (must be respected everywhere)

- 1 light-year = distance light travels in one Julian year (365.25 d) = 9.4607e15 m.
  1 parsec = 3.26156 ly.
- Light-travel distance for an event at Julian Date `jd_event` on date `jd_now`:
  `r_ly = (jd_now - jd_event) / 365.25`.
- "Learned today" for a given calendar day `D` (UTC): stars with
  `r(D_start) < dist_ly <= r(D_end)` where D_start/D_end are 00:00 UTC bounds.
  Because the shell is ~0.0027 ly thick and parallax distance uncertainties are far larger,
  the UI must say "nominal catalog distance" and show the distance uncertainty where available.
- Calendar: dates before 1582-10-15 are Julian-calendar dates; convert to JD with the
  correct algorithm (Meeus). Store each event with `{year, month, day, calendar:'julian'|'gregorian'}`
  and compute JD with `src/lib/time.ts`. Astronomical year numbering: 1 BCE = year 0.
- Coordinates: galactic cartesian, in light-years, Sun at origin, +x toward galactic
  centre, +z toward north galactic pole. Convert HYG equatorial xyz with the J2000 rotation.

## Epochs (ring boundaries, in years before present == light-years)

| key        | range (ly)        | what an observer there could know about Earth                     |
|------------|-------------------|--------------------------------------------------------------------|
| deep       | 1,000,000–300,000 | Homo erectus, control of fire, Acheulean tools. No Homo sapiens.   |
| sapiens    | 300,000–50,000    | Anatomically modern humans exist (Jebel Irhoud ~300 kya).         |
| symbolic   | 50,000–10,000     | Behavioural modernity: cave art, burial, global dispersal, dogs.  |
| neolithic  | 10,000–5,000      | Farming, villages, pottery, first cities (Uruk), metallurgy.       |
| antiquity  | 5,000–2,026       | Writing exists; recorded history begins. Pyramids to year 0.       |
| common     | 2,026–0           | Common Era: recorded, dated events (the list in `events.ts`).      |

"Present" = the date the page is viewed. Ring radii for `antiquity`/`common` boundaries are
computed from the live date (year 1 CE boundary), not hard-coded as 2026.

## Data contracts (fixed; all three workstreams depend on them)

### `public/data/stars-full.bin` and `public/data/stars.bin` (little-endian)

The star catalog merges two sources:
- **HYG v4.1** (astronexus, CC BY-SA 4.0): all-sky, complete for naked-eye-bright stars,
  Hipparcos-era (epoch J1991.25) parallax distances rounded to 0.01 mas, which quantises
  them into a few thousand distinct values (see the about page). No published distance error.
- **GCNS**, the Gaia Catalogue of Nearby Stars (Gaia Collaboration, Smart et al. 2021, A&A 649,
  A6; VizieR `J/A+A/649/A6/table1c`, ~331k stars within 100 pc, Gaia EDR3, epoch J2016.0,
  CC BY-SA 3.0 IGO): continuous parallaxes with real per-star uncertainty (a Bayesian distance
  posterior, published as its 16th/50th/84th percentiles), far more complete for faint nearby
  stars than HYG.

`scripts/build-stars.mjs` cross-matches every HYG star within 110 pc against GCNS (nearest
match within 3″, widened for HYG stars with measurable proper motion to allow for the
~24.75-year gap between the two catalogs' epochs, whose parallax agrees with HYG's nominal
parallax to within 20%). A match keeps ONE star: GCNS distance/error/position, HYG
names/HIP/hygId, and HYG's V-band magnitude/colour (HYG photometry is V, not Gaia G — the two
are never mixed for the same star). Unmatched HYG stars (Gaia saturates on the very brightest,
e.g. Sirius, Alpha Centauri) are kept as-is from HYG. Unmatched GCNS stars are kept as-is,
with `mag`/`ci` from Gaia G/BP−RP (see below) and no HYG name data.

Both files share the exact same binary layout, version 3:

Header: 4 bytes ASCII `STAR`, uint32 version=3, uint32 N.
Then, concatenated typed arrays (each N long, in this order):
1. `pos` Float32 × 3N — galactic x,y,z in ly
2. `dist` Float32 × N — distance in ly (ascending order; the whole file is sorted by dist)
3. `distErr` Float32 × N — 1σ distance uncertainty in ly (NaN if unknown)
4. `mag` Float32 × N — apparent magnitude: HYG stars use Johnson V, GCNS stars use Gaia G
   (documented per-star by `src`, below — the two systems are close but not identical)
5. `absmag` Float32 × N — absolute magnitude, same system as `mag` for that star
6. `ci` Float32 × N — B−V colour index (NaN if unknown). For GCNS-only stars this is an
   *approximation* of B−V derived from Gaia BP−RP via a published polynomial (see the comment
   next to `approxBVFromBPRP` in `scripts/build-stars.mjs` for the source and caveats), not a
   measured Johnson B−V.
7. `nameIdx` Int32 × N — index into the shared `stars-names.json` `named[]` list, or −1. This
   index is **not** "position in this bin file" — it is a flat entry number in `named[]` that
   means the same thing in both `stars-full.bin` and `stars.bin`, so one `stars-names.json`
   serves both files without ambiguity (only HYG-derived stars — `src` 0 or 2 — ever have one).
8. `hygId` Int32 × N — the HYG catalog `id` column (a stable catalog identifier; NOT the
   position of the star in this distance-sorted array), or −1 for a GCNS-only star
9. `hip` Int32 × N — Hipparcos catalog number, or −1 if none
10. `gaiaId` BigInt64 × N — the Gaia EDR3 `source_id`, or 0n if this star has no Gaia match
    (this section starts at byte 12 + 44·N, which is 8-byte aligned only when N is odd, so
    readers must go through `DataView.getBigInt64` — as `parseStarsBin` and
    `scripts/verify-stars.mjs` do — rather than constructing a `BigInt64Array` view directly
    on the file buffer)
11. `src` Uint8 × N — catalog provenance: 0 = HYG only, 1 = GCNS only, 2 = merged (padded with
    zero bytes at the very end of the file so the total length is a multiple of 4)

`stars-full.bin` holds everything (~420k stars; used server-side via `loadStarsNode`, which
is not bandwidth-constrained). `stars.bin` is the client subset fetched by the browser
(`loadStarsBrowser`): every HYG-derived star (`src` 0 or 2) plus GCNS-only stars (`src` 1)
brighter than a magnitude cutoff chosen so the file stays under ~9 MB (currently G ≤ 13; both
files are already sorted by distance, so the lite file — a subset of the full file — needs no
separate sort). Loaders must reject any version other than 3.

Versions 1–2 (superseded) covered HYG only, had no `gaiaId`/`src`, and used a single
`stars.bin` file for everything. Version 1 additionally omitted `hygId`/`hip`, which forced
the "HYG n" display fallback to use the sorted-array index.

### `public/data/stars-names.json`
```json
{ "count": 6766, "source": "HYG v4.1 (astronexus, CC BY-SA 4.0) merged with GCNS (...)",
  "built": "ISO date",
  "named": [ { "i": 123, "name": "Sirius", "bayer": "Alp CMa", "flam": "9 CMa", "hip": 32349,
               "gl": "Gl 244", "con": "CMa", "spect": "A0m..." } ] }
```
`named` includes every star with a proper name, Bayer, Flamsteed, or Gliese designation (HYG
stars only — GCNS carries no name data). Its indices are shared, unmodified, between
`stars-full.bin` and `stars.bin` (see point 7 above); the `i` field on each entry is
descriptive build-time metadata only (that star's position in the full sorted array at build
time) and is never used for the runtime lookup, which always indexes `named[]` directly.

For display, the loader derives a display name: proper → Bayer+constellation → Flamsteed+constellation
→ Gliese → `HIP n` → `Gaia DR3 n` → `HYG n`, where `n` for `HIP n`/`Gaia DR3 n`/`HYG n` comes from the
`hip`/`gaiaId`/`hygId` arrays in the bin file (real catalog ids), never from the star's index in the
distance-sorted arrays. (Gaia EDR3 `source_id`s carry over unchanged into DR3, hence the "DR3" label
on an EDR3-sourced id.)

### `src/data/events.ts`
```ts
export type Calendar = 'julian' | 'gregorian';
export interface HistoricalEvent {
  id: string;            // kebab-case, stable
  title: string;         // ≤ 60 chars, neutral, no editorialising
  year: number; month: number; day: number;   // astronomical year (1 BCE = 0)
  calendar: Calendar;
  precision: 'day' | 'month' | 'year';        // how well the date is known
  category: 'science' | 'exploration' | 'culture' | 'politics' | 'technology' | 'conflict' | 'religion' | 'disaster';
  summary: string;       // 1–2 sentences, factual
  place?: string;
  source?: string;       // short citation or URL
}
export const EVENTS: HistoricalEvent[];
```
~180–220 events, globally distributed (not only Western), dated to the day wherever the
day is genuinely known; use `precision` honestly. Include the earliest datable events
(e.g. Babylonian eclipse records, 763 BCE eclipse; Battle of Halys 585 BCE; founding dates
that are legendary must be marked `precision:'year'` and phrased as "traditional date").

### `src/data/epochs.ts`
```ts
export interface Epoch { key: string; label: string; minLy: number | 'now'; maxLy: number;
  color: string; headline: string; knows: string[]; sources?: string[] }
export const EPOCHS: Epoch[];   // table above, plus 4–7 bullet facts each with approximate years
```
Also `export const PREHISTORIC_MARKERS: {yearsAgo:number; uncertainty?:string; label:string; note:string}[]`
(~25 markers: Wonderwerk fire ~1 Mya, Jebel Irhoud 300 kya, Blombos ochre 73 kya, Sulawesi art 51 kya,
Chauvet 36 kya, dog domestication ~15–30 kya, Göbekli Tepe 11.5 kya, Uruk 5.5 kya, Kish tablet 5.4 kya, etc.)

### `public/data/regions.json`
Named objects beyond the star catalog's reach, for the outer rings:
```json
[{ "id":"lmc", "name":"Large Magellanic Cloud", "type":"galaxy|globular|structure",
   "distLy":163000, "distErrLy":3000, "l":280.47, "b":-32.89, "radiusLy":7000,
   "note":"…", "source":"Pietrzyński et al. 2019" }]
```
Include: Galactic Centre (26,000 ly, l=0,b=0), Milky Way far edge (~75,000 ly, l=0),
Sagittarius dSph, LMC, SMC, Ursa Minor, Draco, Sculptor, Sextans, Carina, Fornax, Leo II,
Leo I, Boötes I, Ursa Major I/II, Canes Venatici I, Hercules; ~40 brightest/nearest globular
clusters from Harris (2010) with distances converted to ly; NGC 2419. Everything within 1,000,000 ly.

## Routes

- `/` Landing ("Today"). Server component, `export const revalidate = 3600`. Reads stars.bin from
  `public/` via `fs` (cache the parsed arrays at module scope). For each event, binary-search the
  day's shell. Renders:
  1. Date line + one-sentence explanation.
  2. "Arrivals today": grouped by event → stars (display name, distance ± err, constellation,
     spectral type). If none, say so plainly and show the next 14 days' arrivals as "Upcoming".
  3. "The horizon now": for each epoch, the current ring range and 2–3 named objects
     currently inside it (from regions.json), e.g. "The Large Magellanic Cloud is receiving
     light from 163,000 years ago: Neanderthals, no Homo sapiens outside Africa."
  4. Quiet footer: method + caveats link to `/about`.
- `/sky` Visualizer (client). Two modes via segmented control:
  - **Full**: all stars + regions; epoch shells drawn as translucent spheres + great-circle
    rings in the galactic plane, labelled. Radial scale toggle: `linear` | `log` (default log,
    clearly labelled "log radial projection" in the HUD). Hover → tooltip with name/dist/epoch.
  - **Detail**: left panel lists events (search + category filter, multi-select up to 6, each
    gets a colour). For each selected event draw its light sphere (radius = r_now) and colour
    the stars inside; others dimmed to 15% alpha. HUD shows count of catalogued stars inside
    and the sphere radius in ly, with note "catalog is incomplete beyond ~100 ly for faint stars".
  - Orbit controls, inertia, `?` keyboard help, `R` reset. Deep-link state to URL search params.
  - Rendering: one `Points` object, ShaderMaterial; attributes pos, mag, ci, plus a
    `Float32Array` `highlight` (event colour index or −1) updated in place, no geometry rebuild.
    Point size ∝ brightness, colour from B−V via a small LUT. Additive blending. Devicepixelratio cap 2.
- `/about` Method, sources, caveats, licences (HYG CC BY-SA 4.0; GCNS / Gaia DR3-EDR3 CC BY-SA
  3.0 IGO; Harris 2010; McConnachie 2012).

## Shared lib (`src/lib/`)
- `time.ts`: `toJD({year,month,day,calendar})`, `jdNowUTC()`, `dayBoundsUTC(date)`, `lightYearsSince(jd, jdNow)`.
- `stars.node.ts` / `stars.ts`: `loadStarsNode(file = "stars-full.bin")` (fs) and
  `loadStarsBrowser(url = "/data/stars.bin")` (fetch + DataView), returning
  `{ n, pos, dist, distErr, mag, absmag, ci, nameIdx, hygId, hip, gaiaId, src, names }`;
  `shellIndices(dist, rMin, rMax)` via binary search; `displayName(stars, i)`.
- `horizon.ts`: `arrivalsForDay(stars, events, date)`, `epochRanges(jdNow)`.

## Non-goals
Accounts, comments, server state, notifications. Keep it a static site deployable to Vercel.
