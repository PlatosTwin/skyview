// Epoch ring definitions and prehistoric knowledge markers.
// Ranges are in light-years == years before present, per SPEC.md "Epochs" table.
// "present" for the antiquity/common boundary should be computed live (year 1 CE) by
// the caller; the numbers below (2,026 / 0) are the values as of the 2026 reference year
// and are provided for convenience only — do not hard-code them where live computation
// is available (see src/lib/time.ts / horizon.ts).

export interface Epoch {
  key: string;
  label: string;
  minLy: number | 'now';
  maxLy: number;
  color: string;
  headline: string;
  knows: string[];
  sources?: string[];
}

export const EPOCHS: Epoch[] = [
  {
    key: 'deep',
    label: 'Deep time',
    minLy: 300000,
    maxLy: 1000000,
    color: '#5b6b8a',
    headline: 'Someone this far away would see Earth before modern humans existed. Only earlier human relatives, like Homo erectus, walked the planet.',
    knows: [
      'Homo erectus, an early human relative, lived across Africa and Asia (about 1,900,000 to 110,000 years ago)',
      'People made simple stone hand axes, a toolmaking style called Acheulean (starting about 1,760,000 years ago)',
      'Early humans in South Africa may have controlled fire, though this is debated (about 1,000,000 years ago)',
      'Other early human relatives lived in Europe and Africa (about 800,000 to 600,000 years ago)',
      'People in Germany made some of the oldest known wooden hunting spears. Scientists are still debating the date: earlier work said about 300,000 years ago, a 2025 reanalysis argues for closer to 200,000 (roughly 200,000 to 300,000 years ago)',
    ],
    sources: [
      'Berna et al. 2012 (Wonderwerk)',
      'Thieme 1997 (Schoningen spears, original estimate)',
      'Hutson et al. 2025, Science Advances 11(19) (Schoningen spears, revised younger estimate, contested)',
    ],
  },
  {
    key: 'sapiens',
    label: 'Modern humans emerge',
    minLy: 50000,
    maxLy: 300000,
    color: '#6f7f9e',
    headline: 'People who looked like us today lived in Africa. Neanderthals and Denisovans, two other kinds of early humans, lived elsewhere in Asia and Europe.',
    knows: [
      'The oldest fossils of people who looked like us come from Morocco (about 300,000 years ago)',
      'Neanderthals, another early human species, lived across Europe and western Asia (during this same period)',
      'Denisovans, another extinct human relative, are known mostly from DNA found in a cave in Siberia',
      'People in South Africa ground and used red ochre pigment (about 100,000 years ago)',
      'Some early humans left Africa and reached the Middle East, though this move did not last (about 120,000 to 100,000 years ago)',
    ],
    sources: ['Hublin et al. 2017 (Jebel Irhoud)', 'Henshilwood et al. 2002/2011 (Blombos)'],
  },
  {
    key: 'symbolic',
    label: 'Art and symbols spread',
    minLy: 10000,
    maxLy: 50000,
    color: '#8b7f6a',
    headline: 'This period is called behavioural modernity. People made art, buried their dead, and spread across nearly every continent.',
    knows: [
      'People painted pictures of animals and hunters on cave walls in Indonesia (about 45,000 to 51,000 years ago)',
      'People painted detailed animal pictures in a cave in France (about 36,000 years ago)',
      'Humans crossed open water to reach Australia (at least 50,000 years ago)',
      'Dogs began to split off from wolves. Scientists do not agree on the exact time (somewhere between 15,000 and 30,000 years ago)',
      'Humans crossed into the Americas over or along the Beringia land bridge (at least 21,000 to 23,000 years ago, based on fossil footprints at White Sands, New Mexico; widely but not universally accepted)',
      'People across Europe carved small figurines and made bone flutes (about 35,000 to 40,000 years ago)',
    ],
    sources: [
      'Aubert et al. 2019 (Sulawesi)',
      'Frantz et al. 2016 (dog domestication, contested timing)',
      'Bennett et al. 2021 and Pigati et al. 2023, Science (White Sands footprints, independently reaffirmed)',
    ],
  },
  {
    key: 'neolithic',
    label: 'Neolithic',
    minLy: 5000,
    maxLy: 10000,
    color: '#a08a5a',
    headline: 'This period is called the Neolithic, or New Stone Age. Farming, villages, and the first cities appear in several places around the world.',
    knows: [
      'Hunter-gatherers in Turkey built huge stone enclosures at Gobekli Tepe (starting about 11,500 years ago)',
      'People began growing wheat and barley in the Middle East (about 10,500 to 10,000 years ago)',
      'People in China made some of the earliest pottery. It became common everywhere later (about 20,000 to 9,000 years ago)',
      'The city of Uruk grew into the first large city, in what is now Iraq (about 5,500 to 6,000 years ago)',
      'People began smelting copper in southeast Europe and the Middle East (about 7,000 to 6,500 years ago)',
      'People began growing rice in the Yangtze river valley in China (about 9,000 years ago)',
    ],
    sources: ['Schmidt 2006 (Gobekli Tepe)', 'Algaze 2008 (Uruk)'],
  },
  {
    key: 'antiquity',
    label: 'Antiquity',
    minLy: 2026,
    maxLy: 5000,
    color: '#b8925a',
    headline: 'Writing now exists, so history gets written down for the first time. This period runs from the first clay tablets to just before year one.',
    knows: [
      'People in Iraq wrote some of the earliest known writing on clay tablets (about 5,400 years ago)',
      'Egyptians built the pyramids at Giza (about 4,500 years ago)',
      'King Hammurabi wrote down a set of Babylonian laws (about 3,760 years ago)',
      'Bronze Age societies around the eastern Mediterranean collapsed within a few decades (about 3,150 years ago)',
      'Iron tools and weapons spread across Africa, Europe, and Asia during the thousand years before year one',
      'Rome became a republic, according to tradition (about 2,500 years ago)',
    ],
    sources: ['Algaze 2008', 'Cline 2014 (1177 B.C.)'],
  },
  {
    key: 'common',
    label: 'Common Era',
    minLy: 'now',
    maxLy: 2026,
    color: '#d6a86a',
    headline: 'This is the era we know best. Every event here is dated and checked against multiple sources, listed in detail elsewhere.',
    knows: [
      'The Western Roman Empire fell (about 1,550 years ago)',
      'Printing with movable type spread first in East Asia, then Europe (from about 1,150 to 570 years ago)',
      'Europeans made first contact with the Americas (about 530 years ago)',
      'Scientists changed our whole view of the universe, from Copernicus to Newton (about 480 to 340 years ago)',
      'The steam engine and factories changed how goods were made (starting about 255 years ago)',
      'Powered flight, nuclear weapons, and space travel all arrived within about one hundred years (roughly 120 to 55 years ago)',
      'This site tracks that record day by day. Browse the front page or the next 30 days to see it.',
    ],
  },
];

