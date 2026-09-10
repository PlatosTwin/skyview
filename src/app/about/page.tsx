import type { Metadata } from "next";
import { formatCount, milkyWayTotalStars } from "@/lib/census";
import { EVENTS } from "@/data/events";

export const metadata: Metadata = {
  title: "How we know - Light Horizon",
  description:
    "How this site works: the light-year math, the star catalog, the calendar rules, and where the numbers should not be trusted too far.",
};

export default function AboutPage() {
  // Counted from the event list itself so these never drift as events are added.
  const yearOnlyCount = EVENTS.filter((e) => e.precision === "year").length;
  const eventCount = EVENTS.length;

  return (
    <main className="page-measure flex-1 py-12 pb-24">
      {/* Deliberately quieter than the landing page h1. This is the
          reference page; the day's arrivals are the headline event. */}
      <h1 className="font-display text-[clamp(1.75rem,3vw,2.25rem)] leading-tight mb-2">
        How we know
      </h1>
      <p className="text-[color:var(--foreground-dim)] mb-10">
        What this site works out, where the numbers come from, and where you should not trust
        them too far.
      </p>

      <Section title="The idea">
        <p>
          A light-year is the distance light travels in one year. So a star 57 light-years away
          is only now seeing the light Earth gave off 57 years ago. Anyone out there looking back
          at us would see Earth as it was then, if Earth were bright enough to make out. This site tracks that boundary, the light horizon, as it
          moves outward through a catalog of real, nearby stars.
        </p>
        <p>
          When we say a star &ldquo;learns&rdquo; of an event, that is a figure of speech, not a
          claim that anyone is out there. Nobody is necessarily listening. Earth does not
          broadcast on purpose, and even the radio and radar signals it has leaked for about a
          century are far too faint, past a few light-years, for any receiver we can imagine to
          pick out from the noise.
        </p>
        <p>
          There is a deeper reason it is a figure of speech. The light itself carries no picture
          of the event. It is the same reflected sunlight and heat Earth was giving off the day
          before and the day after. Pairing it with a date is a way to measure light-years
          against human history, not a claim that the moment left a mark on the light. This site
          is a way to feel the size of light-travel time next to the size of human history. It is
          not a claim about alien observers.
        </p>
      </Section>

      <Section title="The calculation">
        <p>
          Astronomers track dates with a running day count called the Julian Date. That lets you
          subtract any two dates to get the number of days between them. For an event on Julian
          Date <em>jd</em>, and right now on Julian Date <em>jd</em>
          <sub>now</sub>, the light-travel distance is{" "}
          <code>r = (jd_now − jd_event) / 365.25</code> light-years. That divides by 365.25 days,
          the same year length used to define the light-year itself. A star &ldquo;learns&rdquo;
          of the event on the day its catalog distance falls inside that day&rsquo;s band: the
          distance light travels between one midnight UTC and the next.
        </p>
        <p>
          For {yearOnlyCount} of the {eventCount} events on this site, we only know the year
          an event happened, not the month or day. The page never shows a false day for those
          events. But the arrival
          math needs a specific day to work from, so it uses 1 January of that year. That means,
          for a year-only event, a given star&rsquo;s true arrival day could be off by up to a
          year.
        </p>
        <p>
          That band is about 0.0027 light-years thick, roughly one light-day (the distance light
          travels in a single day). This site&rsquo;s star catalog now comes from two sources, and
          they do not treat distance error the same way. Out to 326 light-years (100 parsecs),
          most distances come from Gaia, the European Space Agency satellite mission, by way of a
          catalog built specifically for nearby stars. Those distances come straight from Gaia&rsquo;s
          parallax measurement, the tiny shift in a star&rsquo;s position seen from opposite sides
          of Earth&rsquo;s orbit, and each carries a real, published margin of error, shown here as
          a plus-or-minus figure. That margin is typically a small fraction of a light-year: about
          0.08 light-years for a star 100 light-years away, growing to roughly 1.3 light-years by
          300 light-years, since parallax gets harder to pin down for farther, fainter stars.
          That 1.3 light-years is a typical figure, not a ceiling: among Gaia-distance stars near
          300 light-years, nine out of ten have an error under about 7.7 light-years, and the
          single worst case is off by about 70.6 light-years, tens of days&rsquo; worth of
          arrival time. For the very nearest stars it is much tighter still: Proxima Centauri, the closest star to
          the Sun, sits at 4.2465 light-years with a margin of error of about 0.0003 light-years,
          a few hours of light-travel time. Beyond 326 light-years, and for a handful of very
          bright, very close stars that overwhelm Gaia&rsquo;s detectors (Sirius and both stars of
          the Alpha Centauri pair, among others), distances still come from the older HYG catalog,
          which does not give a margin of error at all, so none is shown for those stars. Objects
          beyond the star catalog entirely, such as dwarf galaxies (small galaxies that orbit a
          bigger one) and globular clusters (tight, ancient balls of stars), come from sources
          that do publish a margin of error, shown wherever known.
        </p>
        <p>
          The older, HYG half of the catalog has a quirk worth explaining, because it shapes how
          arrivals show up on this site. A star&rsquo;s HYG distance comes from parallax, the tiny
          shift in a star&rsquo;s position seen from opposite sides of Earth&rsquo;s orbit, the main
          way astronomers measure distance to nearby stars. HYG records that shift only to about
          0.01 milliarcseconds, a very small unit of angle, so the distances it produces are not
          smooth. They jump in steps. At 177 light-years, one step in that measurement equals
          about 0.1 light-years, or 37 light-days: about fourteen thousand times wider than a
          single day&rsquo;s band. Of the roughly 420,000 stars in this catalog, about 88,000 still
          carry that older HYG distance rather than a Gaia one. Among just those stars, there are
          only 2,545 distinct distance values, so on average 35 stars share each one. Ninety-seven
          percent of them sit in a group of six or more sharing the exact same distance, and the
          biggest such group has 190 stars. The gap between distance values also grows farther
          out: a typical gap of about 31 days at 50 light-years, 42 days at 100 light-years, 54
          days at 200 light-years, and 272 days at 500 light-years. The result is that, for this
          part of the catalog, arrivals come in bursts: many stars crossing an event&rsquo;s
          boundary on the same day, then weeks with none. That pattern comes from how the
          measurement rounds, not from anything happening to those stars. It also means one of
          these stars&rsquo; true distances is uncertain by far more than one day&rsquo;s band. So
          &ldquo;a star learns of an event today&rdquo; is, for an HYG-distance star, a statement
          about where a number falls in this catalog, not a physical claim about when light from
          Earth truly reaches that star. For a Gaia-distance star it is a closer thing to a
          physical claim, though still bounded by that star&rsquo;s own margin of error.
        </p>
      </Section>

      <Section title="Calendars and years">
        <p>
          Dates before 15 October 1582 are given in the Julian calendar, the one in use at the
          time. Dates from that day on use the Gregorian calendar, the one most of the world uses
          today. Julian dates are converted to the continuous Julian Day count with a standard
          method (Meeus) that handles both sides of the 1582 switch correctly. The ten days
          skipped when Europe adopted the Gregorian calendar were real days, and they matter for
          any event dated in that window.
        </p>
        <p>
          Years here use the numbering astronomers use, where 1 BCE is year 0, 2 BCE is year −1,
          and so on. Astronomers count this way because it makes the leap-year rule work
          correctly across the BCE/CE boundary. So a date a history book calls &ldquo;585
          BCE&rdquo; is year −584 on this site.
        </p>
      </Section>

      <Section title="Coordinates">
        <p>
          Star positions are stored as x, y, z coordinates in light-years, measured from the
          galactic plane (the flat disc of the Milky Way that most of its stars sit in). The Sun
          sits at the center of this grid, with one axis pointing toward the galaxy&rsquo;s core
          and another pointing toward the north galactic pole (straight up out of the disc).
          These are converted from the catalog&rsquo;s own coordinates with a standard rotation
          (called J2000). Objects beyond the star catalog, such as satellite galaxies and
          globular clusters, are placed the same way, using their position on the sky as seen
          from the galactic plane.
        </p>
      </Section>

      <Section title="The catalog and its limits">
        <p>
          This site merges two star catalogs. The first is the{" "}
          <a
            href="https://www.astronexus.com/hyg"
            className="underline decoration-[color:var(--hairline-strong)] underline-offset-2 hover:decoration-[color:var(--foreground)]"
          >
            HYG database
          </a>{" "}
          (version 4.1, from astronexus), which combines three older star catalogs (Hipparcos,
          Yale Bright Star, and Gliese) and is shared under the CC BY-SA 4.0 license. It covers
          almost every star you could see with the naked eye, all across the sky, but it thins
          out fast for fainter stars past roughly 50 to 100 light-years.
        </p>
        <p>
          The second is the Gaia Catalogue of Nearby Stars (GCNS), built from the European Space
          Agency&rsquo;s Gaia mission and published by Gaia Collaboration, Smart et al. (2021).
          It lists about 331,000 stars within 100 parsecs (326 light-years) of the Sun, reaching
          far fainter than HYG does at the same distance, each with a distance worked out from
          Gaia&rsquo;s parallax measurement and a published margin of error. Where a star appears
          in both catalogs, this site keeps Gaia&rsquo;s distance and HYG&rsquo;s name, so a star
          you know by name keeps that name while getting a better distance. A small number of the
          sky&rsquo;s brightest stars, including Sirius and the Alpha Centauri pair, are too
          bright for Gaia&rsquo;s detectors and so are kept from HYG instead, distance error and
          all. Past 326 light-years, every distance on this site comes from HYG, since GCNS does
          not reach that far. Most of the galaxy&rsquo;s stars, and nearly all of it past a few
          thousand light-years, are simply missing from both catalogs. An empty patch of sky here
          usually means &ldquo;not in the catalog,&rdquo; not &ldquo;nothing there.&rdquo;
        </p>
        <p>
          GCNS is not perfectly clean. Its own authors estimate that about 9 percent of the stars
          it lists are probably farther than 326 light-years, mixed in by measurement error, and
          that it is only about 92 percent complete even for the faintest, coolest dwarf stars it
          is built to find within that radius. Both figures come from the same paper that built
          the catalog (Smart et al. 2021, cited below).
        </p>
        <p>
          This site also shows stars in two different places, drawn from catalogs of two
          different sizes. The day-by-day arrival lists on the front page and the next-30-days
          page draw from the full, merged catalog described above: 419,695 stars. The 3D sky map
          draws from a smaller slice of it, 171,952 stars, cut at Gaia magnitude 13 or brighter
          (fainter stars need more data per point, and the map has to stay a reasonable size to
          download). So a star can show up in an arrival list on one page and not appear as a
          point in the sky map.
        </p>
        <p>
          One more difference between the two catalogs: HYG records brightness and color in the
          Johnson V band, the standard used by most historical star catalogs, while GCNS records
          Gaia&rsquo;s own G band, a wider, slightly different filter. Where GCNS has no color
          measurement to work from, this site estimates one from Gaia&rsquo;s blue-minus-red
          colour using a published conversion formula, a rougher stand-in for the real thing.
        </p>
        <p>
          Objects farther out, past where individual stars are catalogued, such as satellite
          dwarf galaxies and globular clusters, use distances from two published surveys: Harris
          (2010) for globular cluster distances, and McConnachie (2012) for dwarf galaxies near
          the Milky Way. Both papers report a margin of error, which is shown here where known.
        </p>
      </Section>

      <Section title="How we count stars" id="counts">
        <p>
          This site&rsquo;s star catalog merges two sources, described in full above: HYG, which
          covers almost the whole sky but only for stars bright enough to see with the naked eye
          or a small telescope, and GCNS, which reaches far fainter but only within 326
          light-years (100 parsecs) of the Sun. Put together, the catalog is essentially complete
          only inside that 326-light-year radius.
        </p>
        <p>
          Past that radius, the catalog is not a random sample of the galaxy&rsquo;s stars. It is
          a brightness-limited sample: it includes almost every star bright enough for these
          surveys to detect, and it thins out fast for fainter ones as distance grows, so it
          keeps missing a bigger share of what is really out there the farther you look. A truly
          random sample of the stars we cannot see is not something any catalog can offer, since
          picking a &ldquo;random&rdquo; unseen star would first require knowing it exists. That
          is why, past 326 light-years, this site shows a modelled estimate of how many stars are
          really there next to however many the catalog actually has, rather than treating the
          catalog count alone as the answer.
        </p>
        <p>
          That estimate comes from a model of the Milky Way&rsquo;s structure: a thin disk and a
          thicker, puffier disk above and below it, a dense central bulge, a sparse spherical halo
          of old stars reaching far above and below the disk, and each nearby satellite galaxy
          and globular cluster (a tight, ancient ball of stars) counted separately from its own
          measured brightness. The disk, bulge, and halo shapes come from published surveys of the
          Milky Way, and the whole model is anchored to the best local measurements of how many
          stars actually sit near the Sun, about 0.08 to 0.1 stars per cubic parsec depending on
          the survey.
        </p>
        <p>
          Every estimate on this site carries a stated uncertainty that widens with distance,
          since a smooth model stands in for a real, clumpy galaxy: about plus or minus 20 percent
          within 1,000 light-years, a factor of 1.5 out to 10,000 light-years, and a factor of 2
          beyond that, where the disk, bulge, and halo&rsquo;s overall scale and each satellite
          galaxy&rsquo;s stellar mass each carry their own citation-level uncertainty on top of
          the model itself.
        </p>
        <p>
          Summed over the whole model, the Milky Way holds an estimated{" "}
          {formatCount(milkyWayTotalStars().estimate)} stars, counting the disk, bulge, and halo
          but not satellite galaxies or globular clusters. That comes in just under the commonly
          quoted range of 100 to 400 billion stars, an honest result of anchoring the model to the
          best-measured local density rather than adjusting it to hit a particular total. The
          numbers behind this model, and the papers it draws on, are laid out in full in{" "}
          <code>docs/census-model.md</code> in the project&rsquo;s source.
        </p>
        <p>
          The faint haze visible in the outer rings of the sky view is part of the same honesty
          check, in the other direction. It is not real stars: it is a random sample of points
          drawn from this density model, there so the outer rings do not read as empty space just
          because the star catalog runs out at 326 light-years. It is labelled &ldquo;model, not
          real stars&rdquo; wherever it appears, and unlike an actual catalogued star, none of its
          points is named or clickable.
        </p>
      </Section>

      <Section title="The six time rings">
        <p>
          The site divides history into six rings, each one a stretch of light-years (and, since
          light-years double as years, a stretch of time). The boundaries come from well-known
          reference points in human and pre-human history: the appearance of Homo erectus and
          early stone tools, the earliest anatomically modern humans (people who looked like us,
          first known from Jebel Irhoud, Morocco, about 300,000 years ago), the spread of
          symbolic behavior (art, burial, and migration across the world), the shift to farming
          and permanent villages, and the start of written, dated history. These boundaries are
          approximate by nature. The fossil and genetic record gives ranges, not exact dates, so
          each boundary picks a reasonable value inside the usual range scientists use, rather
          than pretending to more precision than the evidence allows.
        </p>
        <p>
          One boundary is calculated fresh every time you load the page instead of being fixed in
          advance: the line between &ldquo;Antiquity&rdquo; and the &ldquo;Common Era&rdquo; ring
          always sits at the light-travel distance to 1 January, year 1 CE.
        </p>
      </Section>

      <Section title="Licenses and sources">
        <ul className="list-disc pl-5 space-y-1">
          <li>HYG database v4.1, astronexus, CC BY-SA 4.0.</li>
          <li>
            Gaia Catalogue of Nearby Stars (GCNS): Gaia Collaboration, Smart, R.L., et al. (2021),
            &ldquo;Gaia Early Data Release 3: The Gaia Catalogue of Nearby Stars,&rdquo; Astronomy
            &amp; Astrophysics, 649, A6. Gaia data (DR3/EDR3) courtesy ESA/Gaia/DPAC, CC BY-SA 3.0
            IGO.
          </li>
          <li>Globular cluster distances: Harris, W.E. (2010 edition), mwgc.dat.</li>
          <li>
            Dwarf galaxy distances near the Milky Way: McConnachie, A.W. (2012), AJ 144, 4.
          </li>
        </ul>
      </Section>
    </main>
  );
}

function Section({
  title,
  id,
  children,
}: {
  title: string;
  id?: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="mb-10 scroll-mt-20">
      <h2 className="font-display text-xl mb-3">{title}</h2>
      <div className="flex flex-col gap-3 text-[15px] leading-relaxed text-[color:var(--foreground)]">
        {children}
      </div>
    </section>
  );
}
