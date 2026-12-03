#!/usr/bin/env node
// Adds the conferences from a Data Conference Database extract (Query.Farm,
// https://data-conference-database.com) to data/conferences.json.
//
// It keeps basic facts only: name, organiser, type, topics, place, dates and a
// link back to the full record. It leaves out their sponsor, talk and speaker data.
//
// A conference that is already in the list (from Call for Data Speakers) is not
// added twice. CROSS_SOURCE says which records are the same conference. After the
// merge the script runs the shared double-up check and stops if it finds a pair.
//
// Usage: node scripts/add-data-conference-database.mjs "/path/to/conferences.json"

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dateText, findDoubleUps } from './lib/conference-list.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outFile = join(root, 'data', 'conferences.json');
const src = process.argv[2];
if (!src) {
  console.error('Usage: node scripts/add-data-conference-database.mjs "/path/to/conferences.json"');
  process.exit(1);
}

// The same conference in both sources. Key: the slug in this extract.
// Value: the slug already in our list, and the name to show (optional).
const CROSS_SOURCE = {
  'data-platform-next-step': { slug: 'data-platform-next-step' },
  'data-point-prague': { slug: 'data-point-prague' },
  datagrillen: { slug: 'datagrillen' },
  'dataminds-connect': { slug: 'dataminds-connect' },
  datatune: { slug: 'datatune' },
  'fabric-february': { slug: 'fabric-february' },
  'power-bi-gebruikersdagen': { slug: 'power-bi-gebruikersdagen' },
  'power-bi-next-step': { slug: 'power-bi-next-step' },
  seaql: { slug: 'seaql' },
  sqlday: { slug: 'sqlday' },
  'ticino-data-conference': { slug: 'ticino-data-conference' },
  sqlkonferenz: { slug: 'sql-konferenz' },
  fabcon: { slug: 'fabcon-sqlcon', name: 'Microsoft Fabric Community Conference (FabCon)' },
  'pass-data-community-summit': { slug: 'pass-summit-west-seattle', name: 'PASS Data Community Summit' },
};

// Umbrella records for a whole series of city events. Our list already holds
// the city events one by one ("SQL Saturday Toronto", "Data Saturday Croatia"),
// and a person rates the event they went to, so the umbrella would be a double up.
const UMBRELLAS = new Set(['sqlsaturday', 'data-saturdays']);

// Meetup series. The harvest script drops user groups for the same reason:
// this app rates conferences, not regular meetups.
const MEETUPS = new Set(['duckdb-meetup', 'datafusion-meetup']);

// An organiser value longer than this is the source author's written history of
// the conference, not a plain fact, so it is left out.
const MAX_ORGANISER = 80;

const REGION_BY_COUNTRY = {
  Australia: 'Oceania', 'New Zealand': 'Oceania',
  Austria: 'Europe', Belgium: 'Europe', Czechia: 'Europe', Denmark: 'Europe', Estonia: 'Europe', Finland: 'Europe',
  France: 'Europe', Germany: 'Europe', Greece: 'Europe', Hungary: 'Europe', Ireland: 'Europe', Italy: 'Europe',
  Netherlands: 'Europe', Norway: 'Europe', Poland: 'Europe', Romania: 'Europe', Russia: 'Europe', Spain: 'Europe',
  Sweden: 'Europe', Switzerland: 'Europe', 'United Kingdom': 'Europe',
  Canada: 'North America', Mexico: 'North America', 'United States': 'North America',
  Brazil: 'South America', Chile: 'South America', Colombia: 'South America', Uruguay: 'South America',
  China: 'Asia', 'Hong Kong SAR China': 'Asia', India: 'Asia', Israel: 'Asia', Japan: 'Asia', 'Saudi Arabia': 'Asia',
  'Türkiye': 'Asia', 'United Arab Emirates': 'Asia',
  Kenya: 'Africa', Madagascar: 'Africa',
};

const input = JSON.parse(readFileSync(src, 'utf8'));
const list = JSON.parse(readFileSync(outFile, 'utf8'));
const bySlug = new Map(list.conferences.map((c) => [c.slug, c]));
const today = new Date().toISOString().slice(0, 10);
const isUpcoming = (c) => Boolean(c.event_start) && (c.event_end || c.event_start) >= today;

