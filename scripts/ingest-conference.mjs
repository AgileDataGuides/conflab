#!/usr/bin/env node
// Turns one "Add a conference" GitHub issue into a conference in the list.
//
// Two modes:
//   node scripts/ingest-conference.mjs check   The issue was opened. Run the checks. Write nothing.
//   node scripts/ingest-conference.mjs add     A maintainer approved it. Run the checks again, then
//                                              save data/submitted/<slug>.json and data/conferences.json.
//
// Reads from the environment (never from shell arguments, the text is untrusted):
//   ISSUE_BODY, ISSUE_USER, ISSUE_NUMBER, ISSUE_CREATED, SITE_URL (optional)
// Writes the reply text to the file named in RESULT_FILE, and one status word to
// the file named in STATUS_FILE (if set):
//   ready        the checks passed (check mode)
//   near-match   the checks passed, and it looks like a conference in the list (check mode)
//   added        the conference is saved (add mode)
//   double-up    the conference is already in the list
//   rejected     a check failed
// Exit code 0 = ready, near-match or added. Exit code 2 = double-up or rejected.
//
// The robot never opens the website link.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { slugify, dateText, daysApart, findDoubleUpPairs, readApprovedPairs, NOT_DOUBLE_UPS, pairKey, REGION_BY_COUNTRY } from './lib/conference-list.mjs';
import { parseBody, oneLine, plain } from './lib/issue-form.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const listFile = join(root, 'data', 'conferences.json');
const submittedDir = join(root, 'data', 'submitted');
const pairsFile = join(root, 'data', 'not-double-ups.json');
const mode = process.argv[2] === 'add' ? 'add' : 'check';

const FORMATS = ['In person', 'Online', 'In person and online']; // Keep the list in app.js the same.
const MIN_NAME = 3;
const MAX_NAME = 100;
const MAX_PLACE = 80;
const MAX_ORGANISER = 80;
const MAX_URL = 200;
const FIRST_DATE = '2019-01-01';
const YEARS_AHEAD = 3;
const MAX_EVENT_DAYS = 14;
const SURE = new Set(['slug', 'link', 'near-name']);
// Other names people type for a country in REGION_BY_COUNTRY.
const COUNTRY_ALIASES = { usa: 'United States', us: 'United States', 'united states of america': 'United States', uk: 'United Kingdom', england: 'United Kingdom', scotland: 'United Kingdom', wales: 'United Kingdom', 'czech republic': 'Czechia', turkey: 'Türkiye', 'the netherlands': 'Netherlands', 'hong kong': 'Hong Kong SAR China', uae: 'United Arab Emirates' };

function finish(status, message) {
  if (process.env.RESULT_FILE) writeFileSync(process.env.RESULT_FILE, message + '\n');
  if (process.env.STATUS_FILE) writeFileSync(process.env.STATUS_FILE, status + '\n');
  console.log(`${status}\n${message}`);
  process.exit(['ready', 'near-match', 'added'].includes(status) ? 0 : 2);
}
const reject = (message) => finish('rejected', message);

// A real calendar date in YYYY-MM-DD form.
function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

// The name without a year, so every year of a conference is one entry.
function cleanName(raw) {
  return plain(raw)
    .replace(/\b20\d\d\b/g, ' ')
    .replace(/(^|\s)'\d\d\b/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-:,.]+|[\s\-:,]+$/g, '')
    .trim();
}

// Returns the link in a standard form, or null when it breaks a rule.
function cleanWebsite(raw) {
  if (!raw || raw.length > MAX_URL || /\s/.test(raw)) return null;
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
  return url.href;
}

function regionFor(location, format) {
  if (format === 'Online') return 'Online';
  const typed = location.split(',').pop().trim();
  const alias = COUNTRY_ALIASES[typed.toLowerCase()];
  const country = alias || Object.keys(REGION_BY_COUNTRY).find((c) => c.toLowerCase() === typed.toLowerCase());
  return (country && REGION_BY_COUNTRY[country]) || 'Other';
}

// ---------- read the issue ----------

const user = (process.env.ISSUE_USER ?? '').slice(0, 100);
const issue = Number.parseInt(process.env.ISSUE_NUMBER ?? '', 10);
const created = /^\d{4}-\d{2}-\d{2}T/.test((process.env.ISSUE_CREATED ?? '').slice(0, 40)) ? process.env.ISSUE_CREATED.slice(0, 40) : new Date().toISOString();
const siteText = (process.env.SITE_URL ?? '').slice(0, 200);
const site = /^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9._/-]*$/.test(siteText) ? siteText : '';
const pageLink = (slug) => (site ? `${site}#/c/${slug}` : `the conference with the code \`${slug}\``);

if (!/^[A-Za-z0-9-]{1,39}$/.test(user)) reject('The GitHub user name is not one this app accepts.');
if (!Number.isInteger(issue)) reject('The issue number is missing.');

const f = parseBody(process.env.ISSUE_BODY ?? '');
const field = (label) => oneLine(f[label] ?? '');

// ---------- the checks ----------
// The typed values are left out of every "rejected" reply on purpose. They are untrusted text.

for (const [label, shown] of [['conference name', 'Conference name'], ['website', 'Website'], ['city and country', 'City and country'], ['start date', 'Start date'], ['format', 'Format']]) {
  if (!field(label)) reject(`The "${shown}" field is empty. Use the "Add a conference" form on the site so the fields fill in for you.`);
}

const name = cleanName(field('conference name'));
if (name.length < MIN_NAME || name.length > MAX_NAME || !/\p{L}/u.test(name)) {
  reject(`The conference name must be ${MIN_NAME} to ${MAX_NAME} characters and hold at least 1 letter. Leave the year out.`);
}
if (/\b(meet-?ups?|user ?groups?)\b/i.test(name)) {
  reject('Conflab lists conferences. It does not list meetup series or user groups.');
}

