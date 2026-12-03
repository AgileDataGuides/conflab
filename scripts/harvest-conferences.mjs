#!/usr/bin/env node
// Builds data/conferences.json from the public events API of
// https://callfordataspeakers.com (the site invites this: "You can
// programmatically retrieve this list").
//
// What it does:
//   1. Reads the events (from the API, or from a saved JSON file).
//   2. Drops user groups. This app rates conferences, not monthly meetups.
//   3. Merges double ups into one conference:
//        - the same event listed twice (two sources, or sessions + workshops)
//        - the same conference listed for two years
//   4. Keeps conferences already in data/conferences.json that left the API,
//      so a conference with ratings never disappears. Use --fresh to start clean.
//   5. Checks the full list for double ups it could not merge, and stops if it finds one.
//
// It never writes organiser email addresses.
//
// Usage:
//   node scripts/harvest-conferences.mjs                 (reads the live API, merges)
//   node scripts/harvest-conferences.mjs --fresh         (replaces the whole list)
//   node scripts/harvest-conferences.mjs --from file.json

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { slugify, dateText, daysApart, findDoubleUps } from './lib/conference-list.mjs';
import { mergeSubmitted } from './lib/submitted.mjs';

const API = 'https://callfordataspeakers.com/api/events';
const SOURCE_PAGE = 'https://callfordataspeakers.com/list';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outFile = join(root, 'data', 'conferences.json');
const args = process.argv.slice(2);
const fresh = args.includes('--fresh');
const fromFile = args.includes('--from') ? args[args.indexOf('--from') + 1] : null;

// Source names that the automatic clean-up cannot match to their conference.
// Key: the name exactly as the source lists it (trimmed). Value: the conference name.
const ALIASES = {
  'Data of Day Winnipeg 2026': 'Day of Data Winnipeg', // typo in the source, its URL says day-of-data-winnipeg
  'Pass Summit West (Seattle) - New Speaker Track': 'PASS Summit West: Seattle', // a track of the same event
  'SQL Saturday Atlanta 2026 - AI & BI': 'SQL Saturday Atlanta',
  // SQL Saturday events became "Day of Data" in 2026 (the source's own links show
  // it: "Day of Data Richmond 2026" lives at /sql-saturday-rva-2026). Same city,
  // same yearly event, so the Lima rows are one conference.
  'SQL Saturday Lima 2025': 'Day of Data Lima',
};

// Clean "City, Country" and region for rows where the source gives a street
// address, a venue name, or no region. Key: the conference slug.
const US = 'United States';
const PLACES = {
  'day-of-data-winnipeg': ['Winnipeg, Canada', 'North America'],
  'day-of-data-detroit': [`Ann Arbor, Michigan, ${US}`, 'North America'],
  'day-of-data-lima': ['Lima, Peru', 'South America'],
  'day-of-data-richmond': [`Richmond, Virginia, ${US}`, 'North America'],
  // The source venue reads "TBD ... Lima - Peru". The event name and its own link say Trujillo.
  'day-of-data-trujillo': ['Trujillo, Peru', 'South America'],
  'day-of-data-vitoria': ['Vitória, Brazil', 'South America'],
  'houston-day-of-data-and-ai': [`Houston, Texas, ${US}`, 'North America'],
  'minnesota-day-of-data': [`Saint Paul, Minnesota, ${US}`, 'North America'],
  'pnw-day-of-data': [`Vancouver, Washington, ${US}`, 'North America'],
  'salt-lake-city-day-of-data': [`Salt Lake City, Utah, ${US}`, 'North America'],
  'seattle-day-of-data': [`Seattle, Washington, ${US}`, 'North America'],
  'sql-saturday-atlanta': [`Alpharetta, Georgia, ${US}`, 'North America'],
  'sql-saturday-belo-horizonte': ['Belo Horizonte, Brazil', 'South America'],
  'sql-saturday-joinville': ['Joinville, Brazil', 'South America'],
  'sql-saturday-wellington': ['Porirua, New Zealand', 'Oceania'],
  'sql-saturday-toronto': ['Toronto, Canada', 'North America'],
  dataconf: ['Johannesburg, South Africa', 'Africa'],
  'microsoft-fabric-sql-community-conference-apac': ['Sydney, Australia', 'Oceania'],
  'pass-summit-west-seattle': [`Seattle, Washington, ${US}`, 'North America'],
};

