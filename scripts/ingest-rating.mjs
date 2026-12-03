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
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ratingsDir = join(root, 'data', 'ratings');
const FIRST_YEAR = 2019; // The site offers years from here. Keep config.js firstRatingYear the same.

// The questions, the allowed answers and the counting live in rating-logic.js.
// The site uses the same file, so the two cannot drift apart.
const logic = createRequire(import.meta.url)(join(root, 'rating-logic.js'));
const { FIELDS, FIELD_ORDER, TEXT_FIELDS, MAX_LINE } = logic;

const USER_NAME = /^[A-Za-z0-9-]{1,39}$/;

function finish(ok, message) {
  if (process.env.RESULT_FILE) writeFileSync(process.env.RESULT_FILE, message + '\n');
  console.log(message);
  process.exit(ok ? 0 : 2);
}

// An issue form body looks like: "### Label\n\nvalue\n\n### Next label\n\nvalue".
// Only the first use of each label counts, so text typed into one field cannot overwrite another field.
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

// A "Go if" or "Skip if" line. Drop control characters, keep it on one line,
// drop a repeat of the lead words ("Go if you"), cap the length.
// The lead is dropped only when a space, a dot or the end follows it, so
// "Go if you're new" and "Go if your team is big" stay as typed.
// The cap counts whole code points, so it never cuts a one-part emoji in half.
// An emoji made of several parts (a flag, a family) can still lose its tail at the cap.
function cleanLine(value, lead, max) {
  const line = value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    // Zero-width and text-direction characters. They can hide text or make a line read backwards.
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(new RegExp(`^${lead}(?=[ .\u2026]|$)[ .\u2026]*`, 'i'), '');
  return [...line].slice(0, max).join('').trim();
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
      // A rating file can come from a merged pull request, so it is not trusted.
      // A file that does not parse, or that does not match its own name and
      // folder, is skipped with a warning. One bad file must not stop the rest.
      const ratings = [];
      for (const f of files) {
        let r;
        try {
          r = JSON.parse(readFileSync(join(dir, f), 'utf8'));
        } catch {
          console.error(`Skipped data/ratings/${slug}/${f}: it is not valid JSON.`);
          continue;
        }
        const ok = r && typeof r === 'object' && typeof r.user === 'string' && USER_NAME.test(r.user)
          && Number.isInteger(r.year) && r.conference === slug && f === `${r.user.toLowerCase()}-${r.year}.json`;
        if (!ok) {
          console.error(`Skipped data/ratings/${slug}/${f}: the user, year or conference inside does not match the file name and folder.`);
          continue;
        }
        ratings.push(r);
      }
      if (!ratings.length) continue;
      ratings.sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(a.user).localeCompare(String(b.user)));
      conferences[slug] = { ...logic.summarise(ratings), ratings };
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

if (!USER_NAME.test(user)) finish(false, 'The GitHub user name is not one this app accepts.');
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

// The six tap questions. Each one needs an answer from its fixed list.
// The site sends the answer words. The code ("must") works too.
const answers = {};
for (const key of FIELD_ORDER) {
  const field = FIELDS[key];
  const typed = f[field.label.toLowerCase()] ?? '';
  const code = logic.matchOption(key, typed);
  if (!code) {
    const allowed = field.options.map((o) => `"${o.label}"`).join(', ');
    // The typed value is left out of the reply on purpose. It is untrusted text.
    const problem = typed.trim() ? `The answer to "${field.label}" is not one this app accepts.` : `There is no answer to "${field.label}".`;
    finish(false, `${problem} Pick one of: ${allowed}.`);
  }
  answers[key] = code;
}
if (answers.best === answers.weakest) {
  finish(false, 'The best part and the weakest part must be different. Pick a different answer for one of them.');
}

const rating = {
  conference: slug,
  user,
  year,
  role: answers.role,
  plan: answers.plan,
  best: answers.best,
  weakest: answers.weakest,
  let_down: answers.let_down,
  venue: answers.venue,
  go_if: cleanLine(f[TEXT_FIELDS.go_if.label.toLowerCase()] ?? '', TEXT_FIELDS.go_if.lead, MAX_LINE),
  skip_if: cleanLine(f[TEXT_FIELDS.skip_if.label.toLowerCase()] ?? '', TEXT_FIELDS.skip_if.lead, MAX_LINE),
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
  // and it sits inside backticks, so it cannot add a link, a mention or an issue
  // reference to the robot's reply. The filter drops backticks from the name.
  `${replaced ? 'Updated' : 'Saved'} your rating for \`${conference.name.replace(/[^\p{L}\p{N} .,:&+'()-]/gu, ' ').trim()}\` (${year}). It shows on the site within a few minutes.`,
);
