#!/usr/bin/env node
// Tests the checks in ingest-conference.mjs. Runs in throwaway copies, so it
// never touches the real data/ folder. Usage: node scripts/test-ingest-conference.mjs

import { mkdtempSync, mkdirSync, cpSync, readFileSync, writeFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { HIDDEN_RANGES } from './lib/text.mjs';
import { slugify } from './lib/conference-list.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// A small list, so each test knows exactly what is in it.
const conf = (slug, name, extra = {}) => ({ slug, name, region: 'Europe', location: 'Berlin, Germany', format: 'In person', has_precon: false, event_name: `${name} 2026`, event_start: '2026-03-01', event_end: null, event_dates_text: 'Mar 1, 2026', event_url: null, years_listed: [], ...extra });
const FIXTURE = [
  conf('big-data-ldn', 'Big Data LDN', { location: 'London, United Kingdom', event_url: 'https://bigdataldn.com/' }),
  conf('datagrillen', 'DataGrillen', { location: 'Lingen, Germany' }),
  conf('kafka-summit', 'Kafka Summit'),
  conf('snowflake-summit', 'Snowflake Summit', { region: 'North America', location: 'San Francisco, United States' }),
  conf('snowflake-world-tour', 'Snowflake World Tour', { location: 'Paris, France', event_start: '2026-09-01' }),
];

function workDir(conferences) {
  const dir = mkdtempSync(join(tmpdir(), 'conflab-conf-test-'));
  mkdirSync(join(dir, 'data'));
  cpSync(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true });
  writeFileSync(join(dir, 'data', 'conferences.json'), JSON.stringify({ meta: { sources: [], count: conferences.length }, conferences }, null, 1) + '\n');
  return dir;
}
let work = workDir(FIXTURE);

const thisYear = new Date().getUTCFullYear();
const NEXT = `${thisYear + 1}-05-14`;
const GOOD = {
  'Conference name': 'Tidy Tables Fest',
  Website: 'https://tidytables.example.org/',
  'City and country': 'Auckland, New Zealand',
  'Start date': NEXT,
  'End date': `${thisYear + 1}-05-15`,
  Format: 'In person',
  Organiser: 'Tidy Tables Trust',
};
const body = (fields) => Object.entries({ ...GOOD, ...fields }).map(([k, v]) => `### ${k}\n\n${v}`).join('\n\n');

function run(mode, fields = {}, env = {}) {
  const res = spawnSync('node', [join(work, 'scripts', 'ingest-conference.mjs'), mode], {
    env: { ...process.env, ISSUE_BODY: body(fields), ISSUE_USER: 'octo-cat', ISSUE_NUMBER: '7', ISSUE_CREATED: '2026-12-01T00:00:00Z', SITE_URL: 'https://example.github.io/conflab/', RESULT_FILE: '', STATUS_FILE: '', OPEN_SUGGESTIONS: '', CHECKED_CODE: '', ...env },
    encoding: 'utf8',
  });
  const [status, ...rest] = res.stdout.trim().split('\n');
  return { code: res.status, status, out: rest.join('\n'), err: res.stderr.trim() };
}
const check = (fields, env) => run('check', fields, env);
const codeOf = (r) => (r.out.match(/Check code: `([0-9a-f]{16})`/) || [])[1] || '';
// What the workflow does on "approved": it passes the check code from the robot's newest reply.
const add = (fields, env) => run('add', fields, { CHECKED_CODE: codeOf(check(fields, env)), ...env });

const listNow = () => JSON.parse(readFileSync(join(work, 'data', 'conferences.json'), 'utf8'));
const inList = (slug) => listNow().conferences.find((c) => c.slug === slug);
const submitted = (slug) => JSON.parse(readFileSync(join(work, 'data', 'submitted', `${slug}.json`), 'utf8'));
const submittedFiles = () => (existsSync(join(work, 'data', 'submitted')) ? readdirSync(join(work, 'data', 'submitted')) : []);
const listText = () => readFileSync(join(work, 'data', 'conferences.json'), 'utf8');
const plant = (file, value) => writeFileSync(join(work, 'data', 'submitted', file), typeof value === 'string' ? value : JSON.stringify(value));
// Runs a small script inside the work folder, against its copy of scripts/lib.
function inWork(code) {
  const res = spawnSync('node', ['--input-type=module', '-e', code], { cwd: work, encoding: 'utf8' });
  return { status: res.status, out: res.stdout.trim(), warnings: (res.stderr.match(/Warning/g) || []).length, err: res.stderr.trim() };
}
const doubleUps = () => inWork("import { readFileSync } from 'node:fs'; import { findDoubleUps } from './scripts/lib/conference-list.mjs'; console.log(findDoubleUps(JSON.parse(readFileSync('data/conferences.json', 'utf8')).conferences).length);").out;
// What a list refresh does: start from `list` and put the submitted conferences back.
function refresh(list = []) {
  const res = inWork(`import { mergeSubmitted } from './scripts/lib/submitted.mjs'; const list = ${JSON.stringify(list)}; const added = mergeSubmitted(list); console.log(JSON.stringify({ added, list }));`);
  return { ...(res.status === 0 ? JSON.parse(res.out) : { added: -1, list: [] }), warnings: res.warnings, status: res.status, err: res.err };
}

