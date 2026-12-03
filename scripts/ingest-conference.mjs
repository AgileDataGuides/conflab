#!/usr/bin/env node
// Turns one "Add a conference" GitHub issue into a conference in the list.
//
// Two modes:
//   node scripts/ingest-conference.mjs check   The issue was opened or edited. Run the checks. Write nothing.
//   node scripts/ingest-conference.mjs add     A maintainer approved it. Run the checks again, then
//                                              save data/submitted/<slug>.json and data/conferences.json.
//
// Reads from the environment (never from shell arguments, the text is untrusted):
//   ISSUE_BODY, ISSUE_USER, ISSUE_NUMBER, ISSUE_CREATED
//   SITE_URL          (optional) the site address, for links in the reply
//   OPEN_SUGGESTIONS  (optional, check mode) how many conference issues this person has open, with this one
//   CHECKED_CODE      (add mode) the check code from the robot's newest reply on the issue
// Writes the reply text to the file named in RESULT_FILE, and one status word to
// the file named in STATUS_FILE (if set):
//   ready        the checks passed (check mode)
//   near-match   the checks passed, and it looks like a conference in the list (check mode)
//   added        the conference is saved (add mode)
//   changed      the issue text or its look-alikes changed after the robot's last check, so it is not added (add mode)
//   double-up    the conference is already in the list
//   too-many     this person already has 3 suggestions open
//   rejected     a check failed
// Exit code 0 = ready, near-match or added. Exit code 2 = every other status.
//
// The check code: a maintainer approves what the robot's reply shows. The reply
// ends with a short SHA-256 of the issue text and of the look-alikes it names.
// Add mode works out the code again and refuses when it differs. So nobody can
// change the issue between the robot's reply and the approval, and a look-alike
// that the reply did not name is never recorded as approved.
//
// The robot never opens the website link.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { slugify, daysApart, findDoubleUpPairs, readApprovedPairs, NOT_DOUBLE_UPS, pairKey } from './lib/conference-list.mjs';
import { parseBodyStrict, oneLine, plain } from './lib/issue-form.mjs';
import {
  FORMATS, MIN_NAME, MAX_NAME, MAX_PLACE, MAX_ORGANISER, MAX_URL, FIRST_DATE, MAX_EVENT_DAYS, USER_NAME,
  isDate, cleanWebsite, isPunycodeHost, mixesScripts, buildRecord,
} from './lib/submitted.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const listFile = join(root, 'data', 'conferences.json');
const submittedDir = join(root, 'data', 'submitted');
const pairsFile = join(root, 'data', 'not-double-ups.json');
const mode = process.argv[2] === 'add' ? 'add' : 'check';

const YEARS_AHEAD = 3;
const MAX_OPEN = 3; // One person can have this many suggestions waiting for a maintainer.
const SURE = new Set(['slug', 'link', 'near-name']);

function finish(status, message) {
  if (process.env.RESULT_FILE) writeFileSync(process.env.RESULT_FILE, message + '\n');
  if (process.env.STATUS_FILE) writeFileSync(process.env.STATUS_FILE, status + '\n');
  console.log(`${status}\n${message}`);
  process.exit(['ready', 'near-match', 'added'].includes(status) ? 0 : 2);
}
const reject = (message) => finish('rejected', message);

// The name without a year, so every year of a conference is one entry.
function cleanName(raw) {
  return plain(raw)
    .replace(/\b20\d\d\b/g, ' ')
    .replace(/(^|\s)'\d\d\b/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-:,.]+|[\s\-:,]+$/g, '')
    .trim();
}

// ---------- read the issue ----------

const body = process.env.ISSUE_BODY ?? '';
const user = (process.env.ISSUE_USER ?? '').slice(0, 100);
const issue = Number.parseInt(process.env.ISSUE_NUMBER ?? '', 10);
const created = /^\d{4}-\d{2}-\d{2}T/.test((process.env.ISSUE_CREATED ?? '').slice(0, 40)) ? process.env.ISSUE_CREATED.slice(0, 10) : new Date().toISOString().slice(0, 10);
const siteText = (process.env.SITE_URL ?? '').slice(0, 200);
const site = /^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9._/-]*$/.test(siteText) ? siteText : '';
const pageLink = (slug) => (site ? `${site}#/c/${slug}` : `the conference with the code \`${slug}\``);

if (!USER_NAME.test(user)) reject('The GitHub user name is not one this app accepts.');
if (!Number.isInteger(issue) || issue < 1) reject('The issue number is missing.');

if (mode === 'check' && Number.parseInt((process.env.OPEN_SUGGESTIONS ?? '').slice(0, 6), 10) > MAX_OPEN) {
  finish('too-many', `You already have ${MAX_OPEN} conference suggestions that wait for a maintainer. Wait for a reply on those, then send this one again from the site.`);
}

const form = parseBodyStrict(body);
if (form.problem === 'long') reject('The issue text is too long. Use the "Add a conference" form on the site so the fields fill in for you.');
if (form.problem === 'html') reject('The issue text holds HTML (a "<" followed by a letter, "!" or "/"). GitHub can hide such text from a reader, so the robot does not accept it. Take it out and send the conference again from the site.');
if (form.problem === 'repeat') reject('The issue text uses the same field heading twice. Use the "Add a conference" form on the site so each field shows once.');
const f = form.fields;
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
if (mixesScripts(name)) {
  reject('A word in the conference name mixes Latin letters (a to z) with Cyrillic or Greek letters. Such a word can look the same as a name that is already in the list. Type the name in one alphabet.');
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
  reject(`The website must be a full link that starts with https://, with no user name, password or port. It can be ${MAX_URL} characters at most. Letters outside a to z count as up to 9 characters each.`);
}