// ---------- helpers ----------

const day = (iso) => (iso ? String(iso).slice(0, 10) : null);

// "Data Saturday #93 - Brisbane 2027" -> "Data Saturday Brisbane".
// Strips the parts that change from year to year, so every year maps to one conference.
function seriesName(raw) {
  const name = raw.trim();
  if (Object.hasOwn(ALIASES, name)) return ALIASES[name];
  return name
    .replace(/\s*[-:–]\s*(sessions|workshops)\s*$/i, '') // "... - Sessions" / "...: Workshops"
    .replace(/\(#\d+\)/g, ' ') // "(#1162)"
    .replace(/#\d+\s*-?/g, ' ') // "#93 -", "#11"
    .replace(/^\d+(st|nd|rd|th)\s+/i, '') // "4th International ..."
    .replace(/\b20\d\d(\s*[-/]\s*\d\d(\d\d)?)?\b/g, ' ') // "2026", "2025-2026", "25-26"
    .replace(/(^|\s)['’]\d\d\b/g, ' ') // "'26"
    .replace(/\s+([,:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/[\s\-–:,]+$/g, '')
    .trim();
}

// ---------- 1. read ----------

let rows;
if (fromFile) {
  rows = JSON.parse(readFileSync(fromFile, 'utf8'));
} else {
  const res = await fetch(API, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`The API answered ${res.status}`);
  rows = await res.json();
}
if (!Array.isArray(rows) || !rows.length) throw new Error('The source returned no events.');

// ---------- 2. drop user groups ----------

const isUserGroup = (r) => /usergroup/i.test(r.EventType || '');
const events = rows.filter((r) => !isUserGroup(r) && r.EventName && r.Date);

// ---------- 3. merge double ups ----------

// Step A: group rows by conference (the name without the year).
const bySlug = new Map();
for (const r of events) {
  const name = seriesName(r.EventName);
  const slug = slugify(name);
  if (!bySlug.has(slug)) bySlug.set(slug, { slug, name, rows: [] });
  bySlug.get(slug).rows.push(r);
}

const today = new Date().toISOString().slice(0, 10);
const merges = [];
const conferences = [];

for (const group of bySlug.values()) {
  // Step B: inside one conference, rows within 7 days of each other are the
  // same edition (for example a sessions call and a workshops call).
  const sorted = [...group.rows].sort((a, b) => day(a.Date).localeCompare(day(b.Date)));
  const editions = [];
  for (const r of sorted) {
    const last = editions[editions.length - 1];
    if (last && daysApart(day(r.Date), last.start) <= 7) last.rows.push(r);
    else editions.push({ start: day(r.Date), rows: [r] });
  }
  for (const e of editions) {
    e.start = e.rows.map((r) => day(r.Date)).sort()[0];
    // An end date more than 14 days after the start is a call window, not the event.
    const ends = e.rows.map((r) => day(r.EndDate)).filter((d) => d && daysApart(d, e.start) <= 14);
    const lastDay = [...e.rows.map((r) => day(r.Date)), ...ends].sort().pop();
    e.end = lastDay !== e.start ? lastDay : null;
    // Prefer the row the organiser entered (no Source) over the imported row.
    e.main = e.rows.find((r) => !r.Source && !/^precon$/i.test(r.EventType || '')) || e.rows.find((r) => !r.Source) || e.rows[0];
    e.precon = e.rows.some((r) => /precon/i.test(r.EventType || ''));
  }
  if (group.rows.length > 1) merges.push(`${group.name}  <=  ${group.rows.map((r) => `"${r.EventName.trim()}"`).join(' + ')}`);

  // The edition to show: the next one coming up, or else the latest one.
  const upcoming = editions.filter((e) => (e.end || e.start) >= today);
  const shown = upcoming.length ? upcoming[0] : editions[editions.length - 1];
  const m = shown.main;

  const regions = (m.Regions || '').split(',').map((s) => s.trim()).filter(Boolean);
  const online = /^(online|virtual|teams)\b/i.test((m.Venue || '').trim());
  const place = Object.hasOwn(PLACES, group.slug) ? PLACES[group.slug] : null;
  const region = place ? place[1] : regions.find((x) => !/virtual|in-person/i.test(x)) || (online || regions.includes('Virtual') ? 'Online' : 'Other');
  const location = place ? place[0] : online ? 'Online' : (m.Venue || '').trim();

  conferences.push({
    slug: group.slug,
    name: group.name,
    region,
    location,
    format: region === 'Online' ? 'Online' : regions.includes('Virtual') ? 'Hybrid' : 'In person',
    has_precon: shown.precon,
    event_name: m.EventName.trim().replace(/\s*[-:–]\s*(sessions|workshops)\s*$/i, ''),
    event_start: shown.start,
    event_end: shown.end,
    event_dates_text: dateText(shown.start, shown.end),
    event_url: m.URL || null,
    years_listed: [...new Set(editions.map((e) => Number(e.start.slice(0, 4))))].sort(),
  });
}

// ---------- 4. keep what is already there ----------
// This runs before the double-up check, so the check also covers a conference
// that left the API and came back under a new name.

let kept = 0;
let oldMeta = null;
if (!fresh && existsSync(outFile)) {
  const old = JSON.parse(readFileSync(outFile, 'utf8'));
  oldMeta = old.meta || null;
  const fresher = new Map(conferences.map((c) => [c.slug, c]));
  for (const was of old.conferences || []) {
    const now = fresher.get(was.slug);
    if (now) {
      // Same conference. Take the new event details. Keep the name and the extra
      // facts (organiser, topics, links) that another script added.
      const years = [...new Set([...(was.years_listed || []), ...now.years_listed])].sort();
      Object.assign(now, { ...was, ...now, name: was.name, years_listed: years });
    } else {
      conferences.push(was);
      kept++;
    }
  }
}

// Conferences that people submitted (data/submitted/). This also covers --fresh,
// which drops the old list.
const submitted = mergeSubmitted(conferences);

// ---------- 5. check the full list for double ups that were not merged ----------

const problems = findDoubleUps(conferences);
if (problems.length) {
  console.error('Possible double ups. Add an ALIASES entry to merge a pair, or a NOT_DOUBLE_UPS entry (scripts/lib/conference-list.mjs) to keep both. A conference that a person submitted has its file in data/submitted/<short code>.json:\n  ' + problems.join('\n  '));
  process.exit(1);
}

// ---------- 6. write ----------

conferences.sort((a, b) => a.name.localeCompare(b.name));

const mine = { name: 'Call for Data Speakers', url: SOURCE_PAGE, as_of: today };
const sources = [mine, ...((oldMeta && oldMeta.sources) || []).filter((x) => x.name !== mine.name)];
const out = { meta: { sources, count: conferences.length }, conferences };
writeFileSync(outFile, JSON.stringify(out, null, 1) + '\n');

console.log(`Source rows: ${rows.length}`);
console.log(`User groups dropped: ${rows.filter(isUserGroup).length}`);
console.log(`Conference rows: ${events.length}`);
console.log(`Merged double ups (${merges.length}):\n  ${merges.join('\n  ')}`);
console.log(`Kept from the old list: ${kept}`);
console.log(`Put back from data/submitted: ${submitted}`);
console.log(`Conferences written: ${conferences.length}`);