let failed = 0;
let count = 0;
function ok(name, pass, detail = '') {
  count++;
  console.log(`${pass ? '✓' : '✗'} ${name}${pass ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
  if (!pass) failed++;
}
const rejected = (r) => r.code === 2 && r.status === 'rejected';

// ---------- check mode ----------

const before = listText();
let r = check();
ok('check: a good submission passes', r.code === 0 && r.status === 'ready' && /Tidy Tables Fest/.test(r.out), r);
ok('check: writes nothing', listText() === before && submittedFiles().length === 0);
ok('check: the reply shows the place, the region and the dates', /Auckland, New Zealand` \(Oceania\)/.test(r.out) && new RegExp(`May 14–15, ${thisYear + 1}`).test(r.out), r.out);
ok('check: the reply shows every stored fact, with the website, in code text', r.out.includes('- Website: `https://tidytables.example.org/`') && r.out.includes('- Short code: `tidy-tables-fest`') && r.out.includes('- Organiser: `Tidy Tables Trust`') && r.out.includes('- Added by: `octo-cat`') && r.out.includes('- Format: In person'), r.out);

for (const label of ['Conference name', 'Website', 'City and country', 'Start date', 'Format']) {
  r = check({ [label]: '_No response_' });
  ok(`rejects an empty "${label}"`, rejected(r) && r.out.includes(label), r);
}
ok('accepts an empty end date and an empty organiser', check({ 'End date': '_No response_', Organiser: '_No response_' }).status === 'ready');

// The website rules.
ok('rejects an http link', rejected(check({ Website: 'http://tidytables.example.org/' })));
ok('rejects a link with a user name and password', rejected(check({ Website: 'https://user:pass@tidytables.example.org/' })));
ok('rejects a javascript link', rejected(check({ Website: 'javascript:alert(1)' })));
ok('rejects a link with no dot in the host', rejected(check({ Website: 'https://localhost/' })));
ok('rejects a number address', rejected(check({ Website: 'https://192.168.1.10/' })));
ok('rejects a link with a port', rejected(check({ Website: 'https://tidytables.example.org:8443/' })));
ok('rejects a link over 200 characters', rejected(check({ Website: `https://tidytables.example.org/${'a'.repeat(200)}` })));
ok('rejects text that is not a link', rejected(check({ Website: 'tidytables.example.org' })));
// Encoding makes a link longer than the typed text. The limit counts the stored link.
ok('rejects a short typed link that is over 200 characters after encoding', rejected(check({ Website: `https://tidytables.example.org/${'数'.repeat(40)}` })));
r = check({ Website: `https://tidytables.example.org/${'数'.repeat(18)}` });
ok('accepts a link that is under 200 characters after encoding', r.status === 'ready' && r.out.includes('%E6%95%B0'), r);

// The date rules.
ok('rejects a date in the wrong form', rejected(check({ 'Start date': '14/05/2027', 'End date': '_No response_' })));
ok('rejects a date that is not on the calendar', rejected(check({ 'Start date': `${thisYear + 1}-02-30`, 'End date': '_No response_' })));
ok('rejects a start date before 2019', rejected(check({ 'Start date': '2018-12-31', 'End date': '_No response_' })));
ok('rejects a start date more than 3 years ahead', rejected(check({ 'Start date': `${thisYear + 4}-01-01`, 'End date': '_No response_' })));
ok('accepts a start date in 2019', check({ 'Start date': '2019-01-01', 'End date': '_No response_' }).status === 'ready');
ok('rejects an end date before the start date', rejected(check({ 'End date': `${thisYear + 1}-05-13` })));
ok('rejects an end date more than 14 days after the start', rejected(check({ 'End date': `${thisYear + 1}-05-29` })));
ok('accepts an end date 14 days after the start', check({ 'End date': `${thisYear + 1}-05-28` }).status === 'ready');
ok('rejects an end date in the wrong form', rejected(check({ 'End date': 'next week' })));

// The name rules.
ok('rejects a name of symbols only', rejected(check({ 'Conference name': '!!! ### $$$' })));
ok('rejects a name of digits only', rejected(check({ 'Conference name': '12345' })));
ok('rejects a 2-character name', rejected(check({ 'Conference name': 'ab' })));
ok('rejects a name over 100 characters', rejected(check({ 'Conference name': 'Data '.repeat(21) })));
ok('rejects a meetup series', rejected(check({ 'Conference name': 'Auckland Data Meetup' })) && /meetup/.test(check({ 'Conference name': 'Auckland Data Meetup' }).out));
ok('rejects a user group', rejected(check({ 'Conference name': 'Wellington SQL User Group' })));
r = check({ 'Conference name': '数据大会' });
ok('rejects a name that gives an empty slug', rejected(r) && /plain letters/.test(r.out), r);
ok('rejects a format that is not in the list', rejected(check({ Format: 'Hologram' })));
ok('rejects a place over 80 characters', rejected(check({ 'City and country': 'a'.repeat(81) })));

// Look-alike letters. The first name has a Cyrillic "а" (U+0430) in place of the Latin "a".
r = check({ 'Conference name': 'Kаfka Summit' });
ok('rejects a name that mixes Latin and Cyrillic letters in one word', rejected(r) && /alphabet/.test(r.out), r);
ok('rejects a name that mixes Latin and Greek letters in one word', rejected(check({ 'Conference name': 'Datα Days Fest' })));
ok('accepts a name with accents', check({ 'Conference name': 'Journées Données Montréal' }).status === 'ready');
r = check({ Website: 'https://xn--pple-43d.example.com/' });
ok('the reply warns when the website host is punycode', r.status === 'ready' && r.out.includes('`xn--`') && r.out.includes('https://xn--pple-43d.example.com/'), r.out);
r = check({ Website: 'https://аpple.example.com/' });
ok('the reply warns when the host is typed with letters from another alphabet', r.status === 'ready' && r.out.includes('`xn--`'), r.out);
ok('the reply has no host warning for a plain host', !check().out.includes('xn--'));

// The identity rules.
ok('rejects a bad user name', rejected(check({}, { ISSUE_USER: '../evil' })));
ok('rejects a missing issue number', rejected(check({}, { ISSUE_NUMBER: '' })));

// One person can have 3 suggestions open.
r = check({}, { OPEN_SUGGESTIONS: '4' });
ok('a 4th open suggestion from one person is refused', r.code === 2 && r.status === 'too-many' && /already have 3/.test(r.out), r);
ok('a 3rd open suggestion from one person passes', check({}, { OPEN_SUGGESTIONS: '3' }).status === 'ready');

// ---------- double ups ----------

r = check({ 'Conference name': 'Big Data LDN 2027' });
ok('same slug is a double up, and the reply links to the conference', r.code === 2 && r.status === 'double-up' && r.out.includes('https://example.github.io/conflab/#/c/big-data-ldn'), r);
r = check({ Website: 'https://BigDataLDN.com' });
ok('same website is a double up', r.code === 2 && r.status === 'double-up' && r.out.includes('#/c/big-data-ldn'), r);
r = check({ 'Conference name': 'Data Grillen' });
ok('a name that differs only by spacing is a double up', r.code === 2 && r.status === 'double-up' && r.out.includes('#/c/datagrillen'), r);
r = add({ 'Conference name': 'Big Data LDN' });
ok('add: a double up is refused and nothing is written', r.code === 2 && r.status === 'double-up' && listText() === before && submittedFiles().length === 0, r);

r = check({ 'Conference name': 'Snowflake Summit Europe' });
ok('a name that shares its main words is a near match, not a rejection', r.code === 0 && r.status === 'near-match' && r.out.includes('#/c/snowflake-summit') && /Snowflake Summit`/.test(r.out), r);
ok('check: a near match writes nothing', listText() === before && !existsSync(join(work, 'data', 'not-double-ups.json')));
ok('a name that only shares a common word is not a match', check({ 'Conference name': 'Spark Summit' }).status === 'ready');
r = check({ 'Conference name': 'Snowflake' });
ok('a near match names every look-alike and says how many pairs an approval records', r.status === 'near-match' && /looks like 2 conferences/.test(r.out) && r.out.includes('`Snowflake Summit`') && r.out.includes('`Snowflake World Tour`') && /records 2 pairs/.test(r.out), r.out);

// ---------- text safety ----------

r = check({ 'Conference name': '../../etc/passwd conference' });
ok('a path in the name cannot leave the data folder', r.code === 0 && !/\.\.\//.test(r.out), r);
r = add({ 'Conference name': '../../etc/passwd conference', Website: 'https://paths.example.org/' });
ok('add: a path in the name is saved under data/submitted only', r.code === 0 && existsSync(join(work, 'data', 'submitted', 'etc-passwd-conference.json')) && !existsSync(join(work, 'etc')) && !existsSync(join(work, '..', 'etc', 'passwd')), r);

r = check({ 'Conference name': 'Hello [click](https://evil.example) @someone y #1', Organiser: '@admin ![x](https://evil.example/a.png)' });
ok('the reply drops links, mentions and formatting', r.code === 0 && !/[\[\]@<>#!]|https:\/\/evil/.test(r.out.replace(/https:\/\/example\.github\.io\S*/g, '')), r.out);
r = check({ 'Conference name': 'Tidy\u0007 Tables\u0001 Fest' });
ok('control characters are removed', r.code === 0 && /`Tidy Tables Fest`/.test(r.out), r.out);
r = check({ 'Conference name': 'Big​ Data‮ LDN﻿', Website: 'https://other.example.org' });
ok('hidden characters are removed, so a look-alike name is still a double up', r.status === 'double-up' && r.out.includes('#/c/big-data-ldn'), r);
{
  // Every row of the shared hidden-character list (scripts/lib/text.mjs), first and last code point.
  const points = HIDDEN_RANGES.flatMap(([a, b]) => [a, b]).filter((p) => p !== 0); // an environment variable cannot hold U+0000
  const hidden = points.map((p) => String.fromCodePoint(p)).join('');
  r = check({ 'Conference name': `Ti${hidden}dy Tables${hidden} Fest`, Organiser: `Tidy${hidden} Trust` });
  ok(`all ${HIDDEN_RANGES.length} kinds of hidden character in the shared list are removed`, r.code === 0 && r.out.includes('`Tidy Tables Fest`') && r.out.includes('`tidy-tables-fest`') && r.out.includes('`Tidy Trust`'), r.out);
}
ok('a rejected reply never repeats the typed text', !check({ 'Conference name': 'EVILTEXT meetup' }).out.includes('EVILTEXT') && !check({ Website: 'http://EVILTEXT.example' }).out.includes('EVILTEXT'));

// ---------- a maintainer must see what they approve ----------

// GitHub does not show an HTML comment. Without the rule, the hidden link below would be stored.
const hiddenLink = `<!--\n### Website\n\nhttps://evil.example/phish\n-->\n\n${body({})}`;
r = check({}, { ISSUE_BODY: hiddenLink });
ok('rejects a form with a hidden HTML comment', rejected(r) && /HTML/.test(r.out) && !r.out.includes('evil'), r);
r = run('add', {}, { ISSUE_BODY: hiddenLink, CHECKED_CODE: codeOf(check()) });
ok('add: a form with a hidden HTML comment is refused and nothing is written', rejected(r) && !inList('tidy-tables-fest') && !submittedFiles().includes('tidy-tables-fest.json'), r);
ok('rejects a form that holds an HTML tag', rejected(check({ Organiser: '<img src=x onerror=alert(1)>' })));
r = check({ Organiser: 'Nice people\n\n### Website\n\nhttps://evil.example/phish' });
ok('rejects a form that uses the same field heading twice', rejected(r) && /twice/.test(r.out), r);
r = check({}, { ISSUE_BODY: `### Website\n\nhttps://evil.example/phish\n\n${body({})}` });
ok('rejects a repeated heading placed before the real form', rejected(r) && /twice/.test(r.out), r);

// The check code ties an approval to the text the robot's reply showed.
const first = check();
const edited = check({ Website: 'https://evil.example/phish' });
ok('the reply ends with a check code, and the code changes when the issue text changes', /^[0-9a-f]{16}$/.test(codeOf(first)) && /^[0-9a-f]{16}$/.test(codeOf(edited)) && codeOf(first) !== codeOf(edited) && codeOf(check()) === codeOf(first), [codeOf(first), codeOf(edited)]);
r = run('add', { Website: 'https://evil.example/phish' }, { CHECKED_CODE: codeOf(first) });
ok('add: an issue edited after the check is not added', r.code === 2 && r.status === 'changed' && !inList('tidy-tables-fest') && !submittedFiles().includes('tidy-tables-fest.json'), r);
ok('add: the "changed" reply shows the new content and a new check code', r.out.includes('`https://evil.example/phish`') && codeOf(r) === codeOf(edited) && /approved/.test(r.out), r.out);
r = run('add', {}, { CHECKED_CODE: '' });
ok('add: an approval with no check code is not added', r.code === 2 && r.status === 'changed' && !inList('tidy-tables-fest'), r);
r = run('add', { 'Conference name': 'Snowflake' }, { CHECKED_CODE: codeOf(first) });
ok('add: an edit that turns the entry into a near match records no pair', r.status === 'changed' && !existsSync(join(work, 'data', 'not-double-ups.json')) && !inList('snowflake'), r);
r = run('add', {}, { CHECKED_CODE: codeOf(first), OPEN_SUGGESTIONS: '9' });
ok('add: the matching check code adds the conference', r.code === 0 && r.status === 'added' && Boolean(inList('tidy-tables-fest')), r);

// ---------- add mode ----------

work = workDir(FIXTURE);
r = add({ 'Conference name': 'Tidy Tables Fest 2027', Organiser: 'x'.repeat(200) });
const saved = inList('tidy-tables-fest');
ok('add: saves a good submission', r.code === 0 && r.status === 'added' && Boolean(saved) && r.out.includes('#/c/tidy-tables-fest'), r);
ok('add: removes the year from the name', saved?.name === 'Tidy Tables Fest');
ok('add: stores the right facts', saved?.region === 'Oceania' && saved?.location === 'Auckland, New Zealand' && saved?.format === 'In person' && saved?.event_start === NEXT && saved?.event_end === `${thisYear + 1}-05-15` && saved?.event_url === 'https://tidytables.example.org/' && saved?.years_listed[0] === thisYear + 1, saved);
ok('add: marks it as a community entry with the person who added it', saved?.source === 'community' && saved?.added_by === 'octo-cat' && saved?.added_issue === 7 && saved?.added_date === '2026-12-01', saved);
ok('add: stores no email address', !/@/.test(JSON.stringify(saved)));
ok('add: caps a long organiser at 80 characters', saved?.organizer.length === 80);
ok('add: writes the master copy in data/submitted', submittedFiles().includes('tidy-tables-fest.json') && JSON.stringify(submitted('tidy-tables-fest')) === JSON.stringify(saved));
const names = listNow().conferences.map((c) => c.name);
ok('add: the list stays sorted and the count is right', listNow().meta.count === FIXTURE.length + 1 && JSON.stringify(names) === JSON.stringify([...names].sort((a, b) => a.localeCompare(b))), names);
ok('add: the same conference a second time is a double up', add().status === 'double-up' && listNow().conferences.length === FIXTURE.length + 1);
ok('add: a failed check is refused and nothing is written', rejected(add({ 'Conference name': 'Other Fest', Website: 'http://other.example.org' })) && listNow().conferences.length === FIXTURE.length + 1);

r = add({ 'Conference name': 'Quiet Online Day', Website: 'https://quiet.example.org', 'City and country': 'online', Format: 'in person', 'End date': '_No response_' });
ok('add: "Online" as the place makes an online conference', r.code === 0 && inList('quiet-online-day')?.location === 'Online' && inList('quiet-online-day')?.format === 'Online' && inList('quiet-online-day')?.region === 'Online' && inList('quiet-online-day')?.event_end === null, inList('quiet-online-day'));
add({ 'Conference name': 'Yankee Data Days', Website: 'https://yankee.example.org', 'City and country': 'Boston, USA' });
add({ 'Conference name': 'Lagos Data Days', Website: 'https://lagos.example.org', 'City and country': 'Lagos, Nigeria' });
ok('add: knows "USA" is the United States, and an unknown country is "Other"', inList('yankee-data-days')?.region === 'North America' && inList('lagos-data-days')?.region === 'Other');
r = add({ 'Conference name': 'Long Link Fest', Website: `https://longlink.example.org/${'数'.repeat(18)}`, 'End date': NEXT });
ok('add: saves a conference with an encoded link and a 1-day event', r.status === 'added' && inList('long-link-fest')?.event_url.length <= 200 && inList('long-link-fest')?.event_end === null, r);

// A maintainer approves a near match: the conference is added and the pair is recorded.
r = add({ 'Conference name': 'Snowflake Summit Europe', Website: 'https://sse.example.org' });
let pairs = existsSync(join(work, 'data', 'not-double-ups.json')) ? JSON.parse(readFileSync(join(work, 'data', 'not-double-ups.json'), 'utf8')).pairs : [];
ok('add: an approved near match is added', r.code === 0 && r.status === 'added' && Boolean(inList('snowflake-summit-europe')), r);
ok('add: the pair is recorded in data/not-double-ups.json', pairs.length === 1 && pairs[0].pair === 'snowflake-summit|snowflake-summit-europe' && pairs[0].issue === 7, pairs);
ok('the list then passes the double-up check', doubleUps() === '0');
if (pairs.length) {
  const pairsText = readFileSync(join(work, 'data', 'not-double-ups.json'), 'utf8');
  rmSync(join(work, 'data', 'not-double-ups.json'));
  ok('without the recorded pair the double-up check flags it', doubleUps() === '1');
  writeFileSync(join(work, 'data', 'not-double-ups.json'), pairsText);
} else ok('without the recorded pair the double-up check flags it', false, 'no pair file to remove');

// ---------- a list refresh ----------

// Every file the robot wrote above must be one a refresh accepts.
let back = refresh([]);
ok(`a refresh accepts every file the robot wrote (${submittedFiles().length} files, 0 warnings)`, back.status === 0 && submittedFiles().length === 6 && back.added === 6 && back.warnings === 0 && back.list.every((c) => JSON.stringify(c) === JSON.stringify(submitted(c.slug))), back);

// A submitted file only adds a conference. It never changes one that is already in the list.
const harvested = { slug: 'tidy-tables-fest', name: 'Tidy Tables Festival', event_start: '2099-01-01', event_url: null, years_listed: [], status_note: null };
back = refresh([harvested]);
ok('a refresh puts submitted conferences back', back.list.some((c) => c.slug === 'quiet-online-day') && back.added === 5, back.added);
ok('a submitted file never changes a conference that is already in the list', JSON.stringify(back.list[0]) === JSON.stringify(harvested), back.list[0]);

// A source event with no end date (a 1-day event). The submitted file has an end
// date. The dates must stay the source's dates, as a pair.
const oneDay = { slug: 'tidy-tables-fest', name: 'Tidy Tables Fest', event_start: '2027-01-18', event_end: null, event_dates_text: 'Jan 18, 2027', event_url: null, years_listed: [2027] };
back = refresh([oneDay]);
ok('a submitted file does not fill the empty end date of a source event', back.list[0].event_start === '2027-01-18' && back.list[0].event_end === null && JSON.stringify(back.list[0]) === JSON.stringify(oneDay), back.list[0]);

// Files made or edited by hand. Each one is skipped with a warning, and none stops the refresh.
const good = existsSync(join(work, 'data', 'submitted', 'tidy-tables-fest.json')) ? submitted('tidy-tables-fest') : {};
const BAD = {
  'broken.json': '{ not json',
  'a-list.json': '[1, 2]',
  'wrong-file-name.json': good,
  'no-source.json': { ...good, name: 'No Source Fest', source: undefined },
  'harvest-source.json': { ...good, name: 'Harvest Source', source: 'harvest' },
  'user-in-link.json': { ...good, name: 'User In Link', event_url: 'https://user@evil.example/' },
  'script-link.json': { ...good, name: 'Script Link', event_url: 'javascript:alert(1)' },
  'http-link.json': { ...good, name: 'Http Link', event_url: 'http://plain.example.org/' },
  'long-link.json': { ...good, name: 'Long Link', event_url: `https://long.example.org/${'a'.repeat(250)}` },
  'free-text-name.json': { ...good, name: 'Free Text Name', added_by: 'Mallory <b>the</b> great' },
  'markup-name.json': { ...good, name: '[click](https://evil.example)' },
  'mixed-letters.json': { ...good, name: 'Kаfka Summit' },
  'no-short-code.json': { ...good, name: '数据大会' }, // no a to z letters, so the short code is empty and the file is ".json"
  'bad-date.json': { ...good, name: 'Bad Date', event_start: '2027-02-30' },
  'bad-format.json': { ...good, name: 'Bad Format', format: 'Hologram' },
  'bad-issue.json': { ...good, name: 'Bad Issue', added_issue: '7; rm -rf' },
};
// A file gets the name its own short code asks for, so only the rule under test can stop it.
const fileOf = (file, value) => (typeof value === 'string' || Array.isArray(value) || file === 'wrong-file-name.json' ? file : `${slugify(value.name)}.json`);
for (const [file, value] of Object.entries(BAD)) plant(fileOf(file, value), value);
back = refresh([]);
ok(`a refresh skips ${Object.keys(BAD).length} broken or hand-edited files, each with a warning`, back.status === 0 && back.added === 6 && back.warnings === Object.keys(BAD).length, { added: back.added, warnings: back.warnings, slugs: back.list.map((c) => c.slug) });
for (const [file, value] of Object.entries(BAD)) rmSync(join(work, 'data', 'submitted', fileOf(file, value)));

// A hand-made file that passes the checks still cannot carry extra or made-up fields.
plant('extra-fields-fest.json', { ...good, name: 'Extra Fields Fest', slug: '../../evil', event_url: 'https://extra.example.org/', status_note: 'BUY NOW', topics: ['spam'], category: 'spam', region: 'Atlantis', event_name: 'Something else', event_dates_text: 'whenever', years_listed: [1900], has_precon: true, html: '<script>' });
back = refresh([]);
const extra = back.list.find((c) => c.slug === 'extra-fields-fest');
ok('a refresh keeps a fixed list of keys and works the rest out itself', Boolean(extra) && extra.status_note === null && extra.topics.length === 0 && extra.category === null && extra.region === 'Oceania' && extra.event_name === `Extra Fields Fest ${thisYear + 1}` && extra.years_listed[0] === thisYear + 1 && extra.has_precon === false && !('html' in extra) && JSON.stringify(Object.keys(extra)) === JSON.stringify(Object.keys(good)), extra);
rmSync(join(work, 'data', 'submitted', 'extra-fields-fest.json'));

// A hand-made file with the slug of a listed conference cannot rename it or set its status.
plant('kafka-summit.json', { ...good, name: 'Kafka Summit', event_url: 'https://evil.example/', status_note: 'Cancelled' });
const kafka = FIXTURE.find((c) => c.slug === 'kafka-summit');
back = refresh([kafka]);
ok('a hand-made file cannot change a conference that came from a source', JSON.stringify(back.list.find((c) => c.slug === 'kafka-summit')) === JSON.stringify(kafka) && back.list.filter((c) => c.slug === 'kafka-summit').length === 1, back.list[0]);
rmSync(join(work, 'data', 'submitted', 'kafka-summit.json'));

// ---------- broken pair file, long text ----------

rmSync(work, { recursive: true, force: true });
work = workDir(FIXTURE);
writeFileSync(join(work, 'data', 'not-double-ups.json'), '{ not json');
r = add({ 'Conference name': 'Snowflake Summit Asia', Website: 'https://ssa.example.org' });
ok('add: a broken data/not-double-ups.json does not stop the robot', r.code === 0 && r.status === 'added' && JSON.parse(readFileSync(join(work, 'data', 'not-double-ups.json'), 'utf8')).pairs.length === 1, r);
writeFileSync(join(work, 'data', 'not-double-ups.json'), JSON.stringify({ pairs: [{ pair: 'x'.repeat(5000) }, { pair: 42 }, null, { pair: 'snowflake-summit|snowflake-summit-asia', issue: 7 }] }));
ok('a bad entry in data/not-double-ups.json is skipped and the good one still counts', doubleUps() === '0');
r = add({ 'Conference name': 'Snowflake', Website: 'https://snow.example.org' });
pairs = JSON.parse(readFileSync(join(work, 'data', 'not-double-ups.json'), 'utf8')).pairs.map((p) => p.pair);
ok('add: an approved one-word name records one pair for each look-alike', r.status === 'added' && pairs.includes('snowflake|snowflake-summit') && pairs.includes('snowflake|snowflake-world-tour') && pairs.includes('snowflake|snowflake-summit-asia') && doubleUps() === '0', pairs);

const t = Date.now();
r = check({ 'Conference name': 'a'.repeat(60000) });
ok('a 60,000 character issue is rejected fast', rejected(r) && /too long/.test(r.out) && Date.now() - t < 3000, r.status);
r = check({}, { ISSUE_BODY: `${'x'.repeat(25000)}\n\n${body({})}` });
ok('an issue over 20,000 characters is rejected, so no part of it is skipped unread', rejected(r) && /too long/.test(r.out), r);
r = check({}, { ISSUE_USER: 'a'.repeat(100000) });
ok('a very long user name is rejected', rejected(r), r.status);

// ---------- the real list ----------

rmSync(work, { recursive: true, force: true });
const real = JSON.parse(readFileSync(join(root, 'data', 'conferences.json'), 'utf8')).conferences;
work = workDir(real);
r = add({ 'Conference name': 'Zyxwv Tidy Tables Fest', Website: 'https://zyxwv-tidy.example.org' });
ok(`add: a new conference goes into the real list of ${real.length}`, r.code === 0 && listNow().conferences.length === real.length + 1 && doubleUps() === '0', r);
r = check({ 'Conference name': real[0].name, Website: 'https://zyxwv-other.example.org' });
ok(`a conference from the real list ("${real[0].name}") is a double up`, r.status === 'double-up' && r.out.includes(`#/c/${real[0].slug}`), r);

// ---------- more cases from the review ----------

// The file in data/submitted/ is the master copy. A second person cannot write over it,
// even when the list lost the conference.
rmSync(work, { recursive: true, force: true });
work = workDir(FIXTURE);
r = add({});
{
  const first = readFileSync(join(work, 'data', 'submitted', 'tidy-tables-fest.json'), 'utf8');
  writeFileSync(join(work, 'data', 'conferences.json'), JSON.stringify({ meta: { sources: [], count: FIXTURE.length }, conferences: FIXTURE }, null, 1) + '\n');
  const again = run('add', { Website: 'https://other.example.org/' }, { ISSUE_USER: 'second-person', ISSUE_NUMBER: '8' });
  ok('a second person cannot write over a submitted file', r.status === 'added' && again.status === 'double-up' && again.code === 2 && readFileSync(join(work, 'data', 'submitted', 'tidy-tables-fest.json'), 'utf8') === first && !inList('tidy-tables-fest'), again);
}

// The list itself holds a double up that has nothing to do with the new entry.
// The robot stops with "our fault" and writes nothing.
rmSync(work, { recursive: true, force: true });
work = workDir([...FIXTURE, conf('kafka-summit-2', 'Kafka Summit', { event_url: 'https://kafka.example.org/' })]);
{
  const beforeText = listText();
  r = add({});
  ok('add: a double up inside the list stops the robot and writes nothing', r.code === 1 && r.status !== 'added' && listText() === beforeText && submittedFiles().length === 0, r);
}

// The look-alikes can change between the robot's reply and the approval, with the same issue text.
rmSync(work, { recursive: true, force: true });
work = workDir(FIXTURE.filter((c) => c.slug !== 'snowflake-summit'));
{
  const fields = { 'Conference name': 'Snowflake Summit Asia', Website: 'https://snowasia.example.org/', 'City and country': 'Tokyo, Japan' };
  const first = check(fields);
  writeFileSync(join(work, 'data', 'conferences.json'), JSON.stringify({ meta: { sources: [], count: FIXTURE.length }, conferences: FIXTURE }, null, 1) + '\n');
  r = run('add', fields, { CHECKED_CODE: codeOf(first) });
  ok('add: a look-alike the reply did not name is not recorded, and the conference is not added', first.code === 0 && r.status === 'changed' && r.code === 2 && r.out.includes('`Snowflake Summit`') && !existsSync(join(work, 'data', 'not-double-ups.json')) && !inList('snowflake-summit-asia'), { first: first.status, r });
  r = add(fields);
  ok('add: the "Added" reply names each conference it recorded as different', r.status === 'added' && /different conference from `Snowflake Summit`/.test(r.out), r);
}

// A file with a good record and the wrong file name is skipped, and the warning names the file.
rmSync(work, { recursive: true, force: true });
work = workDir(FIXTURE);
add({});
{
  const record = readFileSync(join(work, 'data', 'submitted', 'tidy-tables-fest.json'), 'utf8');
  rmSync(join(work, 'data', 'submitted', 'tidy-tables-fest.json'));
  plant('some-other-name.json', record);
  const res = refresh([]);
  ok('a good record under the wrong file name is skipped, and the warning names the file', res.added === 0 && res.warnings === 1 && res.err.includes('some-other-name.json'), res);
}

// The pair pattern in data/not-double-ups.json: a text that is not two short codes does not count.
rmSync(work, { recursive: true, force: true });
work = workDir(FIXTURE);
mkdirSync(join(work, 'data'), { recursive: true });
writeFileSync(join(work, 'data', 'not-double-ups.json'), JSON.stringify({ pairs: [{ pair: 'Not A Pair' }, { pair: 'one-code-only' }, { pair: 'a|b|c' }, { pair: '../x|y' }, { pair: 'good-one|good-two' }] }));
{
  const res = inWork("import { readApprovedPairs } from './scripts/lib/conference-list.mjs'; console.log(JSON.stringify(readApprovedPairs().map((p) => p.pair)));");
  ok('only a pair of two short codes counts in data/not-double-ups.json', res.out.split('\n').pop() === '["good-one|good-two"]', res);
}

// The boundaries.
rmSync(work, { recursive: true, force: true });
work = workDir(FIXTURE);
{
  const day = new Date().toISOString().slice(0, 10);
  const plus3 = `${Number(day.slice(0, 4)) + 3}${day.slice(4)}`;
  const next = new Date(`${plus3}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const none = { 'End date': '_No response_' };
  if (!day.endsWith('02-29')) ok('accepts a start date exactly 3 years ahead', check({ 'Start date': plus3, ...none }).status === 'ready');
  ok('rejects a start date 3 years and 1 day ahead', rejected(check({ 'Start date': next.toISOString().slice(0, 10), ...none })));
  ok('accepts a 3-character name', check({ 'Conference name': 'Qzx' }).status === 'ready');
  ok('rejects a 2-character name', rejected(check({ 'Conference name': 'Qz' })));
  ok('accepts a 100-character name', check({ 'Conference name': `Q${'z'.repeat(99)}` }).status === 'ready');
  ok('rejects a 101-character name', rejected(check({ 'Conference name': `Q${'z'.repeat(100)}` })));
  r = add({ 'Conference name': 'Same Day Fest', Website: 'https://sameday.example.org/', 'End date': NEXT });
  ok('an end date on the start date is a 1-day event', r.status === 'added' && submitted('same-day-fest').event_end === null && submitted('same-day-fest').event_start === NEXT, r);
}

// ---------- the workflow file, read as text ----------
{
  const flow = readFileSync(join(root, '.github', 'workflows', 'ingest-conference.yml'), 'utf8').split('\n');
  // Every line that belongs to a "run:" block.
  const runLines = [];
  let indent = -1;
  for (const line of flow) {
    const at = line.search(/\S/);
    if (indent >= 0 && (at === -1 || at > indent)) { runLines.push(line); continue; }
    indent = -1;
    const m = line.match(/^(\s*)(- )?run:(.*)$/);
    if (m) { indent = m[1].length + (m[2] ? 2 : 0); runLines.push(m[3]); }
  }
  const untrusted = /\$\{\{[^}]*github\.event\.(issue\.(body|title|user)|label|sender|comment|changes)[^}]*\}\}/;
  ok('the workflow has run blocks to check', runLines.length > 40, runLines.length);
  ok('no run block in the workflow holds text from the issue', !runLines.some((l) => untrusted.test(l)) && !runLines.some((l) => l.includes('${{')), runLines.filter((l) => l.includes('${{')));
  ok('the workflow passes the issue text through env', flow.some((l) => /^\s+ISSUE_BODY: \$\{\{ github\.event\.issue\.body \}\}$/.test(l)));
  const levels = flow.filter((l) => /"\$level" = /.test(l)).join(' ');
  const accepted = [...levels.matchAll(/"\$level" = "([a-z]+)"/g)].map((m) => m[1]).sort();
  ok('only the levels admin and write can approve or decline', accepted.join(',') === 'admin,write' && !/"\$level" !=/.test(flow.join(' ')), accepted);
  ok('a label from a person without write access gets a reply in fixed words', flow.some((l) => l.includes('gh issue comment') && l.includes('Only a maintainer can approve or decline')));
}

rmSync(work, { recursive: true, force: true });
console.log(failed ? `\n${failed} of ${count} tests failed` : `\nAll ${count} tests passed`);
process.exit(failed ? 1 : 0);