// The slug becomes a file name and a link, so it must be plain.
const slug = slugify(name);
if (!/^[a-z0-9-]{1,120}$/.test(slug)) {
  reject('The conference name needs some plain letters (a to z) or digits, so the site can build a link for it.');
}

const website = cleanWebsite(field('website'));
if (!website) {
  reject(`The website must be a full link that starts with https://, with no user name, password or port, and ${MAX_URL} characters at most.`);
}

const format = FORMATS.find((x) => x.toLowerCase() === field('format').toLowerCase());
if (!format) reject(`The format must be one of: ${FORMATS.join(', ')}.`);

const typedPlace = plain(field('city and country'));
const online = format === 'Online' || /^online$/i.test(typedPlace);
const location = online ? 'Online' : typedPlace;
if (location.length < 2 || location.length > MAX_PLACE) reject(`The city and country must be 2 to ${MAX_PLACE} characters, for example "Auckland, New Zealand". Use "Online" for an online event.`);

const today = new Date().toISOString().slice(0, 10);
const lastDate = `${Number(today.slice(0, 4)) + YEARS_AHEAD}${today.slice(4)}`;
const start = field('start date');
const end = field('end date') || null;
if (!isDate(start) || start < FIRST_DATE || start > lastDate) {
  reject(`The start date must be a real date in the form YYYY-MM-DD, from ${FIRST_DATE} to ${lastDate}.`);
}
if (end !== null && (!isDate(end) || end < start || daysApart(start, end) > MAX_EVENT_DAYS)) {
  reject(`The end date must be a real date in the form YYYY-MM-DD, on or after the start date and at most ${MAX_EVENT_DAYS} days after it. Leave it empty for a 1-day event.`);
}

const organiser = plain(field('organiser')).slice(0, MAX_ORGANISER) || null;
const finalFormat = online ? 'Online' : format;
const year = Number(start.slice(0, 4));

const conference = {
  slug,
  name,
  region: regionFor(location, finalFormat),
  location,
  format: finalFormat,
  has_precon: false,
  event_name: `${name} ${year}`,
  event_start: start,
  event_end: end && end !== start ? end : null,
  event_dates_text: dateText(start, end),
  event_url: website,
  years_listed: [year],
  organizer: organiser,
  category: null,
  topics: [],
  status_note: null,
  source: 'community',
  added_by: user,
  added_issue: issue,
  added_date: created.slice(0, 10),
};

// ---------- the double-up check ----------

const data = JSON.parse(readFileSync(listFile, 'utf8'));
const list = data.conferences;
const pairs = findDoubleUpPairs([...list, conference]).filter((p) => p.a === conference || p.b === conference);
const other = (p) => (p.a === conference ? p.b : p.a);

const sure = pairs.find((p) => SURE.has(p.kind));
if (sure || existsSync(join(submittedDir, `${slug}.json`))) {
  const have = sure ? other(sure) : list.find((c) => c.slug === slug);
  finish('double-up', have ? `This conference is already in Conflab as \`${plain(have.name)}\`. You can rate it here: ${pageLink(have.slug)}` : 'This conference is already in Conflab.');
}

const near = [...new Map(pairs.map((p) => [other(p).slug, other(p)])).values()];

const summary = [
  `- Name: \`${name}\``,
  `- Place: \`${location}\` (${conference.region})`,
  `- Dates: ${conference.event_dates_text}`,
  `- Format: ${finalFormat}`,
  organiser ? `- Organiser: \`${organiser}\`` : null,
].filter(Boolean).join('\n');
const lookAlikes = near.map((c) => `- \`${plain(c.name)}\`: ${pageLink(c.slug)}`).join('\n');

if (mode === 'check') {
  if (near.length) {
    finish('near-match', `The checks passed, and the name looks like ${near.length === 1 ? 'a conference' : 'conferences'} already in Conflab:\n\n${lookAlikes}\n\nIf yours is one of these, rate it there and close this issue. If it is a different conference, do nothing. A maintainer will decide.\n\n${summary}`);
  }
  finish('ready', `The checks passed. A maintainer will look at it next. You do not need to do anything.\n\n${summary}`);
}

// ---------- add mode: save ----------

// A maintainer approved a near match, so each pair is two different conferences.
if (near.length) {
  const known = readApprovedPairs(); // skips a broken file or a bad entry
  for (const c of near) {
    const pair = pairKey(slug, c.slug);
    NOT_DOUBLE_UPS.add(pair);
    if (!known.some((p) => p.pair === pair)) known.push({ pair, issue });
  }
  known.sort((a, b) => a.pair.localeCompare(b.pair));
  writeFileSync(pairsFile, JSON.stringify({ pairs: known }, null, 1) + '\n');
}

const conferences = [...list, conference].sort((a, b) => a.name.localeCompare(b.name));
const left = findDoubleUpPairs(conferences);
if (left.length) {
  // Not the submitter's fault. The list itself has a double up.
  console.error('The list has double ups:\n  ' + left.map((p) => p.text).join('\n  '));
  process.exit(1);
}

mkdirSync(submittedDir, { recursive: true });
writeFileSync(join(submittedDir, `${slug}.json`), JSON.stringify(conference, null, 1) + '\n');
writeFileSync(listFile, JSON.stringify({ meta: { ...data.meta, count: conferences.length }, conferences }, null, 1) + '\n');

finish('added', `Added \`${name}\` to Conflab. It shows on the site within a few minutes, and you can rate it here: ${pageLink(slug)}`);
