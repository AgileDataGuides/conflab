// Conflab "Add a conference" page. The site loads it with a <script> tag and
// app.js calls window.ConflabAdd.render(...) for the #/new page.
//
// The page checks the answers, then opens the "Add a conference" GitHub issue
// form with the answers filled in. The robot (scripts/ingest-conference.mjs)
// runs the real checks. The rules here are the same, so a person sees a problem
// before GitHub opens. Keep the two the same.
//
// All text goes in through the h() helper (textContent), never innerHTML.
(function (root) {
  'use strict';

  const FORMATS = ['In person', 'Online', 'In person and online']; // Keep FORMATS in scripts/lib/submitted.mjs the same.
  const MIN_NAME = 3;
  const MAX_NAME = 100;
  const MAX_PLACE = 80;
  const MAX_ORGANISER = 80;
  const MAX_URL = 200; // Counts the link after encoding. Keep MAX_URL in scripts/lib/submitted.mjs the same.
  const FIRST_DATE = '2019-01-01';
  const YEARS_AHEAD = 3;
  const MAX_EVENT_DAYS = 14;
  const MAX_LOOK_ALIKES = 5;

  // Words that many conference names share. They do not help to find a look-alike.
  const COMMON = new Set('the of and for on in at a an conference conf summit data day days international annual meeting community world global user users group with by'.split(' '));
  const words = (text) =>
    String(text || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !COMMON.has(w) && !/^\d+$/.test(w));
  const squash = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

  // Conferences in the list that look like the typed name. Best match first.
  function lookAlikes(typed, conferences) {
    typed = String(typed || '').slice(0, MAX_NAME * 2); // a length cap before any regex runs
    const typedWords = words(typed);
    const typedSquash = squash(typed);
    if (typedSquash.length < 3) return [];
    const scored = [];
    for (const c of conferences) {
      const nameSquash = squash(c.name);
      const nameWords = new Set([...words(c.name), ...words(c.event_name)]);
      let score = typedWords.filter((w) => nameWords.has(w)).length;
      if (nameSquash.includes(typedSquash) || (nameSquash.length >= 4 && typedSquash.includes(nameSquash))) score += 3;
      if (score) scored.push([score, c]);
    }
    // A strong match (2 shared words, or one name inside the other) hides the weak ones.
    const strong = scored.filter(([score]) => score >= 2);
    return (strong.length ? strong : scored).sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name)).slice(0, MAX_LOOK_ALIKES).map(([, c]) => c);
  }

  const isDate = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
  };
  const lastDate = (today) => `${Number(today.slice(0, 4)) + YEARS_AHEAD}${today.slice(4)}`;

  function websiteOk(value) {
    if (!value || value.length > MAX_URL || /\s/.test(value)) return false;
    let url;
    try {
      url = new URL(value);
    } catch {
      return false;
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
    // Encoding can make the stored link longer than the typed text.
    if (url.href.length > MAX_URL || url.href.includes('`')) return false;
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(url.hostname) && !/^[\d.]+$/.test(url.hostname);
  }

  // True when one word mixes Latin letters with Cyrillic or Greek letters.
  // Such a word can look the same as a name that is already in the list.
  const mixesScripts = (text) => text.split(/[^\p{L}\p{N}]+/u).some((word) => /\p{Script=Latin}/u.test(word) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(word));

  // The name as the robot stores it: no odd symbols, no year. Keep cleanName in
  // scripts/ingest-conference.mjs the same, so the page and the robot agree.
  const bareName = (text) =>
    String(text || '')
      .slice(0, MAX_NAME * 2)
      .replace(/[^\p{L}\p{N} .,:&+'()-]/gu, ' ')
      .replace(/\b20\d\d\b/g, ' ')
      .replace(/(^|\s)'\d\d\b/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .replace(/^[\s\-:,.]+|[\s\-:,]+$/g, '')
      .trim();

  // Returns the first problem as a sentence, or '' when the answers are good.
  // `v` holds trimmed strings: name, website, location, start, end, format, organiser.
  // Every length check runs before the regex on the same text.
  function problem(v, today) {
    const name = bareName(v.name);
    if (name.length < MIN_NAME || name.length > MAX_NAME || !/\p{L}/u.test(name)) return `Type the conference name, ${MIN_NAME} to ${MAX_NAME} characters. Leave the year out.`;
    if (mixesScripts(v.name)) return 'A word in the name mixes letters from two alphabets. Type the name in one alphabet.';
    if (/\b(meet-?ups?|user ?groups?)\b/i.test(v.name)) return 'Conflab lists conferences. It does not list meetup series or user groups.';
    if (/[<>]/.test(v.name + v.location + v.organiser)) return 'Take the "<" and ">" characters out. The robot does not accept HTML.';
    if (!websiteOk(v.website)) return `Type the full website link. It must start with https:// and be ${MAX_URL} characters at most.`;
    if (!FORMATS.includes(v.format)) return 'Pick a format.';
    if (v.format !== 'Online' && (v.location.length < 2 || v.location.length > MAX_PLACE)) return 'Type the city and country, for example "Auckland, New Zealand".';
    if (!isDate(v.start) || v.start < FIRST_DATE || v.start > lastDate(today)) return `Pick the start date of the next event, or of the latest one. It must be from 2019 to ${lastDate(today).slice(0, 4)}.`;
    if (v.end && (!isDate(v.end) || v.end < v.start || (new Date(v.end) - new Date(v.start)) / 86400000 > MAX_EVENT_DAYS)) return `The end date must be on or after the start date, and at most ${MAX_EVENT_DAYS} days after it.`;
    return '';
  }

  // The link that opens the GitHub issue form with the answers filled in.
  // The keys are the field ids in .github/ISSUE_TEMPLATE/suggest-a-conference.yml.
  function issueUrl(cfg, v) {
    const p = new URLSearchParams({
      template: cfg.conferenceTemplate || 'suggest-a-conference.yml',
      title: `Add conference: ${v.name}`,
      name: v.name,
      website: v.website,
      location: v.format === 'Online' ? 'Online' : v.location,
      start: v.start,
    });
    if (v.end && v.end !== v.start) p.set('end', v.end);
    p.set('format', v.format);
    if (v.organiser) p.set('organiser', v.organiser.slice(0, MAX_ORGANISER));
    return `https://github.com/${cfg.repo}/issues/new?${p}`;
  }

  // Draws the page. `h` is the DOM helper from app.js.
  function render({ h, app, cfg, conferences }) {
    const today = new Date().toISOString().slice(0, 10);
    const error = h('p', { class: 'form-error', role: 'alert' });
    const matches = h('div', { class: 'look-alikes', 'aria-live': 'polite' });
    const place = h('input', { type: 'text', name: 'location', maxlength: MAX_PLACE, placeholder: 'Auckland, New Zealand', autocomplete: 'off' });

    function drawMatches(typed) {
      const found = lookAlikes(typed, conferences);
      matches.replaceChildren(
        ...(found.length
          ? [
              h('p', { class: 'look-alikes-title' }, 'Is it one of these? They are already in the list.'),
              h('ul', {}, found.map((c) => h('li', {}, h('a', { href: `#/c/${c.slug}` }, c.name), c.location ? ` · ${c.location}` : ''))),
            ]
          : []),
      );
    }

    function done(v) {
      page.replaceChildren(
        h('h1', {}, 'One more step on GitHub'),
        h('p', {}, 'GitHub opened in a new tab with your answers filled in.'),
        h(
          'ol',
          {},
          h('li', {}, 'Sign in to GitHub if it asks, then press the green "Create" button.'),
          h('li', {}, 'A robot checks the entry within a few minutes and replies on the GitHub page.'),
          h('li', {}, 'A maintainer approves it. The conference then shows in the list, and you can rate it.'),
        ),
        h('p', {}, 'GitHub sends you an email when the robot or the maintainer replies.'),
        h('p', {}, h('a', { class: 'primary', href: issueUrl(cfg, v), target: '_blank', rel: 'noopener' }, 'Open GitHub again'), ' ', h('a', { href: '#/' }, 'Back to all conferences')),
      );
      root.scrollTo(0, 0);
    }

    const form = h(
      'form',
      {
        class: 'rate-form add-form',
        novalidate: true,
        onsubmit: (e) => {
          e.preventDefault();
          const d = new FormData(form);
          const v = {};
          for (const key of ['name', 'website', 'location', 'start', 'end', 'format', 'organiser']) v[key] = String(d.get(key) || '').trim();
          const found = problem(v, today);
          error.textContent = found;
          if (found) return;
          root.open(issueUrl(cfg, v), '_blank', 'noopener');
          done(v);
        },
      },
      h('p', { class: 'form-note' }, 'You add a conference with your GitHub account, so your name shows on its page. Fill this in, then press the green button on the GitHub page that opens.'),
      h('label', {}, 'Conference name', h('input', { type: 'text', name: 'name', maxlength: MAX_NAME, placeholder: 'Leave the year out', autocomplete: 'off', oninput: (e) => drawMatches(e.target.value) })),
      matches,
      h('label', {}, 'Website', h('input', { type: 'text', name: 'website', inputmode: 'url', maxlength: MAX_URL, placeholder: 'https://', autocomplete: 'off' })),
      h(
        'label',
        {},
        'Format',
        h(
          'select',
          {
            name: 'format',
            onchange: (e) => {
              const online = e.target.value === 'Online';
              place.disabled = online;
              place.placeholder = online ? 'Online' : 'Auckland, New Zealand';
            },
          },
          FORMATS.map((x) => h('option', { value: x }, x)),
        ),
      ),
      h('label', {}, 'City and country', place),
      h(
        'div',
        { class: 'add-dates' },
        h('label', {}, 'Start date', h('input', { type: 'date', name: 'start', min: FIRST_DATE, max: lastDate(today) })),
        h('label', {}, 'End date (optional)', h('input', { type: 'date', name: 'end', min: FIRST_DATE })),
      ),
      h('p', { class: 'form-note' }, 'Use the dates of the next event. If no date is set yet, use the latest event.'),
      h('label', {}, 'Organiser (optional)', h('input', { type: 'text', name: 'organiser', maxlength: MAX_ORGANISER, placeholder: 'The company or group that runs it', autocomplete: 'off' })),
      error,
      h('button', { type: 'submit', class: 'primary' }, 'Continue on GitHub'),
    );

    const page = h(
      'section',
      { class: 'rate-page add-page' },
      h('h1', {}, 'Add a conference'),
      h('p', {}, 'Is a data conference missing from the list? Add it here, so people can rate it. Conflab lists conferences. It does not list meetup series or user groups.'),
      form,
    );
    root.document.title = 'Add a conference · Conflab';
    app.replaceChildren(h('p', { class: 'back' }, h('a', { href: '#/' }, '← All conferences')), page);
    root.scrollTo(0, 0);
  }

  root.ConflabAdd = { render, lookAlikes, problem, issueUrl, FORMATS };
})(window);
