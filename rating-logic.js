// Conflab rating rules. One file, used in two places:
//   - the site loads it with a <script> tag and reads window.ConflabRating
//   - scripts/ingest-rating.mjs and the tests import it in Node
// It holds the questions, the answer words, the counting and the page sentences.
// Every function here is pure: it reads its arguments and returns a value.
(function (root) {
  'use strict';

  // One answer list for the three parts and for the venue. Worded, never a number.
  const VIEWS = [
    { code: 'go', label: 'A reason to go' },
    { code: 'same', label: 'Made no difference' },
    { code: 'avoid', label: 'A reason not to go' },
  ];
  const PARTS = [
    { code: 'content', label: 'Content' },
    { code: 'networking', label: 'Networking' },
    { code: 'social', label: 'Social' },
  ];

  // The six tap questions, in form order. The data files store the code.
  // The words a person reads live here and nowhere else.
  const FIELDS = {
    plan: {
      label: 'Are you planning to attend the next one?',
      help: 'Your own plan, not a recommendation for other people.',
      // The weight is hidden. It is used to sort lists and is never shown.
      options: [
        { code: 'no', label: 'No, once was enough', weight: 0 },
        { code: 'yes', label: 'Yes, I plan to attend', weight: 1 },
        { code: 'must', label: 'Yes, I would not miss it', weight: 3 },
      ],
    },
    content: {
      label: 'Content',
      help: 'The sessions and the talks.',
      options: VIEWS,
    },
    networking: {
      label: 'Networking',
      help: 'The people you met and the hallway chats.',
      options: VIEWS,
    },
    social: {
      label: 'Social',
      help: 'The parties and the fun. Pick "Made no difference" if there was no social event.',
      options: VIEWS,
    },
    role: {
      label: 'I went as',
      help: 'We show attendee answers apart from speaker and sponsor answers.',
      options: [
        { code: 'attendee', label: 'Attendee', one: 'attendee', many: 'attendees' },
        { code: 'speaker', label: 'Speaker', one: 'speaker', many: 'speakers' },
        { code: 'sponsor', label: 'Sponsor or exhibitor', one: 'sponsor', many: 'sponsors' },
        { code: 'organiser', label: 'Organiser or volunteer', one: 'organiser', many: 'organisers' },
      ],
    },
    venue: {
      label: 'Venue and location',
      help: 'The venue and what is around it. Was it easy to get to? Was there anything to do nearby?',
      options: VIEWS,
    },
  };
  const FIELD_ORDER = ['plan', 'content', 'networking', 'social', 'role', 'venue'];

  // The two optional text lines.
  const TEXT_FIELDS = {
    go_if: { label: 'Go if you...', lead: 'Go if you' },
    skip_if: { label: 'Skip if you...', lead: 'Skip if you' },
  };
  const TEXT_HELP = 'One line each. Example: "Go if you want to meet vendors. Skip if you want to learn."';
  const MAX_LINE = 120; // The most characters in a "Go if" or "Skip if" line.

  const MIN_FOR_VERDICT = 5; // Fewer counted ratings than this: "Early ratings", no blunt line.
  const MIN_FOR_SPLIT = 10; // "Opinion is split" needs this many counted ratings.

  const codes = (field) => FIELDS[field].options.map((o) => o.code);
  const option = (field, code) => FIELDS[field].options.find((o) => o.code === code);
  const labelOf = (field, code) => (option(field, code) || { label: '' }).label;
  const plain = (text) => String(text == null ? '' : text).toLowerCase().replace(/[^a-z0-9]/g, '');

  // Turns what a person sent into a code. It accepts the code or the full answer
  // words. Case, spaces and punctuation are ignored. Returns '' for any other text.
  function matchOption(field, text) {
    const want = plain(text);
    if (!want) return '';
    const found = FIELDS[field].options.find((o) => plain(o.code) === want || plain(o.label) === want);
    return found ? found.code : '';
  }

  const tally = (list) => Object.fromEntries(list.map((c) => [c, 0]));

  // True when every answer of a rating is a code from its list.
  const isValid = (r) => Boolean(r) && FIELD_ORDER.every((key) => codes(key).includes(r[key]));

  // One person can rate one conference once for each year they went. Only the
  // rating with the newest year is that person's current rating. The older ones
  // are shown and not counted, so one account cannot fill the counts.
  // Returns the set of current ratings. A rating with no user name stands alone.
  function currentRatings(ratings) {
    const newest = new Map();
    const out = new Set();
    for (const r of ratings) {
      if (!isValid(r)) continue;
      if (!r.user) { out.add(r); continue; }
      const key = String(r.user).toLowerCase();
      const held = newest.get(key);
      if (!held || Number(r.year) > Number(held.year)) newest.set(key, r);
    }
    for (const r of newest.values()) out.add(r);
    return out;
  }
  // True when a rating is in the counts: current, and not from an organiser or volunteer.
  const isCounted = (r, current) => current.has(r) && r.role !== 'organiser';

  // The counts for one conference.
  //   `count` is every rating in the list.
  //   `older` is the ratings that a newer rating from the same person replaced.
  //   `roles` is the current ratings by how the person went, organisers included.
  //   Every other number leaves out organisers, older ratings, and any rating
  //   with an answer that is not in the lists. The robot never saves such a
  //   rating, so that last guard is for a file changed by hand: one bad file
  //   must not stop every other rating.
  function summarise(ratings) {
    const parts = PARTS.map((p) => p.code);
    const s = {
      count: ratings.length,
      older: 0,
      counted: 0,
      attending: 0,
      must: 0,
      weight: 0,
      roles: tally(codes('role')),
      attendees: { count: 0, attending: 0 },
      insiders: { count: 0, attending: 0 },
      // For each part: how many picked each answer.
      parts: Object.fromEntries(parts.map((c) => [c, tally(codes(c))])),
      // How many ratings said at least one part was a reason not to go.
      avoid_any: 0,
      venue: tally(codes('venue')),
      // Among people who plan to attend: how many said each part was a reason to go.
      attending_go: tally(parts),
      // Among people who do not: how many said each part was a reason not to go.
      not_attending_avoid: tally(parts),
    };
    const current = currentRatings(ratings);
    for (const r of ratings) {
      if (!isValid(r)) continue;
      if (!current.has(r)) { s.older += 1; continue; }
      s.roles[r.role] += 1;
      if (r.role === 'organiser') continue;
      const plans = r.plan !== 'no';
      const group = r.role === 'attendee' ? s.attendees : s.insiders;
      s.counted += 1;
      group.count += 1;
      s.weight += option('plan', r.plan).weight;
      if (plans) {
        s.attending += 1;
        group.attending += 1;
      }
      if (r.plan === 'must') s.must += 1;
      s.venue[r.venue] += 1;
      let avoided = false;
      for (const c of parts) {
        s.parts[c][r[c]] += 1;
        if (r[c] === 'go' && plans) s.attending_go[c] += 1;
        if (r[c] === 'avoid') {
          avoided = true;
          if (!plans) s.not_attending_avoid[c] += 1;
        }
      }
      if (avoided) s.avoid_any += 1;
    }
    return s;
  }

  const isEarly = (s) => s.counted < MIN_FOR_VERDICT;
  // 10 or more counted ratings, and between 40% and 60% plan to attend. Both ends count.
  const isSplit = (s) => s.counted >= MIN_FOR_SPLIT && s.attending * 10 >= s.counted * 4 && s.attending * 10 <= s.counted * 6;

  // The low end of the Wilson interval at 95% confidence. It is the lowest "yes"
  // share that still fits the answers. 3 yes of 3 gives 0.44, not 1.
  function wilsonLow(yes, n) {
    if (!n) return 0;
    const z = 1.96;
    const p = yes / n;
    return (p + (z * z) / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  }

  // The number a list sorts by. A bigger number sorts higher. It is never shown.
  //   5 or more counted ratings: 10 + the average hidden weight (10 to 13).
  //   1 to 4 counted ratings:    the Wilson low end of the share who plan to attend (0 to 1).
  //   No counted ratings:        -1. A rating from an organiser does not move a conference up.
  // So a conference with 3 of 3 always sorts below one with 14 of 16.
  function sortScore(s) {
    if (!s || !s.counted) return -1;
    if (isEarly(s)) return wilsonLow(s.attending, s.counted);
    return 10 + s.weight / s.counted;
  }

  const people = (n) => (n === 1 ? 'person' : 'people');
  // Parts in order of count, biggest first. Ties keep the form order.
  const ranked = (counts) => PARTS.map((p) => ({ ...p, n: counts[p.code] })).sort((a, b) => b.n - a.n);
  const GO_WORDS = { content: 'the content', networking: 'the networking', social: 'the social events' };
  const SKIP_WORDS = { content: 'the talks', networking: 'the networking', social: 'the social events' };

  // "Go for X" needs at least half of the counted ratings to say part X was a
  // reason to go, and at least half to plan to attend. A page must not say
  // "0 of 5 plan to attend" and then "Go for the content".
  function goParts(s) {
    if (s.attending * 2 < s.counted) return [];
    return PARTS.map((p) => p.code).filter((c) => s.parts[c].go * 2 >= s.counted && s.parts[c].go > s.parts[c].avoid);
  }
  // "Skip the X" needs at least half to say part X was a reason not to go.
  // When exactly half say "go" and half say "not go", the line names the part in neither sentence.
  function skipParts(s) {
    return PARTS.map((p) => p.code).filter((c) => s.parts[c].avoid * 2 >= s.counted && s.parts[c].avoid > s.parts[c].go);
  }

  // The blunt line. The app writes it from the counts. Empty below 5 counted ratings.
  function bluntLine(s) {
    if (isEarly(s)) return '';
    const go = goParts(s).map((c) => GO_WORDS[c]);
    const skip = skipParts(s).map((c) => SKIP_WORDS[c]);
    const out = [];
    // Two parts: "a and b". Three parts: "a, b and c".
    const list = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0]);
    if (go.length) out.push(`Go for ${list(go)}.`);
    if (skip.length) out.push(`Skip ${list(skip)}.`);
    // "Nothing let it down." is said only when fewer than half named a part as
    // a reason not to go. At half or more with no "Skip" part, the line says nothing about it.
    else if (s.avoid_any * 2 < s.counted) out.push('Nothing let it down.');
    return out.join(' ');
  }

  const NONE_COUNTED = 'No counted ratings yet.';
  function headline(s) {
    if (!s.counted) return NONE_COUNTED;
    if (isEarly(s)) return `Early ratings. ${s.counted} so far. Too few for a verdict.`;
    let text = `${s.attending} of ${s.counted} plan to attend the next one.`;
    if (s.must) text += ` ${s.must} of them would not miss it.`;
    if (isSplit(s)) text += ' Opinion is split.';
    return text;
  }

  // Attendees apart from speakers and sponsors.
  function groupsLine(s) {
    const a = s.attendees, i = s.insiders;
    return [
      a.count ? `Attendees: ${a.attending} of ${a.count}.` : 'No attendee has rated this one yet.',
      i.count ? `Speakers and sponsors: ${i.attending} of ${i.count}.` : 'No speaker or sponsor has rated this one yet.',
    ].join(' ');
  }

  // For a page with fewer than 5 counted ratings: who the raters were.
  function earlyNote(s) {
    const out = [];
    const used = FIELDS.role.options.filter((o) => o.code !== 'organiser' && s.roles[o.code] > 0);
    if (s.counted > 1 && used.length === 1) out.push(`All ${s.counted} ratings are from ${used[0].many}.`);
    if (s.counted && !s.attendees.count) out.push('No attendee has rated this one yet.');
    if (s.older) out.push(`${s.older} older ${s.older === 1 ? 'rating is' : 'ratings are'} from a person who rated a later year. We show ${s.older === 1 ? 'it' : 'them'} and do not count ${s.older === 1 ? 'it' : 'them'}.`);
    if (s.roles.organiser) out.push(`${s.roles.organiser} ${s.roles.organiser === 1 ? 'rating is' : 'ratings are'} from an organiser or volunteer. We show ${s.roles.organiser === 1 ? 'it' : 'them'} and do not count ${s.roles.organiser === 1 ? 'it' : 'them'}.`);
    return out.join(' ');
  }

  // One question as a sentence of counts. The full page shows all three counts
  // in form order. An early page shows only the answers that were picked, biggest first.
  function answerLine(label, counts, early) {
    let rows = VIEWS.map((o) => ({ label: o.label, n: counts[o.code] }));
    if (early) rows = rows.filter((r) => r.n).sort((a, b) => b.n - a.n);
    return rows.length ? `${label}: ${rows.map((r) => `${r.label} ${r.n}`).join('. ')}.` : '';
  }
  const partLine = (s, code) => answerLine(FIELDS[code].label, s.parts[code], isEarly(s));
  const venueLine = (s) => answerLine(FIELDS.venue.label, s.venue, isEarly(s));
  // The counts of one question as rows for a chart, in form order.
  const answerRows = (counts) => VIEWS.map((o) => ({ label: o.label, n: counts[o.code] }));

  // The two groups side by side, for a conference where opinion is split.
  function splitLines(s) {
    if (!isSplit(s)) return [];
    const yes = s.attending, no = s.counted - s.attending;
    const best = ranked(s.attending_go)[0];
    const down = ranked(s.not_attending_avoid)[0];
    const share = (n, of) => (n === of ? `All ${of}` : `${n} of them`);
    return [
      `Who plans to attend the next one: ${yes} ${people(yes)}. ${best.n ? `${share(best.n, yes)} said ${best.label} was a reason to go.` : 'None of them said a part was a reason to go.'}`,
      `Who does not: ${no} ${people(no)}. ${down.n ? `${share(down.n, no)} said ${down.label} was a reason not to go.` : 'None of them said a part was a reason not to go.'}`,
    ];
  }

  const PLAN_WORDS = { no: 'does not plan to attend the next one', yes: 'plans to attend the next one', must: 'would not miss the next one' };

  // One rating as a sentence. It comes after the rater's name and a colon.
  function ratingSentence(r) {
    if (!isValid(r)) return 'This rating has an answer the app does not know. Shown, not counted.';
    return `${PLAN_WORDS[r.plan]}. ${PARTS.map((p) => `${p.label}: ${labelOf(p.code, r[p.code]).toLowerCase()}`).join('. ')}.`;
  }
  // A "Go if" or "Skip if" line as a sentence. The lead words ("Go if you") go
  // in front, unless the person typed their own start ("Go if your team...").
  function tipSentence(key, text) {
    const line = String(text || '').trim();
    if (!line) return '';
    // "you want to learn" must not read "Go if you you want to learn".
    // "you're new" and "your team is big" already start the sentence the right way.
    const full = /^(go|skip) if\b/i.test(line) ? line
      : /^you(['\u2019]|r\b)/i.test(line) ? `${TEXT_FIELDS[key].lead.replace(/ you$/i, '')} ${line}`
      : `${TEXT_FIELDS[key].lead} ${line.replace(/^you\s+/i, '')}`;
    return /[.!?\u2026]$/.test(full) ? full : `${full}.`;
  }
  const roleWord = (code) => (option('role', code) || { one: '' }).one;

  // The short text for a list card.
  function cardLine(s) {
    if (!s.counted) return NONE_COUNTED;
    if (isEarly(s)) return `Early ratings. ${s.counted} so far.`;
    return `${s.attending} of ${s.counted} plan to attend the next one.${isSplit(s) ? ' Opinion is split.' : ''}`;
  }

  const api = {
    PARTS, VIEWS, FIELDS, FIELD_ORDER, TEXT_FIELDS, TEXT_HELP, MAX_LINE, MIN_FOR_VERDICT, MIN_FOR_SPLIT,
    codes, labelOf, matchOption, summarise, isEarly, isSplit, wilsonLow, sortScore,
    bluntLine, headline, groupsLine, earlyNote, partLine, venueLine, answerRows, splitLines,
    ratingSentence, tipSentence, roleWord, cardLine, ranked, isValid, currentRatings, isCounted,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ConflabRating = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
