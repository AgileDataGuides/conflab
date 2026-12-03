// Test data: the 3 worked examples from the rating design. Invented people and
// invented answers. The tests use it, and you can use it to look at the site
// with ratings in it. It is never written to data/ by any script in this repo.

function row(i, role, plan, best, weakest, let_down, venue, extra = {}) {
  return { user: `demo-rater-${String(i + 1).padStart(2, '0')}`, year: 2026, role, plan, best, weakest, let_down, venue, go_if: '', skip_if: '', issue: i + 1, date: `2026-11-${String(28 - i).padStart(2, '0')}T00:00:00Z`, ...extra };
}
const spread = (pairs) => pairs.flatMap(([value, n]) => Array(n).fill(value));

// Example 1: a conference people love. 16 ratings.
export function loved() {
  const roles = spread([['attendee', 9], ['speaker', 4], ['sponsor', 3]]);
  const plans = ['must', 'must', 'must', 'yes', 'yes', 'yes', 'yes', 'yes', 'no', 'must', 'must', 'must', 'yes', 'yes', 'yes', 'no'];
  const picks = spread([[['content', 'social'], 5], [['content', 'networking'], 4], [['networking', 'social'], 5], [['networking', 'content'], 1], [['social', 'content'], 1]]);
  const venues = spread([['go', 5], ['same', 9], ['avoid', 2]]);
  const down = new Set([0, 1, 5]); // Social 2, Networking 1
  return roles.map((role, i) => row(i, role, plans[i], picks[i][0], picks[i][1], down.has(i) ? 'yes' : 'no', venues[i], i === 9 ? { go_if: 'want deep technical sessions', skip_if: 'want big parties' } : {}));
}

// Example 2: a conference that splits opinion. 18 ratings.
export function split() {
  const rows = [
    // The 9 who plan to attend. All 9 picked Networking as best.
    ...spread([[['attendee', 'must', 'networking', 'content', 'yes'], 2], [['attendee', 'yes', 'networking', 'content', 'yes'], 2], [['speaker', 'must', 'networking', 'content', 'no'], 1], [['speaker', 'yes', 'networking', 'content', 'no'], 1], [['sponsor', 'yes', 'networking', 'social', 'no'], 3]]),
    // The 9 who do not. 8 of them said Content let the event down.
    ...spread([[['attendee', 'no', 'networking', 'content', 'yes'], 6], [['attendee', 'no', 'social', 'networking', 'no'], 1], [['speaker', 'no', 'social', 'content', 'yes'], 2]]),
  ];
  const venues = spread([['go', 4], ['same', 11], ['avoid', 3]]);
  return rows.map((r, i) => row(i, r[0], r[1], r[2], r[3], r[4], venues[i], i === 6 ? { go_if: 'sell to data teams or want to meet your whole network in 2 days', skip_if: 'want to learn' } : {}));
}

// Example 3: a conference with only 3 ratings, all from speakers.
export function early() {
  return [
    row(0, 'speaker', 'yes', 'networking', 'social', 'no', 'same'),
    row(1, 'speaker', 'yes', 'content', 'social', 'no', 'same'),
    row(2, 'speaker', 'yes', 'networking', 'content', 'no', 'go'),
  ];
}