const typedFormat = FORMATS.find((x) => x.toLowerCase() === field('format').toLowerCase());
if (!typedFormat) reject(`The format must be one of: ${FORMATS.join(', ')}.`);

const typedPlace = plain(field('city and country'));
const online = typedFormat === 'Online' || /^online$/i.test(typedPlace);
const format = online ? 'Online' : typedFormat;
const location = online ? 'Online' : typedPlace;
if (location.length < 2 || location.length > MAX_PLACE) reject(`The city and country must be 2 to ${MAX_PLACE} characters, for example "Auckland, New Zealand". Use "Online" for an online event.`);

const today = new Date().toISOString().slice(0, 10);
const lastDate = `${Number(today.slice(0, 4)) + YEARS_AHEAD}${today.slice(4)}`;
const start = field('start date');
const typedEnd = field('end date') || null;
if (!isDate(start) || start < FIRST_DATE || start > lastDate) {
  reject(`The start date must be a real date in the form YYYY-MM-DD, from ${FIRST_DATE} to ${lastDate}.`);
}
if (typedEnd !== null && (!isDate(typedEnd) || typedEnd < start || daysApart(start, typedEnd) > MAX_EVENT_DAYS)) {
  reject(`The end date must be a real date in the form YYYY-MM-DD, on or after the start date and at most ${MAX_EVENT_DAYS} days after it. Leave it empty for a 1-day event.`);
}
const end = typedEnd && typedEnd !== start ? typedEnd : null;
const organiser = plain(field('organiser')).slice(0, MAX_ORGANISER).trim() || null;

// The same builder reads the files in data/submitted/ back, so a file this
// script writes is always one a list refresh accepts.
const conference = buildRecord({ name, website, location, format, start, end, organiser, user, issue, date: created });
if (!conference) {
  console.error('The checks passed, but the record builder refused the entry. The two sets of rules differ.');
  process.exit(1);
}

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

// The check code covers the issue text and the look-alikes the reply names.
// So an approval counts only for the same text and the same look-alikes.
const checkCode = createHash('sha256').update(body).update(`\n${near.map((c) => c.slug).sort().join('|')}`).digest('hex').slice(0, 16);

// ---------- the reply a maintainer approves ----------
// It shows every stored fact, so a maintainer never approves a value they did not see.
// Typed text sits inside backticks: code text cannot hold a link or a mention.

const summary = [
  'What the robot will store:',
  '',
  `- Name: \`${conference.name}\``,
  `- Short code: \`${conference.slug}\``,
  `- Website: \`${conference.event_url}\``,
  isPunycodeHost(conference.event_url) ? '- ⚠ The website host starts with `xn--`. A browser shows such a host with letters from another alphabet, and it can look like a well-known site. Check the link with care.' : null,
  `- Place: \`${conference.location}\` (${conference.region})`,
  `- Dates: ${conference.event_dates_text}`,
  `- Format: ${conference.format}`,
  `- Organiser: ${conference.organizer ? `\`${conference.organizer}\`` : 'none'}`,
  `- Added by: \`${conference.added_by}\``,
  '',
  `Check code: \`${checkCode}\``,
].filter((line) => line !== null).join('\n');

const lookAlikes = near.map((c) => `- \`${plain(c.name)}\`: ${pageLink(c.slug)}`).join('\n');
const checkStatus = near.length ? 'near-match' : 'ready';
const checkReply = near.length
  ? `The checks passed, and the name looks like ${near.length} ${near.length === 1 ? 'conference' : 'conferences'} already in Conflab:\n\n${lookAlikes}\n\nIf yours is one of these, rate it there and close this issue. If it is a different conference, do nothing. A maintainer will decide.\n\nFor the maintainer: the label \`approved\` adds this conference and records ${near.length} ${near.length === 1 ? 'pair' : 'pairs'} as different conferences, one for each name above.\n\n${summary}`
  : `The checks passed. A maintainer will look at it next. You do not need to do anything.\n\n${summary}`;

if (mode === 'check') finish(checkStatus, checkReply);

// ---------- add mode: save ----------

// The maintainer approved what the robot's newest reply shows. When the issue
// text is not the text of that reply, do not add it. Show the new content instead.
const checkedCode = (process.env.CHECKED_CODE ?? '').slice(0, 64);
if (checkedCode !== checkCode) {
  finish('changed', `The issue text, or the list of conferences it looks like, changed after the robot's last check. So the conference is not added. The robot checked again:\n\n${checkReply}\n\nFor the maintainer: read this reply, then add the label \`approved\` again.`);
}

// A maintainer approved a near match, so each pair is two different conferences.
// The check code above proves these are the look-alikes the robot's reply named.
const recorded = near.map((c) => `\`${plain(c.name)}\``);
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

const pairNote = recorded.length ? ` The robot recorded it as a different conference from ${recorded.join(' and from ')}.` : '';
finish('added', `Added \`${name}\` to Conflab. It shows on the site within a few minutes, and you can rate it here: ${pageLink(slug)}${pairNote}`);