export interface PrehistoricMarker {
  yearsAgo: number;
  uncertainty?: string;
  label: string;
  note: string;
}

// ~25 markers, most-recent-last. yearsAgo is approximate "present" (2026 CE) years before now,
// which doubles as an approximate light-year distance for the visualizer.
export const PREHISTORIC_MARKERS: PrehistoricMarker[] = [
  {
    yearsAgo: 1000000,
    uncertainty: 'contested; possible controlled use, not habitual, per excavators',
    label: 'Possible early fire use at Wonderwerk Cave',
    note: 'Burned bone and ash in a South African cave may be the earliest sign of early humans using fire. Not everyone agrees.',
  },
  {
    yearsAgo: 780000,
    uncertainty: 'single-site evidence (Gesher Benot Ya’aqov)',
    label: 'Repeated fire pits in the Middle East',
    note: 'People burned fires in the same spots again and again. This suggests they controlled fire, not just found it.',
  },
  {
    yearsAgo: 400000,
    label: 'Regular fire use becomes common',
    note: 'Fire pits show up regularly at sites across Africa and Asia. Fire had become a normal part of daily life.',
  },
  {
    yearsAgo: 300000,
    label: 'Jebel Irhoud fossils found in Morocco',
    note: 'These bones from Morocco are the oldest known fossils of people who looked like us today.',
  },
  {
    yearsAgo: 285000,
    uncertainty: 'dating debated, 200,000–300,000 range proposed',
    label: 'Stone-tipped spears at Kathu Pan',
    note: 'Stone points from South Africa may be spear tips once attached to wooden shafts, an early multi-part weapon.',
  },
  {
    yearsAgo: 233000,
    uncertainty: 'a 2022 redating of the volcanic ash above the fossils; earlier estimates said about 200,000',
    label: 'Omo Kibish fossils found in Ethiopia',
    note: 'Early remains of people who looked like us today, found in Ethiopia. At least this old, based on dating the volcanic ash layer above where the fossils were found.',
  },
  {
    yearsAgo: 170000,
    uncertainty: 'genetic estimate, wide confidence interval',
    label: 'Clothing lice split from head lice',
    note: 'Scientists use this genetic split as an indirect clue for when people started regularly wearing clothes.',
  },
  {
    yearsAgo: 100000,
    label: 'Ochre pigment used at Blombos Cave',
    note: 'An engraved piece of red pigment and a set of shell beads from South Africa, among the earliest widely accepted art objects.',
  },
  {
    yearsAgo: 100000,
    label: 'Early modern humans in the Middle East',
    note: 'Remains of modern humans found in the Middle East. This early move out of Africa did not last.',
  },
  {
    yearsAgo: 73000,
    label: 'Engraved pigment at Blombos Cave',
    note: 'A piece of red pigment carved with a deliberate crosshatch pattern, seen as an early abstract design.',
  },
  {
    yearsAgo: 65000,
    uncertainty: 'debated; some estimates place it earlier or later',
    label: 'Humans reach Australia and New Guinea',
    note: 'Reaching these lands meant crossing tens of kilometers of open water, proof people could already build and use boats.',
  },
  {
    yearsAgo: 51000,
    uncertainty: 'dating method (U-series) and its calibration have been challenged',
    label: 'Rock art painted in Sulawesi, Indonesia',
    note: 'A painted hunting scene shows part-human, part-animal figures, among the oldest known paintings of a real scene.',
  },
  {
    yearsAgo: 45000,
    label: 'Modern humans settle across Europe',
    note: 'Modern humans lived across Europe at the same time as the last Neanderthals, in the same regions.',
  },
  {
    yearsAgo: 40000,
    label: 'Bone flutes and carved figurines made',
    note: 'People in what is now Germany made musical instruments from bone and carved small figurines.',
  },
  {
    yearsAgo: 40000,
    uncertainty: 'extinction date for last Neanderthal populations debated by several thousand years',
    label: 'Neanderthals disappear',
    note: 'The last well-dated Neanderthal remains, found in Spain, Portugal, and elsewhere, come from around this time. Scientists do not agree on the exact date. Estimates differ by several thousand years.',
  },
  {
    yearsAgo: 36000,
    label: 'Chauvet Cave paintings made',
    note: 'Detailed paintings of animals cover the walls of a cave in southern France.',
  },
  {
    yearsAgo: 24000,
    uncertainty: 'range commonly cited as 15,000–30,000 years ago',
    label: 'Dogs begin splitting from wolves',
    note: 'Genetic and bone evidence puts the shift from wolf to dog somewhere in this wide window of time.',
  },
  {
    yearsAgo: 21000,
    uncertainty: 'widely but not universally accepted; some researchers still argue for a later date',
    label: 'Humans reach the Americas',
    note: 'Fossil footprints at White Sands, New Mexico, dated by two independent methods, put people there by at least 21,000 to 23,000 years ago. Sites such as Monte Verde in Chile confirm a lasting presence by at least 16,000 years ago.',
  },
  {
    yearsAgo: 20000,
    label: 'Ice sheets reach their peak size',
    note: 'Ice sheets around the world reach their largest size. Sea levels sit about 120 meters lower than today.',
  },
  {
    yearsAgo: 14500,
    label: 'Dog buried alongside humans in Germany',
    note: 'A dog was buried together with people in what is now Germany, strong evidence dogs were already companions.',
  },
  {
    yearsAgo: 11500,
    label: 'Gobekli Tepe stone enclosures built',
    note: 'Hunter-gatherers in Turkey carved and raised large stone pillars, before farming had even taken hold there.',
  },
  {
    yearsAgo: 10500,
    label: 'Wheat and barley first grown',
    note: 'Sites in the Middle East show the first steps toward growing wheat and barley as crops.',
  },
  {
    yearsAgo: 9000,
    label: 'Rice first grown in the Yangtze valley',
    note: 'People began growing rice in what is now central and southern China.',
  },
  {
    yearsAgo: 6500,
    label: 'Copper smelting begins',
    note: 'People in southeast Europe and the Middle East learn to melt and shape copper.',
  },
  {
    yearsAgo: 5500,
    label: 'Uruk becomes the first large city',
    note: 'The city of Uruk, in what is now southern Iraq, grows to a population estimated in the tens of thousands.',
  },
  {
    yearsAgo: 5400,
    uncertainty: 'found loose on the surface, not in a dated dig layer; most experts give priority to the securely excavated Uruk tablets instead',
    label: 'Kish tablet inscribed',
    note: 'An early limestone tablet from Kish, in what is now Iraq, carries symbols that may be some of the earliest known writing, though some scholars call it proto-writing rather than true writing.',
  },
];
