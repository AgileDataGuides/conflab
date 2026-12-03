#!/usr/bin/env node
// Tests the checks in ingest-conference.mjs. Runs in throwaway copies, so it
// never touches the real data/ folder. Usage: node scripts/test-ingest-conference.mjs

import { mkdtempSync, mkdirSync, cpSync, readFileSync, writeFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// A small list, so each test knows exactly what is in it.
const conf = (slug, name, extra = {}) => ({ slug, name, region: 'Europe', location: 'Berlin, Germany', format: 'In person', has_precon: false, event_name: `${name} 2026`, event_start: '2026-03-01', event_end: null, event_dates_text: 'Mar 1, 2026', event_url: null, years_listed: [], ...extra });
const FIXTURE = [
  conf('big-data-ldn', 'Big Data LDN', { location: 'London, United Kingdom', event_url: 'https://bigdataldn.com/' }),
  conf('datagrillen', 'DataGrillen', { location: 'Lingen, Germany' }),
  conf('kafka-summit', 'Kafka Summit'),
  conf('snowflake-summit', 'Snowflake Summit', { region: 'North America', location: 'San Francisco, United States' }),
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
    env: { ...process.env, ISSUE_BODY: body(fields), ISSUE_USER: 'octo-cat', ISSUE_NUMBER: '7', ISSUE_CREATED: '2026-12-01T00:00:00Z', SITE_URL: 'https://example.github.io/conflab/', RESULT_FILE: '', STATUS_FILE: '', ...env },
    encoding: 'utf8',
  });
  const [status, ...rest] = res.stdout.trim().split('\n');
  return { code: res.status, status, out: rest.join('\n'), err: res.stderr.trim() };
}
const check = (fields, env) => run('check', fields, env);
const add = (fields, env) => run('add', fields, env);

const listNow = () => JSON.parse(readFileSync(join(work, 'data', 'conferences.json'), 'utf8'));
const inList = (slug) => listNow().conferences.find((c) => c.slug === slug);
const submitted = (slug) => JSON.parse(readFileSync(join(work, 'data', 'submitted', `${slug}.json`), 'utf8'));
const submittedFiles = () => (existsSync(join(work, 'data', 'submitted')) ? readdirSync(join(work, 'data', 'submitted')) : []);
const listText = () => readFileSync(join(work, 'data', 'conferences.json'), 'utf8');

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

// The identity rules.
ok('rejects a bad user name', rejected(check({}, { ISSUE_USER: '../evil' })));
ok('rejects a missing issue number', rejected(check({}, { ISSUE_NUMBER: '' })));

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

// ---------- text safety ----------

