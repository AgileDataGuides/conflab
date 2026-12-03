#!/usr/bin/env node
// Tests the rating checks in ingest-rating.mjs and the rules in rating-logic.js.
// Runs in a throwaway copy, so it never touches the real data/ folder.
// Usage: node scripts/test-ingest.mjs

import { mkdtempSync, mkdirSync, cpSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { loved, split, early } from './lib/worked-examples.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const L = createRequire(import.meta.url)(join(root, 'rating-logic.js'));
const work = mkdtempSync(join(tmpdir(), 'conflab-test-'));
mkdirSync(join(work, 'data'));
cpSync(join(root, 'scripts'), join(work, 'scripts'), { recursive: true });
cpSync(join(root, 'rating-logic.js'), join(work, 'rating-logic.js'));
cpSync(join(root, 'data', 'conferences.json'), join(work, 'data', 'conferences.json'));

const all = JSON.parse(readFileSync(join(work, 'data', 'conferences.json'), 'utf8')).conferences;
const slug = all[0].slug;

const Q = Object.fromEntries(L.FIELD_ORDER.map((k) => [k, L.FIELDS[k].label]));
const GO = L.TEXT_FIELDS.go_if.label;
const SKIP = L.TEXT_FIELDS.skip_if.label;

// A good rating, the way the site sends it: the full answer words.
function body(fields) {
  const f = {
    Conference: slug,
    'Year you attended': '2025',
    [Q.plan]: 'Yes, I plan to attend',
    [Q.best]: 'Content',
    [Q.weakest]: 'Social',
    [Q.let_down]: 'No, it was still good',
    [Q.role]: 'Speaker',
    [Q.venue]: 'Made no difference',
    [GO]: 'want deep technical sessions',
    [SKIP]: '_No response_',
    ...fields,
  };
  return Object.entries(f).filter(([, v]) => v !== undefined).map(([k, v]) => `### ${k}\n\n${v}`).join('\n\n');
}

function run(fields, env = {}) {
  const res = spawnSync('node', [join(work, 'scripts', 'ingest-rating.mjs')], {
    env: { ...process.env, ISSUE_BODY: body(fields), ISSUE_USER: 'octo-cat', ISSUE_NUMBER: '7', ISSUE_CREATED: '2026-12-01T00:00:00Z', RESULT_FILE: '', ...env },
    encoding: 'utf8',
  });
  return { code: res.status, out: res.stdout.trim() };
}

const savedAs = (user, year = 2025, s = slug) => JSON.parse(readFileSync(join(work, 'data', 'ratings', s, `${user}-${year}.json`), 'utf8'));
const saved = () => savedAs('octo-cat');
const summary = () => JSON.parse(readFileSync(join(work, 'data', 'ratings.json'), 'utf8'));
const conf = () => summary().conferences[slug];

let failed = 0;
let total = 0;
function check(name, ok, detail = '') {
  total++;
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
  if (!ok) failed++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- saving a rating ----------

let r = run({});
let s = saved();
check('saves a good rating with short codes', r.code === 0 && /^Saved/.test(r.out) && s.plan === 'yes' && s.best === 'content' && s.weakest === 'social' && s.let_down === 'no' && s.role === 'speaker' && s.venue === 'same' && s.year === 2025 && s.user === 'octo-cat', { r, s });
check('saves the "Go if" line and empties "_No response_"', s.go_if === 'want deep technical sessions' && s.skip_if === '', s);
check('the saved rating has no old score fields', !['overall', 'content', 'networking', 'value', 'best_for', 'review'].some((k) => k in s), Object.keys(s));
check('summary has 1 rating', summary().total_ratings === 1 && conf().count === 1 && conf().counted === 1 && conf().attending === 1 && conf().ratings.length === 1, conf());

r = run({ [Q.plan]: 'No, once was enough', [Q.best]: 'Networking' });
check('same person and year replaces the rating', r.code === 0 && /^Updated/.test(r.out) && summary().total_ratings === 1 && conf().attending === 0 && conf().best.networking === 1 && conf().best.content === 0, { r, c: conf() });

r = run({ 'Year you attended': '2024' });
check('same person and a different year adds a rating', r.code === 0 && /^Saved/.test(r.out) && summary().total_ratings === 2, r);

// ---------- each field's allowed values ----------

for (const key of L.FIELD_ORDER) {
  // Pick answers that keep best and weakest different.
  const others = { best: { [Q.weakest]: 'social' }, weakest: { [Q.best]: 'content' } };
  const options = L.FIELDS[key].options.filter((o) => !(key === 'best' && o.code === 'social') && !(key === 'weakest' && o.code === 'content'));
  const byWords = options.every((o) => run({ ...others[key], [Q[key]]: o.label }).code === 0 && saved()[key] === o.code);
  check(`"${Q[key]}" accepts each answer in full words`, byWords, saved());
  const byCode = options.every((o) => run({ ...others[key], [Q[key]]: o.code }).code === 0 && saved()[key] === o.code);
  check(`"${Q[key]}" accepts each short code`, byCode, saved());
  r = run({ [Q[key]]: 'Maybe' });
  check(`"${Q[key]}" rejects any other answer`, r.code === 2 && r.out.includes(Q[key]), r);
  check(`"${Q[key]}" is required: an empty answer is rejected`, run({ [Q[key]]: '_No response_' }).code === 2 && run({ [Q[key]]: undefined }).code === 2);
}
check('best: all three parts can be saved', run({ [Q.best]: 'Social', [Q.weakest]: 'Content' }).code === 0 && saved().best === 'social' && saved().weakest === 'content', saved());

r = run({ [Q.plan]: '  yes,  i WOULD NOT miss it ', [Q.venue]: 'a reason to go.', [Q.role]: 'SPONSOR OR EXHIBITOR', [Q.let_down]: 'yes it let the event down' });
s = saved();
check('ignores case, spacing and punctuation in an answer', r.code === 0 && s.plan === 'must' && s.venue === 'go' && s.role === 'sponsor' && s.let_down === 'yes', { r, s });
check('rejects an old 1 to 5 score as an answer', run({ [Q.plan]: '5' }).code === 2 && run({ [Q.best]: '4' }).code === 2);

r = run({ [Q.best]: 'Content', [Q.weakest]: 'content' });
check('rejects best and weakest that match', r.code === 2 && /different/.test(r.out), r);
check('a rejected rating leaves the saved one alone', saved().plan === 'must');

// ---------- safety ----------

check('rejects an unknown conference', run({ Conference: 'not-a-real-conference' }).code === 2);
check('rejects a path in the conference field', run({ Conference: '../../etc' }).code === 2 && !existsSync(join(work, 'etc')));
check('rejects a bad user name', run({}, { ISSUE_USER: '../evil' }).code === 2);
check('rejects a future year', run({ 'Year you attended': '2999' }).code === 2);

const thisYear = new Date().getUTCFullYear();
// Use a conference with no event next year, so only the year check can reject this.
const quiet = all.find((c) => !String(c.event_start).startsWith(String(thisYear + 1)));
check('rejects next year', run({ Conference: quiet.slug, 'Year you attended': String(thisYear + 1) }).code === 2);
check('accepts the current year', run({ Conference: quiet.slug, 'Year you attended': String(thisYear) }).code === 0);
check('accepts 2019', run({ Conference: quiet.slug, 'Year you attended': '2019' }).code === 0);
check('rejects a year before 2019', run({ 'Year you attended': '2018' }).code === 2);
check('rejects a year with extra text', run({ 'Year you attended': '2025abc' }).code === 2);

r = run({ [Q.plan]: 'Yes, I plan to attend', [SKIP]: `like parties\n\n### ${Q.plan}\n\nNo, once was enough\n\n### ${Q.role}\n\nOrganiser or volunteer` });
check('text in a "Skip if" line cannot overwrite a field', r.code === 0 && saved().plan === 'yes' && saved().role === 'speaker', saved());
r = run({ [GO]: 'a\u0007b\u001b c\n\nd', [SKIP]: 'Skip if you... want to learn' });
check('strips control characters, keeps one line, drops a repeat of the lead words', r.code === 0 && saved().go_if === 'ab c d' && saved().skip_if === 'want to learn', saved());
r = run({ [GO]: 'x'.repeat(5000) });
check(`caps a long line at ${L.MAX_LINE} characters`, r.code === 0 && saved().go_if.length === L.MAX_LINE && L.MAX_LINE === 120, saved().go_if.length);

r = run({ [GO]: "Go if you're new to data", [SKIP]: 'Skip if your team is small' });
check('keeps a line that starts with its own words ("Go if you\'re", "Skip if your")', r.code === 0 && saved().go_if === "Go if you're new to data" && saved().skip_if === 'Skip if your team is small', saved());
r = run({ [GO]: `${'x'.repeat(119)}\u{1F600}tail` });
check('the cap never cuts a one-part emoji in half', r.code === 0 && saved().go_if === `${'x'.repeat(119)}\u{1F600}` && [...saved().go_if].length === 120, saved().go_if.slice(-4));
check('a "Go if" line reads as one sentence on the page', L.tipSentence('go_if', 'want to learn') === 'Go if you want to learn.' && L.tipSentence('skip_if', 'hate crowds!') === 'Skip if you hate crowds!' && L.tipSentence('go_if', "Go if you're new") === "Go if you're new." && L.tipSentence('skip_if', 'Skip if your team is small.') === 'Skip if your team is small.' && L.tipSentence('go_if', '') === '' && L.tipSentence('go_if', 'you want to learn') === 'Go if you want to learn.');

const odd = all.find((c) => /[!\[\]@<>/|#]/.test(c.name));
if (odd) {
  r = run({ Conference: odd.slug, 'Year you attended': String(thisYear - 1) });
  check(`the reply drops symbols from a conference name ("${odd.name}")`, r.code === 0 && !/[!\[\]@<>/|#]/.test(r.out), r.out);
} else console.log('- skipped: no conference name with symbols in the list');

const longest = all.reduce((a, c) => (c.slug.length > a.slug.length ? c : a));
r = run({ Conference: longest.slug, 'Year you attended': String(thisYear - 1) });
check(`accepts the longest slug in the list (${longest.slug.length} characters)`, r.code === 0, r);

// ---------- the counts in data/ratings.json ----------

// A fresh conference, 6 people through the script: 5 counted and 1 organiser.
const fresh = all[1].slug;
const send = (user, f) => run({ Conference: fresh, ...f }, { ISSUE_USER: user }).code;
const codes = [
  send('rater-a', { [Q.role]: 'Attendee', [Q.plan]: 'Yes, I would not miss it', [Q.best]: 'Content', [Q.weakest]: 'Social', [Q.let_down]: 'Yes, it let the event down', [Q.venue]: 'A reason to go' }),
  send('rater-b', { [Q.role]: 'Attendee', [Q.plan]: 'No, once was enough', [Q.best]: 'Networking', [Q.weakest]: 'Content', [Q.let_down]: 'Yes, it let the event down', [Q.venue]: 'A reason not to go' }),
  send('rater-c', { [Q.role]: 'Speaker', [Q.plan]: 'Yes, I plan to attend', [Q.best]: 'Content', [Q.weakest]: 'Social', [Q.let_down]: 'No, it was still good', [Q.venue]: 'Made no difference' }),
  send('rater-d', { [Q.role]: 'Sponsor or exhibitor', [Q.plan]: 'Yes, I plan to attend', [Q.best]: 'Content', [Q.weakest]: 'Networking', [Q.let_down]: 'No, it was still good', [Q.venue]: 'Made no difference' }),
  send('rater-e', { [Q.role]: 'Attendee', [Q.plan]: 'Yes, I plan to attend', [Q.best]: 'Social', [Q.weakest]: 'Content', [Q.let_down]: 'No, it was still good', [Q.venue]: 'Made no difference' }),
];
let c = summary().conferences[fresh];
const before = JSON.stringify({ ...c, ratings: undefined, count: undefined, roles: undefined });
check('the counts are right for 5 ratings', codes.every((x) => x === 0) && c.count === 5 && c.counted === 5 && c.attending === 4 && c.must === 1 && c.weight === 6
  && same(c.attendees, { count: 3, attending: 2 }) && same(c.insiders, { count: 2, attending: 2 })
  && same(c.best, { content: 3, networking: 1, social: 1 }) && same(c.weakest, { content: 2, networking: 1, social: 2 })
  && same(c.let_down, { content: 1, networking: 0, social: 1 }) && c.let_down_total === 2
  && same(c.venue, { go: 1, same: 3, avoid: 1 }) && same(c.roles, { attendee: 3, speaker: 1, sponsor: 1, organiser: 0 })
  && same(c.attending_best, { content: 3, networking: 0, social: 1 }) && same(c.not_attending_let_down, { content: 1, networking: 0, social: 0 }), c);

const orgCode = send('the-organiser', { [Q.role]: 'Organiser or volunteer', [Q.plan]: 'Yes, I would not miss it', [Q.best]: 'Social', [Q.weakest]: 'Networking', [Q.let_down]: 'Yes, it let the event down', [Q.venue]: 'A reason to go' });
c = summary().conferences[fresh];
check('an organiser rating is saved and shown in the list of ratings', orgCode === 0 && savedAs('the-organiser', 2025, fresh).role === 'organiser' && c.count === 6 && c.ratings.length === 6 && c.ratings.some((x) => x.user === 'the-organiser') && c.roles.organiser === 1, c);
check('an organiser rating is left out of every count', c.counted === 5 && before === JSON.stringify({ ...c, ratings: undefined, count: undefined, roles: undefined }), c);
check('the total counts every saved rating', summary().total_ratings === Object.values(summary().conferences).reduce((a, x) => a + x.ratings.length, 0));

// ---------- rating files are not trusted ----------

// A rating file can come from a merged pull request. A bad one is skipped and the rest still save.
const dirOf = (sl) => join(work, 'data', 'ratings', sl);
const good = JSON.stringify({ ...savedAs('rater-a', 2025, fresh) });
const plant = (name, text) => writeFileSync(join(dirOf(fresh), name), text);
plant('broken-2025.json', '{ not json');
plant('rater-z-2025.json', good); // The user inside is rater-a: it does not match the file name.
plant('wrong-year-2024.json', good.replace('"user":"rater-a"', '"user":"wrong-year"'));
plant('other-conf-2025.json', good.replace('"user":"rater-a"', '"user":"other-conf"').replace(`"conference":"${fresh}"`, `"conference":"${slug}"`));
plant('bad..name-2025.json', good.replace('"user":"rater-a"', '"user":"bad..name"'));
plant('no-user-2025.json', '{"year":2025}');
plant('null-2025.json', 'null');
r = run({ Conference: fresh }, { ISSUE_USER: 'rater-f' });
c = summary().conferences[fresh];
check('a rating file that is not valid JSON does not stop the next rating', r.code === 0 && /^Saved/.test(r.out) && c.ratings.some((x) => x.user === 'rater-f'), r);
check('files that do not match their own name, year, folder or user pattern are skipped', c.count === 7 && c.ratings.length === 7 && c.counted === 6 && !c.ratings.some((x) => ['wrong-year', 'other-conf', 'bad..name'].includes(x.user)) && c.ratings.filter((x) => x.user === 'rater-a').length === 1, { count: c.count, users: c.ratings.map((x) => x.user) });

r = run({ [GO]: 'a\u202Eb\u200Bc\u2066d\uFEFFe\u200Ff' });
check('strips zero-width and text-direction characters', r.code === 0 && saved().go_if === 'abcdef', JSON.stringify(saved().go_if));
{
  // Every row of the shared hidden-character list (scripts/lib/text.mjs), first and last code point.
  const { HIDDEN_RANGES } = await import('./lib/text.mjs');
  const points = HIDDEN_RANGES.flatMap(([a, b]) => [a, b]).filter((p) => p !== 0); // an environment variable cannot hold U+0000
  r = run({ [GO]: `a${points.map((p) => String.fromCodePoint(p)).join('b')}c` });
  check(`strips all ${HIDDEN_RANGES.length} kinds of hidden character in the shared list`, r.code === 0 && /^ab+c$/.test(saved().go_if) && saved().go_if.length === points.length + 1, JSON.stringify(saved().go_if));
}
r = run({});
check('the conference name in the reply sits inside backticks', r.code === 0 && /rating for `[^`]+` \(2025\)/.test(r.out) && (r.out.match(/`/g) || []).length === 2, r.out);

const config = readFileSync(join(root, 'config.js'), 'utf8');
const script = readFileSync(join(root, 'scripts', 'ingest-rating.mjs'), 'utf8');
const siteYear = config.match(/firstRatingYear: (\d{4})/)?.[1];
const robotYear = script.match(/const FIRST_YEAR = (\d{4})/)?.[1];
check('config.js and the robot agree on the first rating year', Boolean(siteYear) && siteYear === robotYear && siteYear === '2019', { siteYear, robotYear });

// ---------- the rules in rating-logic.js ----------

const mk = (n, o) => Array.from({ length: n }, () => ({ role: 'attendee', plan: 'yes', best: 'content', weakest: 'social', let_down: 'no', venue: 'same', ...o }));
const sum = (...groups) => L.summarise(groups.flat());

// Worked example 1: a conference people love (16 ratings).
let e = L.summarise(loved());
check('example 1: the headline', L.headline(e) === '14 of 16 plan to attend the next one. 6 of them would not miss it.', L.headline(e));
check('example 1: attendees apart from speakers and sponsors', L.groupsLine(e) === 'Attendees: 8 of 9. Speakers and sponsors: 6 of 7.', L.groupsLine(e));
check('example 1: the blunt line', L.bluntLine(e) === 'Go for the content. Nothing let it down.', L.bluntLine(e));
check('example 1: best at and weakest part', L.bestLine(e) === 'Best at: Content 9. Networking 6. Social 1.' && L.weakestLine(e) === 'Weakest part: Social 10. Networking 4. Content 2.', [L.bestLine(e), L.weakestLine(e)]);
check('example 1: let the event down', L.letDownLine(e) === 'Let the event down: 3 of 16 said yes (Social 2, Networking 1).', L.letDownLine(e));
check('example 1: venue and location', L.venueLine(e) === 'Venue and location: A reason to go 5. Made no difference 9. A reason not to go 2.', L.venueLine(e));
check('example 1: no split flag', !L.isSplit(e) && L.splitLines(e).length === 0);

// Worked example 2: a conference that splits opinion (18 ratings).
e = L.summarise(split());
check('example 2: the headline with the split flag', L.headline(e) === '9 of 18 plan to attend the next one. 3 of them would not miss it. Opinion is split.', L.headline(e));
check('example 2: attendees apart from speakers and sponsors', L.groupsLine(e) === 'Attendees: 4 of 11. Speakers and sponsors: 5 of 7.', L.groupsLine(e));
check('example 2: the blunt line', L.bluntLine(e) === 'Go for the networking. Skip the talks.', L.bluntLine(e));
check('example 2: best at and weakest part', L.bestLine(e) === 'Best at: Networking 15. Social 3. Content 0.' && L.weakestLine(e) === 'Weakest part: Content 14. Social 3. Networking 1.', [L.bestLine(e), L.weakestLine(e)]);
check('example 2: let the event down', L.letDownLine(e) === 'Let the event down: 12 of the 14 who picked Content said yes.', L.letDownLine(e));
check('example 2: venue and location', L.venueLine(e) === 'Venue and location: A reason to go 4. Made no difference 11. A reason not to go 3.', L.venueLine(e));
check('example 2: the two groups side by side', same(L.splitLines(e), ['Who plans to attend the next one: 9 people. All 9 picked Networking as best.', 'Who does not: 9 people. 8 of them said Content let the event down.']), L.splitLines(e));

// Worked example 3: a conference with only 3 ratings.
const three = early();
e = L.summarise(three);
check('example 3: the heading', L.headline(e) === 'Early ratings. 3 so far. Too few for a verdict.', L.headline(e));
check('example 3: no blunt line', L.bluntLine(e) === '' && L.isEarly(e));
check('example 3: each rating as a sentence', L.ratingSentence(three[0]) === 'plans to attend the next one. Best at Networking. Weakest: Social. It did not let the event down.' && L.ratingSentence(three[2]) === 'plans to attend the next one. Best at Networking. Weakest: Content. It did not let the event down.' && L.roleWord('speaker') === 'speaker', L.ratingSentence(three[0]));
check('example 3: venue shows only the picked answers, biggest first', L.venueLine(e) === 'Venue and location: Made no difference 2. A reason to go 1.', L.venueLine(e));
check('example 3: who the raters were', L.earlyNote(e) === 'All 3 ratings are from speakers. No attendee has rated this one yet.', L.earlyNote(e));
check('the other rating sentences', L.ratingSentence({ plan: 'must', best: 'content', weakest: 'social', let_down: 'yes', role: 'speaker', venue: 'go' }) === 'would not miss the next one. Best at Content. Weakest: Social. It let the event down.' && L.ratingSentence({ plan: 'no', best: 'social', weakest: 'content', let_down: 'no', role: 'attendee', venue: 'same' }).startsWith('does not plan to attend the next one.'));

// A rating file changed by hand must not stop the counting.
const bad = [{ role: 'attendee', plan: '4', best: 'content', weakest: 'social', let_down: 'no', venue: 'same' }, { role: 'attendee', plan: 'yes', best: 'content', weakest: 'content', let_down: 'no', venue: 'same' }, { role: 'chair', plan: 'yes', best: 'content', weakest: 'social', let_down: 'no', venue: 'same' }, { overall: 4 }, null];
e = sum(mk(5, {}), bad);
check('a rating with an answer that is not in the lists is listed and not counted', e.count === 10 && e.counted === 5 && e.attending === 5 && e.weight === 5 && same(e.roles, { attendee: 5, speaker: 0, sponsor: 0, organiser: 0 }) && L.headline(e) === '5 of 5 plan to attend the next one.', e);

// One person, one counted rating per conference: the newest year.
const person = (user, year, o = {}) => ({ user, year, ...mk(1, o)[0] });
const stuffed = [2019, 2020, 2021, 2022, 2023, 2024, 2025].map((y) => person('Octo-Cat', y, { plan: 'must' }));
e = L.summarise(stuffed);
check('7 ratings from one account for 7 years count as 1', e.count === 7 && e.counted === 1 && e.older === 6 && e.attending === 1 && e.must === 1 && e.weight === 3 && e.best.content === 1 && e.roles.attendee === 1 && L.isEarly(e) && L.bluntLine(e) === '', e);
e = L.summarise([person('ana', 2024, { plan: 'must', best: 'social', weakest: 'content', venue: 'go' }), person('ANA', 2025, { plan: 'no', best: 'networking' }), person('raj', 2023, {})]);
check('the newest year wins, and the user name ignores case', e.count === 3 && e.counted === 2 && e.older === 1 && e.attending === 1 && e.must === 0 && same(e.best, { content: 1, networking: 1, social: 0 }) && e.venue.go === 0, e);
e = L.summarise([person('ana', 2025, { plan: 'no' }), person('ana', 2024, { plan: 'must' })]);
check('the newest year wins in any file order', e.counted === 1 && e.attending === 0 && e.older === 1, e);
e = L.summarise([person('org', 2024, { plan: 'must' }), person('org', 2025, { role: 'organiser' })]);
check('a person whose newest rating is as an organiser is not counted for an older year', e.counted === 0 && e.older === 1 && e.roles.organiser === 1 && L.headline(e) === 'No counted ratings yet.', e);
const rows = [person('ana', 2024, {}), person('ana', 2025, {}), person('org', 2025, { role: 'organiser' })];
const cur = L.currentRatings(rows);
check('the page can tell which ratings count', !L.isCounted(rows[0], cur) && L.isCounted(rows[1], cur) && !L.isCounted(rows[2], cur) && cur.has(rows[2]) && !cur.has(rows[0]));
check('the early note names older ratings', L.earlyNote(L.summarise(rows.slice(0, 2))) === '1 older rating is from a person who rated a later year. We show it and do not count it.', L.earlyNote(L.summarise(rows.slice(0, 2))));

// "Go for X" also needs at least half to plan to attend.
check('"Go for" is not said when fewer than half plan to attend (0 of 5, 2 of 5)', L.bluntLine(sum(mk(5, { plan: 'no' }))) === 'Nothing let it down.' && L.bluntLine(sum(mk(2, {}), mk(3, { plan: 'no' }))) === 'Nothing let it down.' && L.bluntLine(sum(mk(3, {}), mk(3, { plan: 'no' }))) === 'Go for the content. Nothing let it down.');
check('no sentence applies: the blunt line is empty', L.bluntLine(sum(mk(6, { plan: 'no', let_down: 'yes', weakest: 'social' }), mk(5, { plan: 'no', let_down: 'yes', weakest: 'networking' }), mk(5, { plan: 'no', best: 'networking', let_down: 'yes', weakest: 'content' }))) === '');
e = sum(mk(5, { weakest: 'content', best: 'networking', let_down: 'yes' }), mk(6, { weakest: 'social', let_down: 'yes' }), mk(5, { weakest: 'networking', let_down: 'yes' }));
check('16 of 16 said yes across three parts: no "Nothing let it down."', L.bluntLine(e) === 'Go for the content.' && L.letDownLine(e) === 'Let the event down: 16 of 16 said yes (Social 6, Content 5, Networking 5).', [L.bluntLine(e), L.letDownLine(e)]);

// Gate round 2: sentences and sums that a later slip could break.
check('a tip that starts "you\'re" or "your" does not read "you you"', L.tipSentence('go_if', "you're new to data") === "Go if you're new to data." && L.tipSentence('skip_if', 'your team is big') === 'Skip if your team is big.' && L.tipSentence('go_if', 'you want to learn') === 'Go if you want to learn.' && L.tipSentence('go_if', 'young at heart') === 'Go if you young at heart.', [L.tipSentence('go_if', "you're new to data"), L.tipSentence('skip_if', 'your team is big'), L.tipSentence('go_if', 'young at heart')]);
check('a rating with an unknown answer has a plain sentence, not "undefined"', L.ratingSentence({ plan: 'maybe', best: 'content', weakest: 'social', let_down: 'no', role: 'attendee', venue: 'same' }) === 'This rating has an answer the app does not know. Shown, not counted.' && L.ratingSentence({ overall: 4 }) === 'This rating has an answer the app does not know. Shown, not counted.' && !/undefined/.test(L.ratingSentence(mk(1, {})[0])));
e = sum(mk(4, { let_down: 'yes', weakest: 'social' }), mk(2, { let_down: 'yes', weakest: 'networking' }), mk(4, { weakest: 'networking' }), mk(10, { role: 'organiser', let_down: 'yes' }));
check('organiser ratings stay out of the let-down sums', e.counted === 10 && e.let_down_total === 6 && L.bluntLine(e) === 'Go for the content.' && L.letDownLine(e) === 'Let the event down: 6 of 10 said yes (Social 4, Networking 2).', [e.let_down_total, L.bluntLine(e), L.letDownLine(e)]);
e = sum(mk(6, { best: 'networking', weakest: 'content', let_down: 'yes' }), mk(4, { let_down: 'yes' }), mk(3, { role: 'organiser', let_down: 'yes' }));
check('organiser ratings stay out of the "in total" count', L.letDownLine(e).endsWith(' 10 of 10 said yes in total.'), L.letDownLine(e));
check('a rating with an unknown venue answer is not counted', L.summarise([{ ...mk(1, {})[0], venue: 'nice' }]).counted === 0);

// The 5 rating line.
check('4 counted ratings is early, 5 is not', L.isEarly(sum(mk(4, {}))) && !L.isEarly(sum(mk(5, {}))) && L.bluntLine(sum(mk(4, {}))) === '' && L.bluntLine(sum(mk(5, {}))) === 'Go for the content. Nothing let it down.');
check('organiser ratings do not lift a conference over the 5 rating line', L.isEarly(sum(mk(4, {}), mk(3, { role: 'organiser' }))) && L.headline(sum(mk(4, {}), mk(3, { role: 'organiser' }))) === 'Early ratings. 4 so far. Too few for a verdict.');
check('an organiser cannot move the blunt line', L.bluntLine(sum(mk(5, {}), mk(20, { role: 'organiser', best: 'social', weakest: 'content', let_down: 'yes' }))) === 'Go for the content. Nothing let it down.');
check('the headline leaves out "would not miss it" when the count is 0', L.headline(sum(mk(5, {}), mk(1, { plan: 'no' }))) === '5 of 6 plan to attend the next one.');

// "Go for X": at least half pick X as best.
check('"Go for" needs half: 5 of 10 says it, 4 of 10 does not', L.bluntLine(sum(mk(5, { best: 'networking' }), mk(3, { best: 'content' }), mk(2, { best: 'social', weakest: 'content' }))) === 'Go for the networking. Nothing let it down.'
  && L.bluntLine(sum(mk(4, { best: 'networking' }), mk(3, { best: 'content' }), mk(3, { best: 'social', weakest: 'content' }))) === 'Nothing let it down.');
check('"Go for" names both parts on an exact tie', L.bluntLine(sum(mk(5, { best: 'content' }), mk(5, { best: 'networking' }))) === 'Go for the content and the networking. Nothing let it down.');
// "Skip the X": at least half pick X as weakest, and at least half of those say it let the event down.
const skipCase = (weak, down) => L.bluntLine(sum(mk(down, { best: 'networking', weakest: 'content', let_down: 'yes' }), mk(weak - down, { best: 'networking', weakest: 'content' }), mk(10 - weak, { best: 'networking', weakest: 'social' })));
check('"Skip" fires at half weakest and half of those let down (5 of 10, then 3 of 5)', skipCase(5, 3) === 'Go for the networking. Skip the talks.', skipCase(5, 3));
check('"Skip" needs half to pick the part as weakest (4 of 10 is not enough)', skipCase(4, 4) === 'Go for the networking. Nothing let it down.', skipCase(4, 4));
check('"Skip" needs half of those to say it let the event down (2 of 5 is not enough)', skipCase(5, 2) === 'Go for the networking. Nothing let it down.', skipCase(5, 2));
check('"Weakest" alone never gives a "Skip" line', skipCase(10, 0) === 'Go for the networking. Nothing let it down.', skipCase(10, 0));
check('"Skip" fires at exactly half of those (3 of 6 let down)', L.bluntLine(sum(mk(3, { best: 'networking', weakest: 'content', let_down: 'yes' }), mk(3, { best: 'networking', weakest: 'content' }), mk(4, { best: 'networking', weakest: 'social' }))) === 'Go for the networking. Skip the talks.');
// "Nothing let it down." is said only when fewer than half said a part did.
const downCase = (yes) => L.bluntLine(sum(mk(Math.ceil(yes / 3), { weakest: 'social', let_down: 'yes' }), mk(Math.floor(yes / 3), { weakest: 'networking', let_down: 'yes' }), mk(yes - Math.ceil(yes / 3) - Math.floor(yes / 3), { best: 'networking', weakest: 'content', let_down: 'yes' }), mk(12 - yes, { weakest: 'networking' })));
check('"Nothing let it down." is not said when half or more said a part did (6 and 12 of 12)', downCase(12) === 'Go for the content.' && downCase(6) === 'Go for the content.' && downCase(5) === 'Go for the content. Nothing let it down.', [downCase(12), downCase(6), downCase(5)]);
e = sum(mk(6, { best: 'networking', weakest: 'content', let_down: 'yes' }), mk(4, { best: 'networking', weakest: 'social', let_down: 'yes' }));
check('the let-down line gives the total when other parts also got a "yes"', L.letDownLine(e) === 'Let the event down: 6 of the 6 who picked Content said yes. 10 of 10 said yes in total.', L.letDownLine(e));
check('the skip words for each part', L.bluntLine(sum(mk(6, { weakest: 'social', let_down: 'yes' }))) === 'Go for the content. Skip the social events.' && L.bluntLine(sum(mk(6, { weakest: 'networking', let_down: 'yes' }))) === 'Go for the content. Skip the networking.');

// "Opinion is split": 10 or more counted, 40% to 60% plan to attend.
const splitCase = (yes, no) => L.isSplit(sum(mk(yes, {}), mk(no, { plan: 'no' })));
check('split: 4 of 10 and 6 of 10 are split, 3 of 10 and 7 of 10 are not', splitCase(4, 6) && splitCase(6, 4) && !splitCase(3, 7) && !splitCase(7, 3));
check('split: needs 10 counted ratings (4 of 9 is not split)', !splitCase(4, 5) && !splitCase(5, 4) && splitCase(5, 5));
check('split: organiser ratings do not count towards the 10', !L.isSplit(sum(mk(4, {}), mk(5, { plan: 'no' }), mk(5, { role: 'organiser' }))));
check('split: a group with no let-down says so', L.splitLines(sum(mk(5, {}), mk(5, { plan: 'no' })))[1] === 'Who does not: 5 people. None of them said a part let the event down.');

// The sort maths.
const near = (a, b) => Math.abs(a - b) < 0.005;
check('Wilson low end: 3 of 3 is 0.44, 14 of 16 is 0.64, 9 of 18 is 0.29', near(L.wilsonLow(3, 3), 0.44) && near(L.wilsonLow(14, 16), 0.64) && near(L.wilsonLow(9, 18), 0.29) && L.wilsonLow(0, 0) === 0, [L.wilsonLow(3, 3), L.wilsonLow(14, 16), L.wilsonLow(9, 18)]);
const score = (...g) => L.sortScore(sum(...g));
check('sort: the hidden weights are 0, 1 and 3', sum(mk(1, { plan: 'no' })).weight === 0 && sum(mk(1, {})).weight === 1 && sum(mk(1, { plan: 'must' })).weight === 3 && near(L.sortScore(L.summarise(loved())), 10 + 26 / 16));
check('sort: 3 of 3 ranks below 14 of 16', score(mk(3, {})) < L.sortScore(L.summarise(loved())) && L.sortScore(L.summarise(early())) < L.sortScore(L.summarise(loved())));
check('sort: 3 of 3 "would not miss it" still ranks below 14 of 16, and below 5 plain "no"', score(mk(3, { plan: 'must' })) < L.sortScore(L.summarise(loved())) && score(mk(3, { plan: 'must' })) < score(mk(5, { plan: 'no' })));
check('sort: one "would not miss it" counts the same as three plain "yes"', near(score(mk(1, { plan: 'must' }), mk(5, { plan: 'no' })), score(mk(3, {}), mk(3, { plan: 'no' }))));
check('sort: the loved example ranks above the split example', L.sortScore(L.summarise(loved())) > L.sortScore(L.summarise(split())));
check('sort: early ratings rank by the Wilson low end, above unrated', score(mk(4, {})) > score(mk(3, {})) && score(mk(3, {})) > score(mk(2, {}), mk(1, { plan: 'no' })) && score(mk(1, { plan: 'no' })) > L.sortScore(null) && L.sortScore(null) === -1 && L.sortScore(L.summarise([])) === -1);
check('sort: a conference with only organiser ratings sorts as unrated', score(mk(3, { role: 'organiser', plan: 'must' })) === -1 && L.cardLine(sum(mk(1, { role: 'organiser' }))) === 'No counted ratings yet.' && L.headline(sum(mk(1, { role: 'organiser' }))) === 'No counted ratings yet.' && L.earlyNote(sum(mk(1, { role: 'organiser' }))) === '1 rating is from an organiser or volunteer. We show it and do not count it.' && L.venueLine(sum(mk(1, { role: 'organiser' }))) === '');
check('sort: an organiser rating does not change the score', score(mk(6, {}), mk(4, { role: 'organiser', plan: 'must' })) === score(mk(6, {})));

// The words live in one place. The GitHub form must use the same labels.
const form = readFileSync(join(root, '.github', 'ISSUE_TEMPLATE', 'rate-a-conference.yml'), 'utf8');
const formLabels = [...form.matchAll(/^\s+label: (.+)$/gm)].map((m) => m[1].trim());
check('the GitHub form has the same questions in the same order', same(formLabels, ['Conference', 'Year you attended', ...L.FIELD_ORDER.map((k) => Q[k]), GO, SKIP]), formLabels);
// Each question's own description must list each of its answers.
const descOf = (label) => (form.split(/^  - type:/m).find((b) => b.includes(`label: ${label}\n`)) || '').match(/description: (.*)/)?.[1] || '';
check('each question on the GitHub form lists its own allowed answers', L.FIELD_ORDER.every((k) => (descOf(Q[k]).split('Type one of: ')[1] || '').split('. It must be')[0].replace(/\.'?$/, '').replace(/"/g, '') === L.FIELDS[k].options.map((o) => o.label).join(', ')), L.FIELD_ORDER.map((k) => descOf(Q[k]).split('Type one of: ')[1]));
check('each question on the GitHub form has the helper text of the design', L.FIELD_ORDER.every((k) => descOf(Q[k]).includes(L.FIELDS[k].help)), L.FIELD_ORDER.filter((k) => !descOf(Q[k]).includes(L.FIELDS[k].help)));
check('the GitHub form uses text inputs only', !/type: (dropdown|checkboxes|textarea)/.test(form));

rmSync(work, { recursive: true, force: true });
console.log(failed ? `\n${failed} of ${total} test(s) failed` : `\nAll ${total} tests passed`);
process.exit(failed ? 1 : 0);
