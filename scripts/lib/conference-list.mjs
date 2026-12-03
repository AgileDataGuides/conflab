// Shared helpers for the scripts that build data/conferences.json.
// The double-up check lives here so every script that adds conferences runs the same one.

export function slugify(text) {
  return String(text)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\+/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function dateText(start, end) {
  if (!start) return '';
  const fmt = (d, opts) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
  const full = { month: 'short', day: 'numeric', year: 'numeric' };
  if (!end || end === start) return fmt(start, full);
  if (start.slice(0, 7) === end.slice(0, 7)) return `${fmt(start, { month: 'short', day: 'numeric' })}–${fmt(end, { day: 'numeric' })}, ${start.slice(0, 4)}`;
  if (start.slice(0, 4) === end.slice(0, 4)) return `${fmt(start, { month: 'short', day: 'numeric' })} – ${fmt(end, full)}`;
  return `${fmt(start, full)} – ${fmt(end, full)}`;
}

export const daysApart = (a, b) => Math.abs(new Date(a) - new Date(b)) / 86400000;

// Pairs the check flags that were checked by hand and are two different conferences.
// Key: the two slugs, sorted, joined with "|". Keep the reason next to each one.
export const NOT_DOUBLE_UPS = new Set([
  // PASS Summit is a paid 3-day conference (Nov 9-11). Seattle Day of Data is a
  // separate free community day at the public library on Nov 13.
  'pass-summit-west-seattle|seattle-day-of-data',
  // Two different events by the same organisers, in different cities.
  'sqlday|sqlday-lite',
  // Regional editions with their own programme, city and dates.
  'european-microsoft-fabric-sql-community-conference|microsoft-fabric-sql-community-conference-apac',
  // Different organisers and subjects. The names only share common words.
  'data-ai-summit|the-ai-summit',
  'foss4g|foss4g-europe',
  // Listed as separate events by Data Conference Database, with different organisers:
  // the Paris Expo show against the Tech Show Paris summit.
  'big-data-ai-paris|data-ai-leaders-summit-paris',
  // Two regional editions with their own city and dates.
  'data-analytics-summit-north-europe|data-analytics-summit-south-europe',
  // Different organisers. The names only share "open source".
  'open-source-data-summit|osa-con',
  // Pairs that share one distinctive word. Data Conference Database lists each
  // as its own conference, with its own organiser, city or format.
  'alternative-data-conference|alternative-data-expo-tokyo', // Hong Kong conference, Tokyo expo
  'flink-forward|forward-data', // Apache Flink event against a general data conference in Paris
  'fluss-forward|forward-data', // Apache Fluss event against the same
  'fosdem|fosdem-pgday', // PGDay is a separate ticketed day before FOSDEM
  'foss4g|foss4g-na', // global edition and North America edition
  'snowflake-summit|snowflake-world-tour', // one yearly summit, and a tour of city days
]);

const STOP = new Set(
  'the of and for on in at a an conference conf summit data day days international annual meeting community world global user users group formerly now with by'.split(' '),
);
function tokens(text) {
  return new Set(
    slugify(text || '')
      .split('-')
      .filter((t) => t && !STOP.has(t) && !/^\d+$/.test(t) && !/^\d+(st|nd|rd|th)$/.test(t)),
  );
}
// `places` holds the words of both locations. A shared word that is only a place
// ("Seattle Day of Data" and "Seattle Startup Summit") does not count.
function overlap(a, b, places = new Set()) {
  if (!a.size || !b.size) return false;
  const common = [...a].filter((t) => b.has(t));
  const small = Math.min(a.size, b.size);
  const union = new Set([...a, ...b]).size;
  // One name's main words are all inside the other's.
  if (common.length === small && small >= 2) return true;
  // A one-word name inside the other name, when the word is long and is not a place.
  if (common.length === small && small === 1 && common[0].length >= 6 && !places.has(common[0])) return true;
  return common.length / union >= 0.6;
}

// Community data days share a few series names ("SQL Saturday X", "Day of Data X",
// "Data Saturday X") and often change from one to another. The part that is left
// after the series words is the place. Two of them with the same place are one event.
const SERIES_WORDS = /(^|-)(day-of-data|sql-saturday|sqlsaturday|data-saturday|data-and-ai-saturday|and-ai)(?=-|$)/g;
function dataDayPlace(name) {
  const slug = slugify(name);
  const rest = slug.replace(SERIES_WORDS, '').replace(/^-+|-+$/g, '');
  return rest !== slug && rest ? rest : null;
}

const loose = (name) => slugify(name).replace(/-(and|the|of|conference|conf)(?=-|$)/g, '').replace(/-/g, '');
const city = (location) => slugify((location || '').split(',')[0]);

// Returns a list of sentences, one for each pair that looks like one conference listed twice.
export function findDoubleUps(conferences) {
  const problems = [];
  const seenSlug = new Set();
  const seenUrl = new Map();
  for (const c of conferences) {
    if (seenSlug.has(c.slug)) problems.push(`Same slug twice: "${c.slug}"`);
    seenSlug.add(c.slug);
    if (!c.event_url) continue;
    const key = c.event_url.toLowerCase().replace(/\/+$/, '');
    if (seenUrl.has(key)) problems.push(`Same link: "${seenUrl.get(key)}" and "${c.name}"`);
    seenUrl.set(key, c.name);
  }
  const prepared = conferences.map((c) => ({
    c,
    loose: loose(c.name),
    squash: slugify(c.name).replace(/-/g, ''), // "Data Conf" and "DataConf" give the same value
    name: tokens(c.name),
    event: tokens(c.event_name),
    place: dataDayPlace(c.name),
    dataDay: /day of data|sql ?saturday|data saturday/i.test(c.name),
    city: c.location && c.location !== 'Online' ? city(c.location) : '',
    placeWords: slugify(c.location || '').split('-').filter(Boolean),
  }));
  for (let i = 0; i < prepared.length; i++) {
    for (let j = i + 1; j < prepared.length; j++) {
      const a = prepared[i], b = prepared[j];
      if (NOT_DOUBLE_UPS.has([a.c.slug, b.c.slug].sort().join('|'))) continue;
      const pair = `"${a.c.name}" [${a.c.slug}] and "${b.c.name}" [${b.c.slug}]`;
      const sameCity = a.city && a.city === b.city;
      const sameWeek = a.c.event_start && b.c.event_start && daysApart(a.c.event_start, b.c.event_start) <= 7;
      if (a.loose === b.loose || a.squash === b.squash) problems.push(`Near-same name: ${pair}`);
      else if (a.place && a.place === b.place) problems.push(`Same place, both community data days: ${pair}`);
      else if (sameCity && a.dataDay && b.dataDay) problems.push(`Same city, both community data days: ${pair}`);
      else if (overlap(a.name, b.name, new Set([...a.placeWords, ...b.placeWords]))) problems.push(`Names share their main words: ${pair}`);
      else if (sameCity && sameWeek && (overlap(a.name, b.event) || overlap(a.event, b.name) || overlap(a.event, b.event))) {
        problems.push(`Same city and week, similar event names: ${pair}`);
      }
    }
  }
  return problems;
}
