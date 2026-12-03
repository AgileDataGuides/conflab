#!/usr/bin/env node
// Tests the double-up check. Usage: node scripts/test-double-ups.mjs

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findDoubleUps, findDoubleUpPairs } from './lib/conference-list.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const conf = (slug, name, extra = {}) => ({ slug, name, event_name: name, location: '', event_start: '2027-05-01', event_url: null, ...extra });

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  ${detail}`}`);
  if (!ok) failed++;
}
const flags = (a, b) => findDoubleUps([a, b]);

let r = flags(conf('a', 'SQL Saturday Wellington'), conf('b', 'Day of Data Wellington'));
check('flags a community day that changed its series name', r.length === 1 && /Same place/.test(r[0]), JSON.stringify(r));

r = flags(conf('a', 'DataGrillen'), conf('b', 'DataGrillen Lingen', { location: 'Lingen, Germany' }));
check('flags a one-word name inside a longer name', r.length === 1 && /main words/.test(r[0]), JSON.stringify(r));

r = flags(conf('a', 'Data Point Prague'), conf('b', 'Data Point Prague Conference'));
check('flags names that differ by a filler word', r.length === 1, JSON.stringify(r));

r = flags(conf('a', 'SQL Saturday Atlanta', { location: 'Alpharetta, Georgia, United States' }), conf('b', 'Day of Data North Georgia', { location: 'Alpharetta, Georgia, United States', event_start: '2027-10-01' }));
check('flags two community data days in the same city', r.length === 1 && /Same city, both community data days/.test(r[0]), JSON.stringify(r));

r = flags(conf('a', 'DataConf'), conf('b', 'Data Conf'));
check('flags names that differ only by spacing', r.length === 1 && /Near-same name/.test(r[0]), JSON.stringify(r));

r = flags(conf('a', 'Alpha Summit', { event_url: 'https://example.com/x/' }), conf('b', 'Beta Days', { event_url: 'https://EXAMPLE.com/x' }));
check('flags two conferences with the same link', r.length === 1 && /Same link/.test(r[0]), JSON.stringify(r));

r = flags(conf('a', 'Alpha Summit'), conf('a', 'Beta Days'));
check('flags the same slug twice', r.some((x) => /Same slug/.test(x)), JSON.stringify(r));

r = flags(
  conf('a', 'Redgate Summit', { event_name: 'PASS Summit West 2026', location: 'Seattle, United States', event_start: '2026-11-09' }),
  conf('b', 'PASS Summit West: Seattle', { location: 'Seattle, Washington', event_start: '2026-11-10' }),
);
check('flags the same event name in the same city and week', r.length === 1 && /Same city and week/.test(r[0]), JSON.stringify(r));

r = flags(conf('a', 'Seattle Day of Data', { location: 'Seattle, United States' }), conf('b', 'Seattle Startup Summit', { location: 'Seattle, United States', event_start: '2027-09-01' }));
check('does not flag two events that only share a city name', r.length === 0, JSON.stringify(r));

r = flags(conf('a', 'Kafka Summit'), conf('b', 'Spark Summit'));
check('does not flag names that only share a common word', r.length === 0, JSON.stringify(r));

// The robot that adds a submitted conference needs to know which conference matched, and how sure the match is.
let p = findDoubleUpPairs([conf('a', 'DataConf'), conf('b', 'Kafka Summit'), conf('c', 'Data Conf')]);
check('names both conferences of a pair, and the rule that fired', p.length === 1 && p[0].kind === 'near-name' && p[0].a.slug === 'a' && p[0].b.slug === 'c', JSON.stringify(p));
p = findDoubleUpPairs([conf('a', 'Alpha Summit', { event_url: 'https://example.com/x' }), conf('b', 'Beta Days', { event_url: 'https://example.com/x/' }), conf('c', 'Snowflake Summit'), conf('d', 'Snowflake Summit Europe')]);
check('marks a same-link pair and a shared-words pair with their own kinds', p.length === 2 && p[0].kind === 'link' && p[0].a.slug === 'a' && p[0].b.slug === 'b' && p[1].kind === 'words', JSON.stringify(p.map((x) => x.kind)));

const list = JSON.parse(readFileSync(join(root, 'data', 'conferences.json'), 'utf8')).conferences;
r = findDoubleUps(list);
check(`the committed list of ${list.length} conferences has no double ups`, list.length > 0 && r.length === 0, JSON.stringify(r));

console.log(failed ? `\n${failed} test(s) failed` : '\nAll tests passed');
process.exit(failed ? 1 : 0);
