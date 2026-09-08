# src/data

Static, hand-curated datasets. No build step; edit and commit directly.

## Files
- `events.ts` — `EVENTS: HistoricalEvent[]`, 658 events, globally distributed across
  civilisations and categories, ~3100 BCE to 2023 CE. Density is deliberately weighted
  toward 1700–2026 (roughly two thirds of all events), since the site's star catalog
  reaches about 326 light-years and an event's light arrives at a star whose distance
  in light-years equals the event's age in years — so recent centuries are what
  produce daily "arrivals" for catalogued stars.
- `epochs.ts` — `EPOCHS` (the six light-year rings) and `PREHISTORIC_MARKERS`.
- `../../public/data/regions.json` — objects beyond the star catalog (globular
  clusters, dwarf galaxies, Galactic Centre), within 1,000,000 ly.

## Conventions
- Astronomical year numbering: 1 BCE = year `0`, 2 BCE = `-1`, etc.
- `calendar: 'julian'` for dates before 1582-10-15, or for events in a place that had
  not yet switched (Britain/colonies until 1752, Russia until 1918) — never mix
  Julian/Gregorian fields for one date. `source` notes which calendar and why when
  it isn't obvious.
- `precision` is honest: `'day'` only when the day is genuinely attested; legendary
  or traditional dates use `'year'` and say "traditional date" in the summary.
- Globular cluster distances/positions: Harris (2010 edition, mwgc.dat), fetched
  live and parsed (fixed-width columns; see git history of `regions.json` build).
  Dwarf spheroidals: McConnachie (2012). LMC: Pietrzyński et al. (2019). SMC:
  Graczyk et al. (2020). Galactic Centre: GRAVITY Collaboration (2019).

## Adding an event
Append to `EVENTS` with a stable kebab-case `id`, `year/month/day` in astronomical
numbering (month/day = `1/1` when `precision: 'year'`), correct `calendar`, an
honest `precision`, a 1–2 sentence factual `summary` (no superlatives, no "!"),
and a `source` citation. Re-run a quick `tsx`/type-strip import check for
duplicate ids and date-range sanity before committing.