let added = 0, updated = 0, merged = 0, skipped = 0;
const noRegion = [];

for (const q of input.conferences) {
  if (UMBRELLAS.has(q.slug) || MEETUPS.has(q.slug)) {
    skipped++;
    continue;
  }
  const location = q.event_location && q.event_location !== '—' ? q.event_location : '';
  const country = location.split(',').pop().trim();
  const formats = q.formats || [];
  const onlineOnly = formats.length > 0 && formats.every((f) => f === 'online');
  const region = onlineOnly ? 'Online' : REGION_BY_COUNTRY[country] || 'Other';
  if (region === 'Other' && location) noRegion.push(`${q.name} (${location})`);

  const facts = {
    organizer: q.organizer && q.organizer.length <= MAX_ORGANISER ? q.organizer : null,
    category: q.category || null,
    topics: q.topics || [],
    status_note: q.dormant_note || null,
    source_url: q.url || null,
  };
  const event = {
    event_name: q.event_name || null,
    event_start: q.event_start || null,
    event_end: q.event_end && q.event_end !== q.event_start ? q.event_end : null,
    event_dates_text: dateText(q.event_start, q.event_end),
  };

  const cross = Object.hasOwn(CROSS_SOURCE, q.slug) ? CROSS_SOURCE[q.slug] : null;
  if (cross) {
    const have = bySlug.get(cross.slug);
    if (!have) throw new Error(`CROSS_SOURCE points at "${cross.slug}", which is not in the list.`);
    Object.assign(have, facts);
    if (cross.name) have.name = cross.name;
    // Keep the dates we have unless this extract knows a later upcoming event.
    if (event.event_start && !isUpcoming(have) && event.event_start > (have.event_start || '')) Object.assign(have, event);
    merged++;
    continue;
  }

  const record = {
    slug: q.slug,
    name: q.name,
    region,
    location: onlineOnly ? 'Online' : location,
    format: onlineOnly ? 'Online' : formats.includes('hybrid') || formats.includes('online') ? 'In person and online' : 'In person',
    has_precon: false,
    ...event,
    event_url: null,
    years_listed: [],
    ...facts,
  };
  const existing = bySlug.get(q.slug);
  if (existing && existing.source_url !== record.source_url) {
    throw new Error(`"${q.slug}" is already in the list from another source. Add it to CROSS_SOURCE if it is the same conference, or rename one.`);
  }
  if (!existing) {
    bySlug.set(q.slug, record);
    added++;
  } else if (existing.event_url || (existing.years_listed || []).length) {
    // The harvest has since found this conference on Call for Data Speakers.
    // Keep its event details and link. Only refresh the facts from this source.
    Object.assign(existing, facts);
    if (isUpcoming(existing)) existing.status_note = null;
    updated++;
  } else {
    Object.assign(existing, record);
    updated++;
  }
}

const conferences = [...bySlug.values()].sort((a, b) => a.name.localeCompare(b.name));

const problems = findDoubleUps(conferences);
if (problems.length) {
  console.error('Possible double ups. Add a CROSS_SOURCE entry to merge a pair, or a NOT_DOUBLE_UPS entry (scripts/lib/conference-list.mjs) to keep both:\n  ' + problems.join('\n  '));
  process.exit(1);
}

const sources = [
  ...(list.meta.sources || [{ name: list.meta.publisher, url: list.meta.source, as_of: list.meta.data_as_of }]).filter((s) => s.name !== 'Data Conference Database'),
  { name: 'Data Conference Database', url: input.meta?.source || 'https://data-conference-database.com/conferences', as_of: input.meta?.data_as_of || null },
];
writeFileSync(outFile, JSON.stringify({ meta: { sources, count: conferences.length }, conferences }, null, 1) + '\n');

console.log(`Source conferences: ${input.conferences.length}`);
console.log(`Already in the list, facts merged in: ${merged}`);
console.log(`Umbrella series and meetup series left out: ${skipped}`);
console.log(`Added: ${added}. Updated: ${updated}.`);
if (noRegion.length) console.log(`No region found for: ${noRegion.join('; ')}`);
console.log(`Conferences in the list now: ${conferences.length}`);
