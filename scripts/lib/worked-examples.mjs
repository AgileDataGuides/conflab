// Test data: 3 worked examples. Invented people and invented answers. The
// tests use it, and you can use it to look at the site with ratings in it.
// It is never written to data/ by any script in this repo.

function row(i, role, plan, content, networking, social, venue, extra = {}) {
  return { user: `demo-rater-${String(i + 1).padStart(2, '0')}`, year: 2026, role, plan, content, networking, social, venue, go_if: '', skip_if: '', issue: i + 1, date: `2026-11-${String(28 - i).padStart(2, '0')}T00:00:00Z`, ...extra };
}
const spread = (pairs) => pairs.flatMap(([value, n]) => Array(n).fill(value));

// Example 1: a conference people love. 16 ratings.
export function loved() {
  const roles = spread([['attendee', 9], ['speaker', 4], ['sponsor', 3]]);
  const plans = ['must', 'must', 'must', 'yes', 'yes', 'yes', 'yes', 'yes', 'no', 'must', 'must', 'must', 'yes', 'yes', 'yes', 'no'];
  const content = spread([['go', 11], ['same', 4], ['avoid', 1]]);
  const networking = spread([['same', 9], ['go', 6], ['avoid', 1]]);
  const social = spread([['same', 12], ['go', 2], ['avoid', 2]]);
  const venues = spread([['go', 5], ['same', 9], ['avoid', 2]]);
  return roles.map((role, i) => row(i, role, plans[i], content[i], networking[i], social[i], venues[i], i === 9 ? { go_if: 'want deep technical sessions', skip_if: 'want big parties' } : {}));
}

// Example 2: a conference that splits opinion. 18 ratings.
// Each row: how the person went, the plan, then Content, Networking, Social (the argument order of row(), not the form order).
export function split() {
  const rows = [
    // The 9 who plan to attend. All 9 said Networking was a reason to go.
    ...spread([[['attendee', 'must', 'avoid', 'go', 'same'], 2], [['attendee', 'yes', 'avoid', 'go', 'same'], 2], [['speaker', 'must', 'same', 'go', 'same'], 1], [['speaker', 'yes', 'same', 'go', 'same'], 1], [['sponsor', 'yes', 'same', 'go', 'same'], 3]]),
    // The 9 who do not. 8 of them said Content was a reason not to go.
    ...spread([[['attendee', 'no', 'avoid', 'go', 'same'], 6], [['attendee', 'no', 'same', 'avoid', 'go'], 1], [['speaker', 'no', 'avoid', 'same', 'go'], 2]]),
  ];
  const venues = spread([['go', 4], ['same', 11], ['avoid', 3]]);
  return rows.map((r, i) => row(i, r[0], r[1], r[2], r[3], r[4], venues[i], i === 6 ? { go_if: 'sell to data teams or want to meet your whole network in 2 days', skip_if: 'want to learn' } : {}));
}

// Example 3: a conference with only 3 ratings, all from speakers.
export function early() {
  return [
    row(0, 'speaker', 'yes', 'same', 'go', 'same', 'same'),
    row(1, 'speaker', 'yes', 'go', 'same', 'same', 'same'),
    row(2, 'speaker', 'yes', 'same', 'go', 'avoid', 'go'),
  ];
}
