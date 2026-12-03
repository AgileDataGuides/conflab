// Untapped Conferences. A static page: it reads two JSON files and draws the list.
// All text from data files goes in through textContent, never innerHTML.
(function () {
  'use strict';

  const cfg = window.UC_CONFIG;
  const app = document.getElementById('app');
  const state = {
    conferences: [],
    ratings: {},
    meta: {},
    filters: { q: '', region: '', upcoming: false, ratedOnly: false, sort: 'rating' },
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

  function stars(value) {
    const wrap = h('span', { class: 'stars', role: 'img', 'aria-label': value ? `${value.toFixed(1)} out of 5` : 'Not rated yet' });
    const pct = value ? Math.max(0, Math.min(100, (value / 5) * 100)) : 0;
    wrap.append(h('span', { class: 'stars-bg' }, '★★★★★'), h('span', { class: 'stars-fg', style: `width:${pct}%` }, '★★★★★'));
    return wrap;
  }

  function ratingSummary(r) {
    if (!r) return h('span', { class: 'rating none' }, stars(0), h('span', { class: 'rating-text' }, 'Not rated yet'));
    return h(
      'span',
      { class: 'rating' },
      stars(r.overall),
      h('strong', {}, r.overall.toFixed(1)),
      h('span', { class: 'rating-text' }, `${r.count} rating${r.count === 1 ? '' : 's'}`),
    );
  }

  // ---------- list view ----------

  function filtered() {
    const f = state.filters;
    const q = f.q.trim().toLowerCase();
    const rows = state.conferences.filter((c) => {
      if (f.region && c.region !== f.region) return false;
      if (f.upcoming && !isUpcoming(c)) return false;
      if (f.ratedOnly && !ratingFor(c.slug)) return false;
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
        return (rb ? rb.overall : -1) - (ra ? ra.overall : -1) || (rb ? rb.count : 0) - (ra ? ra.count : 0) || byName(a, b);
      },
      count: (a, b) => (ratingFor(b.slug)?.count || 0) - (ratingFor(a.slug)?.count || 0) || byName(a, b),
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
    return h(
      'a',
      { class: 'card', href: `#/c/${c.slug}` },
      h('div', { class: 'card-head' }, h('span', { class: 'chip' }, c.region), isUpcoming(c) ? h('span', { class: 'chip chip-next' }, 'Upcoming') : null),
      h('h2', {}, c.name),
      h('p', { class: 'card-meta' }, [c.event_dates_text, c.location].filter(Boolean).join(' · ')),
      ratingSummary(r),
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
      results.replaceChildren(...(rows.length ? rows.map(card) : [h('p', { class: 'empty' }, 'No conferences match. Clear a filter and try again.')]));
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
      ),
      count,
      results,
    );
    draw();
  }

  // ---------- detail view ----------

  function bar(label, value) {
    return h(
      'div',
      { class: 'bar' },
      h('span', { class: 'bar-label' }, label),
      h('span', { class: 'bar-track' }, h('span', { class: 'bar-fill', style: `width:${value ? (value / 5) * 100 : 0}%` })),
      h('span', { class: 'bar-value' }, value ? value.toFixed(1) : 'No data'),
    );
  }

  function reviewItem(r) {
    const scores = [['Content', r.content], ['Networking', r.networking], ['Value', r.value]].filter(([, v]) => v);
    return h(
      'li',
      { class: 'review' },
      h(
        'div',
        { class: 'review-head' },
        h('img', { class: 'avatar', src: `https://github.com/${encodeURIComponent(r.user)}.png?size=64`, alt: '', loading: 'lazy', width: 32, height: 32 }),
        h('div', {}, h('a', { href: `https://github.com/${encodeURIComponent(r.user)}`, rel: 'noopener nofollow' }, r.user), h('span', { class: 'review-meta' }, ` · ${r.role} · went in ${r.year}`)),
        h('span', { class: 'review-score' }, stars(r.overall), h('strong', {}, String(r.overall))),
      ),
      scores.length ? h('p', { class: 'review-scores' }, scores.map(([k, v]) => `${k} ${v}/5`).join(' · ')) : null,
      r.best_for ? h('p', { class: 'review-best' }, h('strong', {}, 'Who should attend: '), r.best_for) : null,
      r.review ? h('p', { class: 'review-text' }, r.review) : null,
    );
  }

  function starPicker(name, required) {
    const input = h('input', { type: 'hidden', name, value: '' });
    const buttons = [1, 2, 3, 4, 5].map((n) =>
      h('button', { type: 'button', class: 'star-btn', 'aria-label': `${n} out of 5`, onclick: () => set(input.value === String(n) && !required ? 0 : n) }, '★'),
    );
    const hint = h('span', { class: 'star-hint' }, required ? 'Pick 1 to 5' : 'Optional');
    function set(n) {
      input.value = n ? String(n) : '';
      buttons.forEach((b, i) => b.classList.toggle('on', i < n));
      hint.textContent = n ? cfg.scoreWords[n] : required ? 'Pick 1 to 5' : 'Optional';
    }
    return h('span', { class: 'star-picker' }, input, buttons, hint);
  }

  function rateForm(c) {
    const thisYear = new Date().getUTCFullYear(); // UTC, the same as the robot's check
    const years = [];
    for (let y = thisYear; y >= cfg.firstRatingYear; y--) years.push(y);
    const error = h('p', { class: 'form-error', role: 'alert' });

    const form = h(
      'form',
      {
        class: 'rate-form',
        onsubmit: (e) => {
          e.preventDefault();
          const d = new FormData(form);
          if (!d.get('overall')) {
            error.textContent = 'Pick an overall rating from 1 to 5 first.';
            return;
          }
          error.textContent = '';
          const p = new URLSearchParams({ template: cfg.issueTemplate, title: `Rating: ${c.name} (${d.get('year')})`, conference: c.slug, year: d.get('year'), role: d.get('role') });
          for (const key of ['overall', 'content', 'networking', 'value']) {
            if (d.get(key)) p.set(key, d.get(key));
          }
          if (d.get('best_for').trim()) p.set('best_for', d.get('best_for').trim());
          if (d.get('review').trim()) p.set('review', d.get('review').trim());
          window.open(`https://github.com/${cfg.repo}/issues/new?${p}`, '_blank', 'noopener');
        },
      },
      h('h2', {}, 'Rate this conference'),
      h('p', { class: 'form-note' }, 'You rate with your GitHub account, so your name shows next to your rating. Fill this in, then press the green button on the GitHub page that opens.'),
      h('div', { class: 'form-row' }, h('label', {}, 'Year you attended', h('select', { name: 'year' }, years.map((y) => h('option', { value: y }, String(y))))), h('label', {}, 'Your role', h('select', { name: 'role' }, cfg.roles.map((r) => h('option', { value: r }, r))))),
      h('div', { class: 'form-stars' },
        h('div', {}, h('span', { class: 'form-label' }, 'Overall'), starPicker('overall', true)),
        h('div', {}, h('span', { class: 'form-label' }, 'Content quality'), starPicker('content', false)),
        h('div', {}, h('span', { class: 'form-label' }, 'Networking'), starPicker('networking', false)),
        h('div', {}, h('span', { class: 'form-label' }, 'Value for money'), starPicker('value', false)),
      ),
      h('label', {}, 'Who should attend (optional)', h('input', { type: 'text', name: 'best_for', maxlength: 200, placeholder: 'For example: analytics engineers in their first 3 years' })),
      h('label', {}, 'Review (optional)', h('textarea', { name: 'review', maxlength: 1000, rows: 4, placeholder: 'What was good, what was not, and would you go again?' })),
      error,
      h('button', { type: 'submit', class: 'primary' }, 'Continue on GitHub'),
    );
    return form;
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
      ['Type', c.category],
      ['Topics', (c.topics || []).join(', ')],
      ['Status', c.status_note ? c.status_note.charAt(0).toUpperCase() + c.status_note.slice(1) : ''],
    ].filter(([, v]) => v);

    document.title = `${c.name}: ratings · Untapped Conferences`;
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
        h(
          'section',
          { class: 'reviews' },
          h('h2', {}, r ? `What ${r.count} ${r.count === 1 ? 'person' : 'people'} said` : 'No ratings yet'),
          r ? h('div', { class: 'bars' }, bar('Overall', r.overall), bar('Content', r.content), bar('Networking', r.networking), bar('Value', r.value)) : h('p', {}, 'Did you go? Be the first to rate it.'),
          r ? h('ul', { class: 'review-list' }, r.ratings.map(reviewItem)) : null,
        ),
        rateForm(c),
      ),
    );
    window.scrollTo(0, 0);
  }

  function renderAbout() {
    document.title = 'How it works · Untapped Conferences';
    const repoUrl = `https://github.com/${cfg.repo}`;
    app.replaceChildren(
      h(
        'section',
        { class: 'prose' },
        h('h1', {}, 'How it works'),
        h('p', {}, 'This app has one job. It helps you choose a data conference by showing you what people who went thought of it.'),
        h('h2', {}, 'How to rate'),
        h('ol', {}, h('li', {}, 'Open a conference and fill in the rating form.'), h('li', {}, 'Press "Continue on GitHub". GitHub opens with your answers filled in.'), h('li', {}, 'Sign in to GitHub if it asks, then press the green "Create" button.'), h('li', {}, 'A robot checks your rating and adds it to the site within a few minutes.')),
        h('h2', {}, 'Why GitHub'),
        h('p', {}, 'A rating means more when a real person stands behind it. GitHub gives each rating a name without this app running a login system or a database. You can rate a conference once per year you attended. If you rate the same year again, your new rating replaces the old one.'),
        h('h2', {}, 'Where the data lives'),
        h('p', {}, 'Every rating is a small file in a public GitHub repo. Anyone can read it, check it or reuse it. ', h('a', { href: repoUrl }, 'See the repo'), '.'),
        h('h2', {}, 'A conference is missing'),
        h('p', {}, h('a', { href: `${repoUrl}/issues/new?template=suggest-a-conference.yml` }, 'Suggest it here'), '.'),
      ),
    );
    window.scrollTo(0, 0);
  }

  // ---------- routing and start ----------

  function route() {
    const hash = location.hash.replace(/^#\/?/, '');
    document.title = 'Untapped Conferences: ratings for data conferences';
    if (hash.startsWith('c/')) {
      let slug = '';
      try {
        slug = decodeURIComponent(hash.slice(2));
      } catch {
        // A broken link. renderDetail shows the "not in the list" message.
      }
      renderDetail(slug);
    }
    else if (hash === 'about') renderAbout();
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
