#!/usr/bin/env node
// Tests the rating checks in ingest-rating.mjs. Runs in a throwaway copy, so it
// never touches the real data/ folder. Usage: node scripts/test-ingest.mjs

import { mkdtempSync, mkdirSync, cpSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const work = mkdtempSync(join(tmpdir(), 'uc-test-'));
mkdirSync(join(work, 'data'));
cpSync(join(root, 'scripts'), join(work, 'scripts'), { recursive: true });
cpSync(join(root, 'data', 'conferences.json'), join(work, 'data', 'conferences.json'));

const slug = JSON.parse(readFileSync(join(work, 'data', 'conferences.json'), 'utf8')).conferences[0].slug;

function body(fields) {
  const f = {
    Conference: slug,
    'Year you attended': '2025',
    'Your role': 'Speaker',
    'Overall rating': '4',
    'Content quality': '5',
    Networking: '_No response_',
    'Value for money': '3',
    'Who should attend': 'Data engineers',
    Review: 'Good talks.',
    ...fields,
  };
  return Object.entries(f).map(([k, v]) => `### ${k}\n\n${v}`).join('\n\n');
}

function run(fields, env = {}) {
  const res = spawnSync('node', [join(work, 'scripts', 'ingest-rating.mjs')], {
    env: { ...process.env, ISSUE_BODY: body(fields), ISSUE_USER: 'octo-cat', ISSUE_NUMBER: '7', ISSUE_CREATED: '2026-12-01T00:00:00Z', RESULT_FILE: '', ...env },
    encoding: 'utf8',
  });
  return { code: res.status, out: res.stdout.trim() };
}

const saved = () => JSON.parse(readFileSync(join(work, 'data', 'ratings', slug, 'octo-cat-2025.json'), 'utf8'));
const summary = () => JSON.parse(readFileSync(join(work, 'data', 'ratings.json'), 'utf8'));

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  ${detail}`}`);
  if (!ok) failed++;
}

let r = run({});
check('saves a good rating', r.code === 0 && saved().overall === 4 && saved().content === 5 && saved().networking === null && saved().role === 'Speaker', JSON.stringify(r));
check('summary has 1 rating', summary().total_ratings === 1 && summary().conferences[slug].overall === 4);

r = run({ 'Overall rating': '2 - Fair' }); // the older "number - word" form still works
check('same person and year replaces the rating', r.code === 0 && /^Updated/.test(r.out) && summary().total_ratings === 1 && summary().conferences[slug].overall === 2, JSON.stringify(r));

r = run({}, { ISSUE_USER: 'second-user' });
check('second person adds a rating and the mean is right', r.code === 0 && summary().conferences[slug].count === 2 && summary().conferences[slug].overall === 3, JSON.stringify(summary().conferences[slug]));

check('rejects an unknown conference', run({ Conference: 'not-a-real-conference' }).code === 2);
check('rejects a path in the conference field', run({ Conference: '../../etc' }).code === 2 && !existsSync(join(work, 'etc')));
check('rejects a rating of 6', run({ 'Overall rating': '6' }).code === 2);
check('rejects a rating of 0', run({ 'Overall rating': '0 - Bad' }).code === 2);
check('rejects a missing rating', run({ 'Overall rating': '_No response_' }).code === 2);
check('rejects a future year', run({ 'Year you attended': '2999' }).code === 2);
check('rejects a bad user name', run({}, { ISSUE_USER: '../evil' }).code === 2);

r = run({ Review: 'Nice.\n\n### Overall rating\n\n1 - Poor' });
check('review text cannot overwrite the rating', r.code === 0 && saved().overall === 4, JSON.stringify(saved()));

r = run({ Review: 'x'.repeat(5000), 'Your role': 'Hacker' });
check('caps a long review and defaults an unknown role', saved().review.length === 1000 && saved().role === 'Attendee');

const thisYear = new Date().getUTCFullYear();
// Use a conference with no event next year, so only the year check can reject this.
const quiet = JSON.parse(readFileSync(join(work, 'data', 'conferences.json'), 'utf8')).conferences.find((c) => !String(c.event_start).startsWith(String(thisYear + 1)));
check('rejects next year', run({ Conference: quiet.slug, 'Year you attended': String(thisYear + 1) }).code === 2);
check('accepts the current year', run({ Conference: quiet.slug, 'Year you attended': String(thisYear) }).code === 0);
check('accepts 2019', run({ Conference: quiet.slug, 'Year you attended': '2019' }).code === 0);
check('rejects a year before 2019', run({ 'Year you attended': '2018' }).code === 2);
check('rejects a year with extra text', run({ 'Year you attended': '2025abc' }).code === 2);

r = run({ 'Overall rating': '4', 'Content quality': '5', Review: '_No response_', 'Who should attend': 'a\u0007b' });
check('accepts a plain number, empties "_No response_", strips control characters', r.code === 0 && saved().overall === 4 && saved().review === '' && saved().best_for === 'ab', JSON.stringify(saved()));

const all = JSON.parse(readFileSync(join(work, 'data', 'conferences.json'), 'utf8')).conferences;
const odd = all.find((c) => /[!\[\]@<>/|#]/.test(c.name));
if (odd) {
  r = run({ Conference: odd.slug, 'Year you attended': String(thisYear - 1) });
  check(`the reply drops symbols from a conference name ("${odd.name}")`, r.code === 0 && !/[!\[\]@<>/|#]/.test(r.out.replace('/5 rating', '')), r.out);
} else console.log('- skipped: no conference name with symbols in the list');

const longest = all.reduce((a, c) => (c.slug.length > a.slug.length ? c : a));
r = run({ Conference: longest.slug, 'Year you attended': String(thisYear - 1) });
check(`accepts the longest slug in the list (${longest.slug.length} characters)`, r.code === 0, JSON.stringify(r));

rmSync(work, { recursive: true, force: true });
console.log(failed ? `\n${failed} test(s) failed` : '\nAll tests passed');
process.exit(failed ? 1 : 0);