r = check({ 'Conference name': '../../etc/passwd conference' });
ok('a path in the name cannot leave the data folder', r.code === 0 && !/\.\.\//.test(r.out), r);
r = add({ 'Conference name': '../../etc/passwd conference', Website: 'https://paths.example.org/' });
ok('add: a path in the name is saved under data/submitted only', r.code === 0 && existsSync(join(work, 'data', 'submitted', 'etc-passwd-conference.json')) && !existsSync(join(work, 'etc')) && !existsSync(join(work, '..', 'etc', 'passwd')), r);

r = check({ 'Conference name': 'Hello [click](https://evil.example) @someone <b>x</b> `y` #1', Organiser: '@admin ![x](https://evil.example/a.png)' });
ok('the reply drops links, mentions and formatting', r.code === 0 && !/[\[\]@<>#!]|https:\/\/evil/.test(r.out.replace(/https:\/\/example\.github\.io\S*/g, '')), r.out);
r = check({ Organiser: 'Nice people\n\n### Website\n\nhttp://evil.example\n\n### Conference name\n\nBig Data LDN' });
ok('text in a later field cannot overwrite an earlier field', r.code === 0 && r.status === 'ready' && /Tidy Tables Fest/.test(r.out), r);
r = check({ Website: 'http://evil.example\n\n### Website\n\nhttps://good.example.org' });
ok('only the first use of a field counts', rejected(r), r);
r = check({ 'Conference name': 'Tidy\u0007 Tables\u0001 Fest' });
ok('control characters are removed', r.code === 0 && /`Tidy Tables Fest`/.test(r.out), r.out);
r = check({ 'Conference name': 'Big\u200B Data\u202E LDN\uFEFF', Website: 'https://other.example.org' });
ok('hidden characters are removed, so a look-alike name is still a double up', r.status === 'double-up' && r.out.includes('#/c/big-data-ldn'), r);
r = check({ 'Conference name': 'Ti\u200Bdy\u2066 Tables\u202E Fest', Organiser: 'Tidy\u200F Trust' });
ok('hidden characters are removed from the name and the organiser', r.code === 0 && /`Tidy Tables Fest`/.test(r.out) && /`Tidy Trust`/.test(r.out), r.out);
ok('a rejected reply never repeats the typed text', !check({ 'Conference name': 'EVILTEXT meetup' }).out.includes('EVILTEXT') && !check({ Website: 'http://EVILTEXT.example' }).out.includes('EVILTEXT'));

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
ok('add: writes the master copy in data/submitted', JSON.stringify(submitted('tidy-tables-fest')) === JSON.stringify(saved));
const names = listNow().conferences.map((c) => c.name);
ok('add: the list stays sorted and the count is right', listNow().meta.count === FIXTURE.length + 1 && JSON.stringify(names) === JSON.stringify([...names].sort((a, b) => a.localeCompare(b))), names);
ok('add: the same conference a second time is a double up', add().status === 'double-up' && listNow().conferences.length === FIXTURE.length + 1);
ok('add: a failed check is refused and nothing is written', rejected(add({ 'Conference name': 'Other Fest', Website: 'http://other.example.org' })) && listNow().conferences.length === FIXTURE.length + 1);

r = add({ 'Conference name': 'Quiet Online Day', Website: 'https://quiet.example.org', 'City and country': 'online', Format: 'in person', 'End date': '_No response_' });
ok('add: "Online" as the place makes an online conference', r.code === 0 && inList('quiet-online-day')?.location === 'Online' && inList('quiet-online-day')?.format === 'Online' && inList('quiet-online-day')?.region === 'Online' && inList('quiet-online-day')?.event_end === null, inList('quiet-online-day'));
r = add({ 'Conference name': 'Yankee Data Days', Website: 'https://yankee.example.org', 'City and country': 'Boston, USA' });
ok('add: knows "USA" is the United States, and an unknown country is "Other"', inList('yankee-data-days')?.region === 'North America' && regionOf('Lagos, Nigeria') === 'Other');
function regionOf(place) {
  const slug = `place-test-${place.length}`;
  add({ 'Conference name': `Place Test ${'x'.repeat(place.length)}`, Website: `https://${slug}.example.org`, 'City and country': place });
  return listNow().conferences.find((c) => c.location === place)?.region;
}

// A maintainer approves a near match: the conference is added and the pair is recorded.
const inWork = (code) => spawnSync('node', ['--input-type=module', '-e', code], { cwd: work, encoding: 'utf8' }).stdout.trim();
const doubleUps = () => inWork("import { readFileSync } from 'node:fs'; import { findDoubleUps } from './scripts/lib/conference-list.mjs'; console.log(findDoubleUps(JSON.parse(readFileSync('data/conferences.json', 'utf8')).conferences).length);");
r = add({ 'Conference name': 'Snowflake Summit Europe', Website: 'https://sse.example.org' });
const pairs = existsSync(join(work, 'data', 'not-double-ups.json')) ? JSON.parse(readFileSync(join(work, 'data', 'not-double-ups.json'), 'utf8')).pairs : [];
ok('add: an approved near match is added', r.code === 0 && r.status === 'added' && Boolean(inList('snowflake-summit-europe')), r);
ok('add: the pair is recorded in data/not-double-ups.json', pairs.length === 1 && pairs[0].pair === 'snowflake-summit|snowflake-summit-europe' && pairs[0].issue === 7, pairs);
ok('the list then passes the double-up check', doubleUps() === '0');
rmSync(join(work, 'data', 'not-double-ups.json'));
ok('without the recorded pair the double-up check flags it', doubleUps() === '1');

// A list rebuild puts a submitted conference back.
const merged = inWork("import { mergeSubmitted } from './scripts/lib/conference-list.mjs'; const list = [{ slug: 'tidy-tables-fest', name: 'Tidy Tables Festival', event_start: '2099-01-01', event_url: null, years_listed: [] }]; const n = mergeSubmitted(list); const t = list.find((c) => c.slug === 'tidy-tables-fest'); console.log(JSON.stringify({ n, total: list.length, name: t.name, start: t.event_start, url: t.event_url, by: t.added_by, back: list.some((c) => c.slug === 'quiet-online-day') }));");
const m = merged ? JSON.parse(merged) : {};
ok('a rebuild puts submitted conferences back', m.back === true && m.total === submittedFiles().length, m);
ok('when a source lists the same slug, its dates win and the submitted facts fill the gaps', m.start === '2099-01-01' && m.name === 'Tidy Tables Fest' && m.url === 'https://tidytables.example.org/' && m.by === 'octo-cat', m);

// A broken or hand-edited file never stops a rebuild. It is skipped with a warning.
writeFileSync(join(work, 'data', 'submitted', 'broken.json'), '{ not json');
writeFileSync(join(work, 'data', 'submitted', 'wrong-name.json'), JSON.stringify({ ...submitted('tidy-tables-fest'), slug: '../../evil' }));
writeFileSync(join(work, 'data', 'submitted', 'no-https.json'), JSON.stringify({ ...submitted('tidy-tables-fest'), slug: 'no-https', event_url: 'javascript:alert(1)' }));
writeFileSync(join(work, 'data', 'submitted', 'a-list.json'), '[1, 2]');
const rebuild = spawnSync('node', ['--input-type=module', '-e', "import { mergeSubmitted } from './scripts/lib/conference-list.mjs'; const list = []; mergeSubmitted(list); console.log(JSON.stringify(list.map((c) => c.slug)));"], { cwd: work, encoding: 'utf8' });
const back = rebuild.status === 0 ? JSON.parse(rebuild.stdout.trim()) : null;
ok('a rebuild skips broken and hand-edited files in data/submitted, with a warning', rebuild.status === 0 && back.includes('tidy-tables-fest') && back.length === submittedFiles().length - 4 && (rebuild.stderr.match(/Warning/g) || []).length === 4, { status: rebuild.status, back, err: rebuild.stderr });
for (const f of ['broken.json', 'wrong-name.json', 'no-https.json', 'a-list.json']) rmSync(join(work, 'data', 'submitted', f));

rmSync(work, { recursive: true, force: true });
work = workDir(FIXTURE);
writeFileSync(join(work, 'data', 'not-double-ups.json'), '{ not json');
r = add({ 'Conference name': 'Snowflake Summit Asia', Website: 'https://ssa.example.org' });
ok('add: a broken data/not-double-ups.json does not stop the robot', r.code === 0 && r.status === 'added' && JSON.parse(readFileSync(join(work, 'data', 'not-double-ups.json'), 'utf8')).pairs.length === 1, r);
writeFileSync(join(work, 'data', 'not-double-ups.json'), JSON.stringify({ pairs: [{ pair: 'x'.repeat(5000) }, { pair: 42 }, null, { pair: 'snowflake-summit|snowflake-summit-asia', issue: 7 }] }));
ok('a bad entry in data/not-double-ups.json is skipped and the good one still counts', doubleUps() === '0');

// A very long issue is cut before any check runs on it.
let t = Date.now();
r = check({ 'Conference name': 'a'.repeat(60000) });
ok('a 60,000 character name is rejected fast', rejected(r) && Date.now() - t < 3000, r.status);
t = Date.now();
r = check({ Organiser: `${'-'.repeat(50000)}\n\n### Website\n\nhttp://evil.example` });
ok('a 50,000 character field is cut, and the text after it is not read', r.status === 'ready' && Date.now() - t < 3000, r.status);
r = check({}, { ISSUE_BODY: `${'x'.repeat(25000)}\n\n${body({})}` });
ok('text after the first 20,000 characters of an issue is not read', rejected(r) && r.out.includes('Conference name'), r);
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

rmSync(work, { recursive: true, force: true });
console.log(failed ? `\n${failed} of ${count} tests failed` : `\nAll ${count} tests passed`);
process.exit(failed ? 1 : 0);
