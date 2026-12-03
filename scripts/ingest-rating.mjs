#!/usr/bin/env node
// Turns one "Rate a conference" GitHub issue into a rating file, then rebuilds
// data/ratings.json (the summary the site reads).
//
// Reads from the environment (never from shell arguments, the text is untrusted):
//   ISSUE_BODY, ISSUE_USER, ISSUE_NUMBER, ISSUE_CREATED
// Writes a one-line result to the file named in RESULT_FILE (if set).
// Exit code 0 = rating saved. Exit code 2 = rating rejected (the reason is in the result).
//
// Run with --rebuild-only to rebuild data/ratings.json from the rating files.

import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ratingsDir = join(root, 'data', 'ratings');
const ROLES = ['Attendee', 'Speaker', 'Sponsor or exhibitor', 'Organiser or volunteer'];
const MAX_REVIEW = 1000;
const MAX_BEST_FOR = 200;
const FIRST_YEAR = 2019; // The site offers years from here. Keep config.js firstRatingYear the same.

function finish(ok, message) {
  if (process.env.RESULT_FILE) writeFileSync(process.env.RESULT_FILE, message + '\n');
  console.log(message);
  process.exit(ok ? 0 : 2);
}

// An issue form body looks like: "### Label\n\nvalue\n\n### Next label\n\nvalue".
// Only the first use of each label counts, so review text cannot overwrite a field.
function parseBody(body) {
  const fields = {};
  const parts = body.replace(/\r\n/g, '\n').split(/^### +/m).slice(1);
  for (const part of parts) {
    const nl = part.indexOf('\n');
    const label = (nl === -1 ? part : part.slice(0, nl)).trim().toLowerCase();
    const value = (nl === -1 ? '' : part.slice(nl + 1)).trim();
    if (!(label in fields)) fields[label] = value === '_No response_' ? '' : value;
  }
  return fields;
}

function score(value, required) {
  const n = Number.parseInt(value, 10);
  if (Number.isInteger(n) && n >= 1 && n <= 5 && /^[1-5]\b/.test(value.trim())) return n;
  if (required) return undefined;
  return null;
}

function cleanText(value, max) {
  // Drop control characters, collapse blank runs, cap the length.
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

function mean(values) {
  const nums = values.filter((v) => typeof v === 'number');
  if (!nums.length) return null;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100;
}

function rebuild() {
  const conferences = {};
  if (existsSync(ratingsDir)) {
    for (const slug of readdirSync(ratingsDir).sort()) {
      const dir = join(ratingsDir, slug);
      let files;
      try {
        files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
      } catch {
        continue;
      }
      const ratings = files.map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
      if (!ratings.length) continue;
      ratings.sort((a, b) => String(b.date).localeCompare(String(a.date)));
      conferences[slug] = {
        count: ratings.length,
        overall: mean(ratings.map((r) => r.overall)),
        content: mean(ratings.map((r) => r.content)),
        networking: mean(ratings.map((r) => r.networking)),
        value: mean(ratings.map((r) => r.value)),
        ratings,
      };
    }
  }
  const total = Object.values(conferences).reduce((a, c) => a + c.count, 0);
  writeFileSync(
    join(root, 'data', 'ratings.json'),
    JSON.stringify({ total_ratings: total, conferences }, null, 1) + '\n',
  );
  return total;
}

if (process.argv.includes('--rebuild-only')) {
  const total = rebuild();
  console.log(`Rebuilt data/ratings.json with ${total} ratings`);
  process.exit(0);
}

const body = process.env.ISSUE_BODY ?? '';
const user = process.env.ISSUE_USER ?? '';
const issue = Number.parseInt(process.env.ISSUE_NUMBER ?? '', 10);
const created = process.env.ISSUE_CREATED ?? new Date().toISOString();

if (!/^[A-Za-z0-9-]{1,39}$/.test(user)) finish(false, 'The GitHub user name is not one this app accepts.');
if (!Number.isInteger(issue)) finish(false, 'The issue number is missing.');

const f = parseBody(body);
const slug = (f['conference'] ?? '').trim().toLowerCase();
const list = JSON.parse(readFileSync(join(root, 'data', 'conferences.json'), 'utf8')).conferences;
const conference = list.find((c) => c.slug === slug);
if (!/^[a-z0-9-]{1,120}$/.test(slug) || !conference) {
  // The typed value is left out of the reply on purpose. It is untrusted text.
  finish(false, 'The value in the Conference field is not a conference in the list. Use the Rate button on the site so the conference fills in for you.');
}

const year = Number.parseInt(f['year you attended'] ?? '', 10);
const thisYear = new Date().getUTCFullYear();
if (!/^\d{4}$/.test((f['year you attended'] ?? '').trim()) || year < FIRST_YEAR || year > thisYear) {
  finish(false, `The year must be between ${FIRST_YEAR} and ${thisYear}. You can only rate an event that has happened.`);
}
// There is no check against the event date. The list holds one date for each
// conference, and many conferences run more than once a year, so such a check
// would refuse honest ratings.

const overall = score(f['overall rating'] ?? '', true);
if (overall === undefined) finish(false, 'The overall rating must be a number from 1 to 5.');

const role = ROLES.find((r) => r.toLowerCase() === (f['your role'] ?? '').trim().toLowerCase()) ?? 'Attendee';

const rating = {
  conference: slug,
  user,
  year,
  role,
  overall,
  content: score(f['content quality'] ?? '', false),
  networking: score(f['networking'] ?? '', false),
  value: score(f['value for money'] ?? '', false),
  best_for: cleanText(f['who should attend'] ?? '', MAX_BEST_FOR),
  review: cleanText(f['review'] ?? '', MAX_REVIEW),
  issue,
  date: created,
};

// One rating per person, per conference, per year. A new one replaces the old one.
const dir = join(ratingsDir, slug);
mkdirSync(dir, { recursive: true });
const file = join(dir, `${user.toLowerCase()}-${year}.json`);
const replaced = existsSync(file);
writeFileSync(file, JSON.stringify(rating, null, 1) + '\n');
rebuild();

finish(
  true,
  // The name comes from an outside list. Letters, digits and plain punctuation only,
  // so it cannot add a link or a mention to the robot's reply.
  `${replaced ? 'Updated' : 'Saved'} your ${overall}/5 rating for ${conference.name.replace(/[^\p{L}\p{N} .,:&+'()-]/gu, ' ')} (${year}). It shows on the site within a few minutes.`,
);
