// Conflab. A static page: it reads two JSON files and draws the list.
// All text from data files goes in through textContent, never innerHTML.
(function () {
  'use strict';

  const cfg = window.CONFLAB_CONFIG;
  const R = window.ConflabRating; // The questions, the counting and the page sentences (rating-logic.js).
  const app = document.getElementById('app');
  const state = {
    conferences: [],
    ratings: {},
    meta: {},
    filters: { q: '', region: '', upcoming: false, ratedOnly: false, circleOnly: false, sort: 'rating', from: 'everyone' },
    circle: [],
  };

  // h('div', {class: 'x'}, child, 'text') builds a DOM node. Strings become text nodes.
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v == null) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
    for (const child of children.flat(Infinity)) {
      if (child == null || child === false) continue;
      el.append(child.nodeType ? child : document.createTextNode(String(child)));
    }
    return el;
  }

  const isHttps = (url) => /^https:\/\//.test(url || '');
  const today = new Date().toISOString().slice(0, 10);
  const isUpcoming = (c) => Boolean(c.event_start) && (c.event_end || c.event_start) >= today;

  function ratingFor(slug) {
    return Object.hasOwn(state.ratings, slug) ? state.ratings[slug] : null;
  }

  // ---------- your circle ----------
  // Your circle is the list of people whose opinion you trust. It is a list of
  // GitHub names stored in this browser only (localStorage). Profile pictures load from GitHub.

  const CIRCLE_KEY = 'conflab.circle';
  const ME_KEY = 'conflab.me';
  const lower = (text) => String(text).toLowerCase();

  // Takes "name", "@name" or a github.com profile link. Returns the name, or '' when it is not a GitHub name.
  function cleanUser(text) {
    if (String(text || '').length > 100) return ''; // A very long link is not a name. It also keeps the check below fast.
    const name = String(text || '').trim().replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/^@/, '').replace(/\/+$/, '');
    return /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(name) ? name : '';
  }
  function stored(key) {
    try {
      return localStorage.getItem(key) || '';
    } catch {
      return ''; // Storage is blocked. The circle then lasts until the page closes.
    }
  }
  function store(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Storage is blocked. Nothing to do.
    }
  }
  function loadCircle() {
    try {
      const list = JSON.parse(stored(CIRCLE_KEY) || '[]');
      const seen = new Set();
      return (Array.isArray(list) ? list : []).map(cleanUser).filter((u) => u && !seen.has(lower(u)) && seen.add(lower(u)));
    } catch {
      return [];
    }
  }
  const inCircle = (user) => state.circle.some((u) => lower(u) === lower(user));
  function addToCircle(user) {
    const name = cleanUser(user);
    if (!name) return false;
    if (!inCircle(name)) {
      state.circle = [...state.circle, name];
      store(CIRCLE_KEY, JSON.stringify(state.circle));
    }
    return true;
  }
  function removeFromCircle(user) {
    state.circle = state.circle.filter((u) => lower(u) !== lower(user));
    store(CIRCLE_KEY, JSON.stringify(state.circle));
  }
  // The ratings of one conference that come from people in your circle.
  function circleRatings(slug) {
    const r = ratingFor(slug);
    if (!r || !state.circle.length) return [];
    const names = new Set(state.circle.map(lower));
    return (r.ratings || []).filter((x) => names.has(lower(x.user)));
  }
  const circleLine = (n) => `${n} ${n === 1 ? 'person' : 'people'} in your circle rated this`;
  const avatar = (user, size) => h('img', { class: 'avatar', src: `https://github.com/${encodeURIComponent(user)}.png?size=${size * 2}`, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', width: size, height: size });

  // The short result on a list card and at the top of a conference page.
  // Counts and words only. No score and no stars.
  function ratingSummary(r) {
    if (!r) return h('div', { class: 'rating none' }, 'Not rated yet');
    const blunt = R.bluntLine(r);
    return h('div', { class: 'rating' }, h('strong', {}, R.cardLine(r)), blunt ? h('span', { class: 'rating-blunt' }, blunt) : null);
  }

  // ---------- list view ----------

  function filtered() {
    const f = state.filters;
    const q = f.q.trim().toLowerCase();
    const rows = state.conferences.filter((c) => {
      if (f.region && c.region !== f.region) return false;
      if (f.upcoming && !isUpcoming(c)) return false;
      if (f.ratedOnly && !ratingFor(c.slug)?.counted) return false; // Counted ratings only.
      if (f.circleOnly && !circleRatings(c.slug).length) return false;
      if (q) {
        const hay = [c.name, c.event_name, c.location, c.region, c.organizer, c.category, ...(c.topics || [])].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const byName = (a, b) => a.name.localeCompare(b.name);
    const sorters = {
      rating: (a, b) => {
        const ra = ratingFor(a.slug), rb = ratingFor(b.slug);
        // The order comes from the hidden weights. The number is never shown.
        return R.sortScore(rb) - R.sortScore(ra) || (rb ? rb.counted : 0) - (ra ? ra.counted : 0) || byName(a, b);
      },
      // Counted ratings only, so a rating from an organiser does not move a conference up.
      count: (a, b) => (ratingFor(b.slug)?.counted || 0) - (ratingFor(a.slug)?.counted || 0) || byName(a, b),
      date: (a, b) => {
        const da = isUpcoming(a) ? a.event_start : '9999';
        const db = isUpcoming(b) ? b.event_start : '9999';
        return da.localeCompare(db) || byName(a, b);
      },
      name: byName,
    };
    return rows.sort(sorters[f.sort] || byName);
  }

  function card(c) {
    const r = ratingFor(c.slug);
    const mine = circleRatings(c.slug).length;
    return h(
      'a',
      { class: 'card', href: `#/c/${c.slug}` },
      h('div', { class: 'card-head' }, h('span', { class: 'chip' }, c.region), isUpcoming(c) ? h('span', { class: 'chip chip-next' }, 'Upcoming') : null),
      h('h2', {}, c.name),
      h('p', { class: 'card-meta' }, [c.event_dates_text, c.location].filter(Boolean).join(' · ')),
      ratingSummary(r),
      mine ? h('span', { class: 'circle-line' }, circleLine(mine)) : null,
    );
  }

  function renderList() {
    const f = state.filters;
    const regions = [...new Set(state.conferences.map((c) => c.region))].sort();

    const results = h('div', { class: 'grid' });
    const count = h('p', { class: 'count' });
    function draw() {
      const rows = filtered();
      count.textContent = `${rows.length} of ${state.conferences.length} conferences`;
      results.replaceChildren(...(rows.length ? rows.map(card) : [h('p', { class: 'empty' }, 'No conferences match. Clear a filter and try again. Is the conference missing from the list? ', h('a', { href: '#/new' }, 'Add a conference'), '.')]));
    }
    const select = (key, label, options) =>
      h(
        'label',
        { class: 'field' },
        h('span', {}, label),
        h(
          'select',
          { onchange: (e) => { f[key] = e.target.value; draw(); } },
          options.map(([value, text]) => h('option', { value, selected: f[key] === value }, text)),
        ),
      );
    const check = (key, label) =>
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f[key], onchange: (e) => { f[key] = e.target.checked; draw(); } }), label);

    const totalRatings = Object.values(state.ratings).reduce((a, r) => a + r.count, 0);
    app.replaceChildren(
      h(
        'section',
        { class: 'hero' },
        h('h1', {}, 'Which data conference should you go to?'),
        h('p', {}, 'People who went rate each conference. You read the ratings and pick the one that is worth your time and money.'),
        h('p', { class: 'hero-stats' }, `${state.conferences.length} conferences · ${totalRatings} rating${totalRatings === 1 ? '' : 's'} so far`),
      ),
      h(
        'section',
        { class: 'filters' },
        h(
          'label',
          { class: 'field grow' },
          h('span', {}, 'Search'),
          h('input', { type: 'search', placeholder: 'Name, city, organiser or topic', value: f.q, oninput: (e) => { f.q = e.target.value; draw(); } }),
        ),
        select('region', 'Region', [['', 'All regions'], ...regions.map((r) => [r, r])]),
        select('sort', 'Sort by', [['rating', 'Best rated'], ['count', 'Most rated'], ['date', 'Next event date'], ['name', 'Name']]),
        check('upcoming', 'Upcoming only'),
        check('ratedOnly', 'Rated only'),
        check('circleOnly', 'Rated by my circle'),
      ),
      h('div', { class: 'count-row' }, count, h('a', { class: 'add-link', href: '#/new' }, '+ Add a conference')),
      results,
    );
    draw();
  }

  // ---------- detail view ----------

  // One row of a count chart: the label, a bar and the count.
  function countBar(label, n, total) {
    return h(
      'div',
      { class: 'bar' },
      h('span', { class: 'bar-label' }, label),
      h('span', { class: 'bar-track' }, h('span', { class: 'bar-fill', style: `width:${total ? (n / total) * 100 : 0}%` })),
      h('span', { class: 'bar-value' }, String(n)),
    );
  }
  // `line` is the same counts as one sentence, for a screen reader.
  function countChart(title, line, counts, total) {
    return h('div', { class: 'chart', role: 'group', 'aria-label': line }, h('h3', {}, title), R.ranked(counts).map((p) => countBar(p.label, p.n, total)));
  }

  // One rating: the name, how the person went, and their answers as a sentence.
  // `current` is the set of ratings that are each person's newest year.
  function reviewItem(r, redraw, current) {
    const isIn = inCircle(r.user);
    const why = r.role === 'organiser' ? ' Shown, not counted.' : !R.isValid(r) ? ' This rating has an answer the site does not know. Shown, not counted.' : !current.has(r) ? ' This person rated a later year. Shown, not counted.' : '';
    const canAdd = Boolean(cleanUser(r.user));
    const tips = [R.tipSentence('go_if', r.go_if), R.tipSentence('skip_if', r.skip_if)].filter(Boolean).join(' ');
    return h(
      'li',
      { class: 'review' },
      h(
        'div',
        { class: 'review-head' },
        avatar(r.user, 32),
        h(
          'p',
          { class: 'review-answer' },
          h('a', { href: `https://github.com/${encodeURIComponent(r.user)}`, rel: 'noopener nofollow' }, r.user),
          ` (${R.roleWord(r.role)}): ${R.ratingSentence(r)}`,
        ),
      ),
      h('p', { class: 'review-meta' }, `Went in ${r.year}. ${R.FIELDS.venue.label}: ${R.labelOf('venue', r.venue)}.`, why),
      tips ? h('p', { class: 'review-tips' }, tips) : null,
      canAdd
        ? h(
            'button',
            {
              type: 'button',
              class: `circle-btn${isIn ? ' on' : ''}`,
              'aria-pressed': String(isIn),
              title: isIn ? 'Press to remove from your circle' : 'See this person\'s ratings first',
              onclick: () => { if (isIn) removeFromCircle(r.user); else addToCircle(r.user); redraw(); },
            },
            isIn ? 'In your circle ✓' : 'Add to your circle',
          )
        : null,
    );
  }

  // One tap question: a row of answers. Each answer is a radio button drawn as a button.
  function question(key, onchange) {
    const field = R.FIELDS[key];
    return h(
      'fieldset',
      { class: 'question' },
      h('legend', {}, field.label),
      h('p', { class: 'help' }, field.help),
      h('div', { class: 'options' }, field.options.map((o) => h('label', { class: 'option' }, h('input', { type: 'radio', name: key, value: o.code, onchange }), h('span', {}, o.label)))),
    );
  }

  // The rating form. It shows no result while a person rates.
  function rateForm(c) {
    const thisYear = new Date().getUTCFullYear(); // UTC, the same as the robot's check
    const years = [];
    for (let y = thisYear; y >= cfg.firstRatingYear; y--) years.push(y);
    const error = h('p', { class: 'form-error', role: 'alert' });
    const done = h('p', { class: 'form-done', role: 'status' });

    // The weakest part cannot be the best part. The form greys out that answer.
    function greyOut() {
      const best = new FormData(form).get('best');
      for (const input of form.querySelectorAll('input[name="weakest"]')) {
        input.disabled = input.value === best;
        if (input.disabled) input.checked = false;
      }
    }
    const textLine = (key, placeholder) =>
      h('label', {}, `${R.TEXT_FIELDS[key].label} (optional)`, h('input', { type: 'text', name: key, maxlength: R.MAX_LINE, placeholder, autocomplete: 'off' }));

    const form = h(
      'form',
      {
        class: 'rate-form',
        onsubmit: (e) => {
          e.preventDefault();
          greyOut(); // A browser can restore the answers with no change event. Check again here.
          const d = new FormData(form);
          done.replaceChildren();
          const missing = R.FIELD_ORDER.filter((key) => !d.get(key));
          if (missing.length) {
            error.textContent = `Answer every question first. Still to answer: ${missing.map((key) => `"${R.FIELDS[key].label}"`).join(', ')}.`;
            return;
          }
          error.textContent = '';
          // The site sends the answer words, so the person can check them on GitHub.
          const p = new URLSearchParams({ template: cfg.issueTemplate, title: `Rating: ${c.name} (${d.get('year')})`, conference: c.slug, year: d.get('year') });
          for (const key of R.FIELD_ORDER) p.set(key, R.labelOf(key, d.get(key)));
          for (const key of Object.keys(R.TEXT_FIELDS)) {
            if (d.get(key).trim()) p.set(key, d.get(key).trim());
          }
          const url = `https://github.com/${cfg.repo}/issues/new?${p}`;
          window.open(url, '_blank', 'noopener');
          // The page cannot tell if the browser blocked the new tab, so it also gives the link.
          done.replaceChildren(
            'GitHub opens in a new tab. Press the green "Create" button there. Your rating shows on the site within a few minutes. No new tab? ',
            h('a', { href: url, target: '_blank', rel: 'noopener' }, 'Open the GitHub page'),
            '.',
          );
        },
      },
      h('p', { class: 'form-note' }, 'You rate with your GitHub account, so your name shows next to your rating. Answer the 6 questions, then press the green button on the GitHub page that opens.'),
      h('label', { class: 'year' }, 'Year you attended', h('select', { name: 'year' }, years.map((y) => h('option', { value: y }, String(y))))),
      question('plan'),
      question('best', () => greyOut()),
      question('weakest'),
      question('let_down'),
      question('role'),
      question('venue'),
      h('fieldset', { class: 'question' }, h('legend', {}, 'Go if / Skip if'), h('p', { class: 'help' }, R.TEXT_HELP), textLine('go_if', 'want to meet vendors'), textLine('skip_if', 'want to learn')),
      error,
      h('button', { type: 'submit', class: 'primary' }, 'Continue on GitHub'),
      done,
    );
    return form;
  }

  // The ratings of one conference. People in your circle show first.
  // The section redraws itself when you change the filter or your circle.
  function reviewsSection(slug) {
    const section = h('section', { class: 'reviews' });
    function draw() {
      const r = ratingFor(slug);
      if (!r) {
        section.replaceChildren(h('h2', {}, 'No ratings yet'), h('p', {}, 'Did you go? Be the first to rate it.'));
        return;
      }
      const mine = circleRatings(slug);
      const from = state.filters.from;
      const rows = from === 'circle' ? mine : [...mine, ...r.ratings.filter((x) => !mine.includes(x))];
      const tab = (value, label) =>
        h('button', { type: 'button', class: 'seg', 'aria-pressed': String(from === value), onclick: () => { state.filters.from = value; draw(); } }, label);
      const early = R.isEarly(r);
      const blunt = R.bluntLine(r);
      const groups = R.splitLines(r);
      const note = R.earlyNote(r);
      const venue = R.venueLine(r);
      const organisers = r.roles.organiser;
      const current = R.currentRatings(r.ratings);
      // replaceChildren draws a null as the word "null", so the empty rows are dropped first.
      section.replaceChildren(...[
        h('h2', {}, R.headline(r)),
        early ? null : h('p', { class: 'groups' }, R.groupsLine(r)),
        blunt ? h('p', { class: 'blunt' }, blunt) : null,
        early ? null : h('div', { class: 'charts' }, countChart('Best at', R.bestLine(r), r.best, r.counted), countChart('Weakest part', R.weakestLine(r), r.weakest, r.counted)),
        early ? null : h('p', { class: 'fact-line' }, R.letDownLine(r)),
        venue ? h('p', { class: 'fact-line' }, venue) : null,
        groups.length ? h('div', { class: 'split' }, groups.map((text) => h('p', {}, text))) : null,
        early && note ? h('p', { class: 'fact-line' }, note) : null,
        !early && organisers ? h('p', { class: 'fact-line' }, `${organisers} more ${organisers === 1 ? 'rating is' : 'ratings are'} from an organiser or volunteer. We show ${organisers === 1 ? 'it' : 'them'} below and do not count ${organisers === 1 ? 'it' : 'them'}.`) : null,
        !early && r.older ? h('p', { class: 'fact-line' }, `${r.older} older ${r.older === 1 ? 'rating is' : 'ratings are'} from a person who rated a later year. We show ${r.older === 1 ? 'it' : 'them'} below and do not count ${r.older === 1 ? 'it' : 'them'}.`) : null,
        early ? h('p', { class: 'fact-line' }, 'Were you there? ', h('a', { href: `#/rate/${slug}` }, 'Add your rating'), '.') : null,
        h('h3', { class: 'list-title' }, `${r.count === 1 ? 'The 1 rating' : `All ${r.count} ratings`}`),
        mine.length ? h('p', { class: 'circle-line' }, circleLine(mine.length)) : null,
        h('div', { class: 'seg-group', role: 'group', 'aria-label': 'Show ratings from' }, h('span', {}, 'Show ratings from:'), tab('everyone', 'Everyone'), tab('circle', 'My circle')),
        rows.length
          ? h('ul', { class: 'review-list' }, rows.map((x) => reviewItem(x, draw, current)))
          : h('p', { class: 'circle-empty' }, 'No one in your circle rated this yet. ', h('a', { href: '#/circle' }, 'Invite someone whose opinion you trust'), '.'),
      ].filter(Boolean));
    }
    draw();
    return section;
  }

  function renderDetail(slug) {
    const c = state.conferences.find((x) => x.slug === slug);
    if (!c) {
      app.replaceChildren(h('p', { class: 'empty' }, 'That conference is not in the list. ', h('a', { href: '#/' }, 'Back to all conferences')));
      return;
    }
    const r = ratingFor(slug);
    const facts = [
      [isUpcoming(c) ? 'Next event' : 'Latest event', [c.event_name, c.event_dates_text].filter(Boolean).join(' · ')],
      ['Where', c.location],
      ['Region', c.region],
      ['Format', c.format],
      ['Workshops', c.has_precon ? 'Has pre-conference workshops' : ''],
      ['Organiser', c.organizer],
      ['Added by', c.added_by], // a conference that a person submitted
      ['Type', c.category],
      ['Topics', (c.topics || []).join(', ')],
      ['Status', c.status_note ? c.status_note.charAt(0).toUpperCase() + c.status_note.slice(1) : ''],
    ].filter(([, v]) => v);

    document.title = `${c.name}: ratings · Conflab`;
    app.replaceChildren(
      h('p', { class: 'back' }, h('a', { href: '#/' }, '← All conferences')),
      h(
        'section',
        { class: 'detail-head' },
        h('span', { class: 'chip' }, c.region),
        h('h1', {}, c.name),
        h('div', { class: 'detail-rating' }, ratingSummary(r)),
        h('dl', { class: 'facts' }, facts.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
        h(
          'p',
          { class: 'source' },
          isHttps(c.event_url) ? h('a', { href: c.event_url, rel: 'noopener nofollow' }, 'Event page →') : null,
          isHttps(c.source_url) ? h('a', { href: c.source_url, rel: 'noopener' }, 'History, talks and sponsors on Data Conference Database →') : null,
        ),
      ),
      h(
        'div',
        { class: 'detail-body' },
        reviewsSection(slug),
        h(
          'aside',
          { class: 'rate-cta' },
          h('h2', {}, 'Were you there?'),
          h('p', {}, 'Rate it in 6 taps. Your answers help the next person choose.'),
          h('a', { class: 'primary', href: `#/rate/${c.slug}` }, 'Rate this conference'),
        ),
      ),
    );
    window.scrollTo(0, 0);
  }

  // The rating page. It shows the form and no result. The conference page, which
  // holds the button to here, does show the result.
  function renderRate(slug) {
    const c = state.conferences.find((x) => x.slug === slug);
    if (!c) {
      app.replaceChildren(h('p', { class: 'empty' }, 'That conference is not in the list. ', h('a', { href: '#/' }, 'Back to all conferences')));
      return;
    }
    document.title = `Rate ${c.name} · Conflab`;
    app.replaceChildren(
      h('p', { class: 'back' }, h('a', { href: `#/c/${c.slug}` }, `← Back to ${c.name}`)),
      h('section', { class: 'rate-page' }, h('h1', {}, `Rate ${c.name}`), rateForm(c)),
    );
    window.scrollTo(0, 0);
  }

  // ---------- circle views ----------

  function renderCircle() {
    document.title = 'Your circle · Conflab';
    const list = h('div', {});
    const error = h('p', { class: 'form-error', role: 'alert' });
    const nameInput = h('input', { type: 'text', name: 'user', placeholder: 'GitHub name, for example octocat', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-label': 'GitHub name' });

    // How many conferences each person rated, so you can see who has ratings to read.
    // No prototype, so a GitHub name such as "constructor" is a plain key.
    // One person can rate a conference for more than one year. Count each conference once.
    const rated = Object.create(null);
    for (const r of Object.values(state.ratings)) for (const user of new Set((r.ratings || []).map((x) => lower(x.user)))) rated[user] = (rated[user] || 0) + 1;

    function draw() {
      if (!state.circle.length) {
        list.replaceChildren(h('p', { class: 'circle-empty' }, 'Your circle is empty. Add one person whose opinion you trust. Their ratings then show first.'));
        return;
      }
      list.replaceChildren(
        h('p', { class: 'count' }, `${state.circle.length} ${state.circle.length === 1 ? 'person' : 'people'} in your circle`),
        h(
          'ul',
          { class: 'people' },
          state.circle.map((user) => {
            const n = rated[lower(user)] || 0;
            return h(
              'li',
              { class: 'person' },
              avatar(user, 40),
              h('div', {}, h('a', { href: `https://github.com/${encodeURIComponent(user)}`, rel: 'noopener nofollow' }, user), h('span', { class: 'review-meta' }, n ? ` · rated ${n} conference${n === 1 ? '' : 's'}` : ' · no ratings yet')),
              h('button', { type: 'button', class: 'circle-btn', onclick: () => { removeFromCircle(user); draw(); } }, 'Remove'),
            );
          }),
        ),
      );
    }

    const addForm = h(
      'form',
      {
        class: 'circle-add',
        onsubmit: (e) => {
          e.preventDefault();
          if (!addToCircle(nameInput.value)) {
            error.textContent = 'That is not a GitHub name. Type the name or paste the link to the GitHub profile.';
            return;
          }
          error.textContent = '';
          nameInput.value = '';
          draw();
        },
      },
      nameInput,
      h('button', { type: 'submit', class: 'primary' }, 'Add to your circle'),
    );

    // The invite link. It opens this site and asks the other person to add you.
    const me = h('input', { type: 'text', value: cleanUser(stored(ME_KEY)), placeholder: 'Your GitHub name', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-label': 'Your GitHub name' });
    const link = h('input', { type: 'text', readonly: true, 'aria-label': 'Your invite link', onfocus: (e) => e.target.select() });
    const copied = h('span', { class: 'review-meta', role: 'status' });
    const copy = h('button', { type: 'button', class: 'primary', onclick: async () => {
      try {
        await navigator.clipboard.writeText(link.value);
        copied.textContent = 'Copied.';
      } catch {
        link.select();
        copied.textContent = 'Press Ctrl+C or Cmd+C to copy.';
      }
    } }, 'Copy invite link');
    function drawInvite() {
      const name = cleanUser(me.value);
      if (name) store(ME_KEY, name);
      link.value = name ? `${location.origin}${location.pathname}#/add/${encodeURIComponent(name)}` : '';
      copy.disabled = !name;
      copied.textContent = '';
    }
    me.addEventListener('input', drawInvite);

    app.replaceChildren(
      h(
        'section',
        { class: 'prose circle-page' },
        h('h1', {}, 'Your circle'),
        h('p', {}, 'The people whose conference opinions you trust. You see their ratings first.'),
        h('p', { class: 'form-note' }, 'Your circle is stored in this browser only, and profile pictures load from GitHub. The people in it do not need to accept.'),
        addForm,
        error,
        list,
        h('h2', {}, 'Invite someone whose opinion you trust'),
        h('p', {}, 'Send them your invite link. They open it, add you to their circle, and rate a conference they went to. Then add them to your circle.'),
        h('div', { class: 'circle-add' }, me, copy),
        link,
        copied,
      ),
    );
    drawInvite();
    draw();
    window.scrollTo(0, 0);
  }

  // The page an invite link or a scan opens. It asks first. A link never adds a person on its own.
  function renderAdd(text) {
    const user = cleanUser(text);
    if (!user) {
      app.replaceChildren(h('p', { class: 'empty' }, 'That invite link is broken. ', h('a', { href: '#/circle' }, 'Open your circle')));
      return;
    }
    document.title = `Add ${user} to your circle · Conflab`;
    const box = h('section', { class: 'prose circle-page' });
    function draw() {
      const isIn = inCircle(user);
      box.replaceChildren(
        h('div', { class: 'person person-big' }, avatar(user, 64), h('div', {}, h('h1', {}, isIn ? `${user} is in your circle.` : `Add ${user} to your circle?`), h('a', { href: `https://github.com/${encodeURIComponent(user)}`, rel: 'noopener nofollow' }, 'GitHub profile'))),
        isIn
          ? h('p', {}, `You now see ratings from ${user} first. Rate a conference you went to, so ${user} can read your opinion too.`)
          : h('p', {}, `Your circle is the people whose conference opinions you trust. You see their ratings first. ${user} does not need to accept.`),
        h(
          'p',
          { class: 'circle-add' },
          isIn ? h('a', { class: 'primary', href: '#/' }, 'Find a conference to rate') : h('button', { type: 'button', class: 'primary', onclick: () => { addToCircle(user); draw(); } }, 'Add to your circle'),
          h('a', { href: '#/circle' }, isIn ? 'Open your circle' : 'Not now'),
        ),
      );
    }
    draw();
    app.replaceChildren(box);
    window.scrollTo(0, 0);
  }

  function renderAbout() {
    document.title = 'How it works · Conflab';
    const repoUrl = `https://github.com/${cfg.repo}`;
    app.replaceChildren(
      h(
        'section',
        { class: 'prose' },
        h('h1', {}, 'How it works'),
        h('p', {}, 'This app has one job. It helps you choose a data conference by showing you what the people who went say about it.'),
        h('h2', {}, 'How to rate'),
        h('ol', {}, h('li', {}, 'Open a conference and press "Rate this conference".'), h('li', {}, 'Answer the 6 questions. Each one is one tap.'), h('li', {}, 'Press "Continue on GitHub". GitHub opens with your answers filled in.'), h('li', {}, 'Sign in to GitHub if it asks, then press the green "Create" button.'), h('li', {}, 'A robot checks your rating and adds it to the site within a few minutes.')),
        h('h2', {}, 'The 6 questions'),
        h('p', {}, 'There are no stars and no scores from 1 to 5. Scores bunch at the top, so every conference ends near 4.2. You pick an answer in words.'),
        h('ol', {}, R.FIELD_ORDER.map((key) => h('li', {}, h('strong', {}, R.FIELDS[key].label), h('br'), R.FIELDS[key].options.map((o) => `"${o.label}"`).join(', ')))),
        h('p', {}, 'The weakest part must be different from the best part. You can also add two short lines: "Go if you..." and "Skip if you...".'),
        h('h2', {}, 'How we show the result'),
        h('p', {}, 'We show counts, for example "14 of 16 plan to attend the next one". We never show an average. A percentage hides how few people rated, so we do not show one.'),
        h('p', {}, 'We show the answer of attendees apart from the answer of speakers and sponsors. A rating from an organiser or volunteer is shown. It is not in these counts and it does not change the order of a list. When one person rates the same conference for more than one year, we count the newest year only.'),
        h('p', {}, `The app writes one blunt line from the counts, for example "Go for the networking. Skip the talks." A conference with fewer than ${R.MIN_FOR_VERDICT} ratings gets no blunt line. It shows "Early ratings" and each rating with the name of the person.`),
        h('p', {}, `"Opinion is split" shows when ${R.MIN_FOR_SPLIT} or more people rated and about half of them plan to attend the next one.`),
        h('p', {}, 'The rating form does not show the result while you rate.'),
        h('h2', {}, 'Why GitHub'),
        h('p', {}, 'A rating means more when a real person stands behind it. GitHub gives each rating a name without this app running a login system or a database. You can rate a conference once per year you attended. If you rate the same year again, your new rating replaces the old one.'),
        h('h2', {}, 'Your circle'),
        h('p', {}, 'A rating means more when you know the taste of the person who gave it. Add the people whose opinion you trust to ', h('a', { href: '#/circle' }, 'your circle'), '. You then see their ratings first. Your circle is stored in your browser only, and profile pictures load from GitHub. The people in it do not need to accept.'),
        h('h2', {}, 'Where the data lives'),
        h('p', {}, 'Every rating is a small file in a public GitHub repo. Anyone can read it, check it or reuse it. ', h('a', { href: repoUrl }, 'See the repo'), '.'),
        h('h2', {}, 'A conference is missing'),
        h('p', {}, h('a', { href: '#/new' }, 'Add a conference'), '. A robot checks the entry and a maintainer approves it. Conflab lists conferences. It does not list meetup series or user groups.'),
      ),
    );
    window.scrollTo(0, 0);
  }

  // ---------- routing and start ----------

  function route() {
    const hash = location.hash.replace(/^#\/?/, '');
    document.title = 'Conflab: ratings for data conferences';
    if (hash.startsWith('c/')) {
      let slug = '';
      try {
        slug = decodeURIComponent(hash.slice(2));
      } catch {
        // A broken link. renderDetail shows the "not in the list" message.
      }
      renderDetail(slug);
    }
    else if (hash.startsWith('rate/')) {
      let slug = '';
      try {
        slug = decodeURIComponent(hash.slice(5));
      } catch {
        // A broken link. renderRate shows the "not in the list" message.
      }
      renderRate(slug);
    }
    else if (hash === 'about') renderAbout();
    else if (hash === 'circle') renderCircle();
    else if (hash === 'new') window.ConflabAdd.render({ h, app, cfg, conferences: state.conferences }); // add-conference.js
    else if (hash.startsWith('add/')) {
      let user = '';
      try {
        user = decodeURIComponent(hash.slice(4));
      } catch {
        // A broken link. renderAdd shows the "broken link" message.
      }
      renderAdd(user);
    }
    else renderList();
  }

  // On the live site the ratings come straight from the repo, so a new rating
  // shows without waiting for the site to be rebuilt. On your own machine
  // (localhost) they come from the local file.
  async function loadRatings() {
    const empty = { conferences: {} };
    const urls = ['data/ratings.json'];
    if (!['localhost', '127.0.0.1', '[::1]', ''].includes(location.hostname)) urls.unshift(`https://raw.githubusercontent.com/${cfg.repo}/${cfg.branch}/data/ratings.json`);
    for (const url of urls) {
      try {
        const res = await fetch(url, { cache: 'no-cache' });
        if (res.ok) return await res.json();
      } catch {
        // Try the next place.
      }
    }
    return empty;
  }

  async function start() {
    document.getElementById('repo-link').href = `https://github.com/${cfg.repo}`;
    try {
      const [confs, ratings] = await Promise.all([
        fetch('data/conferences.json').then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }),
loadRatings(),
      ]);
      state.conferences = confs.conferences;
      state.meta = confs.meta || {};
      state.ratings = ratings.conferences || {};
      // A file with no counts gets them worked out here, from its list of ratings.
      for (const [slug, r] of Object.entries(state.ratings)) {
        if (typeof r.counted !== 'number' || typeof r.older !== 'number') state.ratings[slug] = { ...R.summarise(r.ratings || []), ratings: r.ratings || [] };
      }
      state.circle = loadCircle();
      const sources = (state.meta.sources || []).filter((s) => s.name && isHttps(s.url));
      if (sources.length) {
        const foot = document.getElementById('foot-source');
        foot.append('Conference list from ');
        sources.forEach((s, i) => foot.append(i ? ' and ' : '', h('a', { href: s.url, rel: 'noopener' }, s.name)));
        foot.append('.');
      }
      window.addEventListener('hashchange', route);
      route();
    } catch (err) {
      app.replaceChildren(h('p', { class: 'empty' }, 'The conference list did not load. Refresh the page to try again.'));
      console.error(err);
    }
  }

  start();
})();
