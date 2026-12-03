// The rules for a conference that a person submitted, in one place.
// Two readers use them:
//   - scripts/ingest-conference.mjs, when it checks an issue and writes data/submitted/<slug>.json
//   - mergeSubmitted() below, when a list script reads those files back
// Both go through buildRecord(), so a file the robot writes is always a file
// a list refresh accepts, and a file edited by hand gets the same checks as an issue.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { slugify, dateText, daysApart, REGION_BY_COUNTRY } from './conference-list.mjs';
import { plain } from './issue-form.mjs';

const submittedDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'submitted');

export const FORMATS = ['In person', 'Online', 'In person and online']; // Keep the list in add-conference.js the same.
export const MIN_NAME = 3;
export const MAX_NAME = 100;
export const MAX_PLACE = 80;
export const MAX_ORGANISER = 80;
export const MAX_URL = 200; // Counts the stored link, after encoding. Keep add-conference.js the same.
export const FIRST_DATE = '2019-01-01';
export const MAX_EVENT_DAYS = 14;
export const USER_NAME = /^[A-Za-z0-9-]{1,39}$/;
const SLUG = /^[a-z0-9-]{1,120}$/;

// Other names people type for a country in REGION_BY_COUNTRY.
const COUNTRY_ALIASES = { usa: 'United States', us: 'United States', 'united states of america': 'United States', uk: 'United Kingdom', england: 'United Kingdom', scotland: 'United Kingdom', wales: 'United Kingdom', 'czech republic': 'Czechia', turkey: 'Türkiye', 'the netherlands': 'Netherlands', 'hong kong': 'Hong Kong SAR China', uae: 'United Arab Emirates' };

// A real calendar date in YYYY-MM-DD form.
export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

// Returns the link in its stored form, or null when it breaks a rule.
// The length limit counts the stored form. Encoding can make a link much longer
// than the typed text (one Chinese character becomes 9 characters).
export function cleanWebsite(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > MAX_URL || /\s/.test(raw)) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password || url.port) return null;
  // A host name with a dot, and not a bare number address.
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(url.hostname) || /^[\d.]+$/.test(url.hostname)) return null;
  // A backtick would end the code text the robot's reply shows the link in.
  if (url.href.length > MAX_URL || url.href.includes('`')) return null;
  return url.href;
}

// True when the host is written in punycode ("xn--..."). A browser can show
// such a host with letters that look like other letters.
export function isPunycodeHost(website) {
  return new URL(website).hostname.split('.').some((label) => label.startsWith('xn--'));
}

// True when one word mixes Latin letters with Cyrillic or Greek letters.
// "Kаfka" with a Cyrillic "а" looks like "Kafka" and is a different name to the double-up check.
export function mixesScripts(text) {
  return String(text)
    .slice(0, 1000)
    .split(/[^\p{L}\p{N}]+/u)
    .some((word) => /\p{Script=Latin}/u.test(word) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(word));
}

export function regionFor(location, format) {
  if (format === 'Online') return 'Online';
  const typed = location.split(',').pop().trim();
  const alias = Object.hasOwn(COUNTRY_ALIASES, typed.toLowerCase()) ? COUNTRY_ALIASES[typed.toLowerCase()] : null;
  const country = alias || Object.keys(REGION_BY_COUNTRY).find((c) => c.toLowerCase() === typed.toLowerCase());
  return (country && REGION_BY_COUNTRY[country]) || 'Other';
}

// Builds the stored record from 10 facts, or returns null when a fact breaks a rule.
// The record holds a fixed list of keys. Every other value is worked out here
// (slug, region, event name, date text), never taken from the input.
export function buildRecord({ name, website, location, format, start, end, organiser, user, issue, date }) {
  const text = (v, min, max) => typeof v === 'string' && v.length >= min && v.length <= max && plain(v) === v;
  if (!text(name, MIN_NAME, MAX_NAME) || !/\p{L}/u.test(name) || mixesScripts(name)) return null;
  const slug = slugify(name);
  if (!SLUG.test(slug)) return null;
  if (!FORMATS.includes(format)) return null;
  if (!text(location, 2, MAX_PLACE) || (format === 'Online') !== (location === 'Online')) return null;
  if (!isDate(start) || start < FIRST_DATE) return null;
  if (end != null && (!isDate(end) || end <= start || daysApart(start, end) > MAX_EVENT_DAYS)) return null;
  if (cleanWebsite(website) !== website) return null;
  if (organiser != null && !text(organiser, 1, MAX_ORGANISER)) return null;
  if (typeof user !== 'string' || !USER_NAME.test(user)) return null;
  if (!Number.isInteger(issue) || issue < 1) return null;
  if (!isDate(date)) return null;
  const year = Number(start.slice(0, 4));
  return {
    slug,
    name,
    region: regionFor(location, format),
    location,
    format,
    has_precon: false,
    event_name: `${name} ${year}`,
    event_start: start,
    event_end: end ?? null,
    event_dates_text: dateText(start, end ?? null),
    event_url: website,
    years_listed: [year],
    organizer: organiser ?? null,
    category: null,
    topics: [],
    status_note: null,
    source: 'community',
    added_by: user,
    added_issue: issue,
    added_date: date,
  };
}

// Reads one file from data/submitted/. Returns the record, or null for a file
// that is broken, edited by hand into a bad state, or named wrongly.
export function readSubmitted(dir, file) {
  let sub;
  try {
    sub = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  } catch {
    return null;
  }
  if (!sub || typeof sub !== 'object' || Array.isArray(sub) || sub.source !== 'community') return null;
  const record = buildRecord({
    name: sub.name,
    website: sub.event_url,
    location: sub.location,
    format: sub.format,
    start: sub.event_start,
    end: sub.event_end,
    organiser: sub.organizer,
    user: sub.added_by,
    issue: sub.added_issue,
    date: sub.added_date,
  });
  return record && file === `${record.slug}.json` ? record : null;
}

// Conferences that people submitted live one per file in data/submitted/.
// That folder is the master copy. Every script that rebuilds the list calls
// this before the double-up check, so a rebuild never drops a submitted conference.
//
// A submitted file only ever ADDS a conference. When the list already holds the
// slug, the file changes nothing. So a file cannot rename a conference that came
// from a source, or change its facts.
// A bad file is skipped with a warning. It never stops the rebuild.
export function mergeSubmitted(conferences, dir = submittedDir) {
  if (!existsSync(dir)) return 0;
  const slugs = new Set(conferences.map((c) => c.slug));
  let added = 0;
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const record = readSubmitted(dir, file);
    if (!record) {
      // The file name is shown as a JSON string, cut short, so it cannot break the line.
      console.warn(`Warning: skipped the bad file data/submitted/${JSON.stringify(file.slice(0, 130))}.`);
      continue;
    }
    if (slugs.has(record.slug)) continue;
    conferences.push(record);
    slugs.add(record.slug);
    added++;
  }
  return added;
}
