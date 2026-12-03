// Helpers for scripts that read a GitHub issue form. The issue text is untrusted.
// Every helper cuts the text to a fixed length before a regex runs on it.

import { stripHidden } from './text.mjs';

const MAX_BODY = 20000; // An honest form is under 2000 characters.
const MAX_LINE = 1000;

// An issue form body looks like: "### Label\n\nvalue\n\n### Next label\n\nvalue".
// Only the first use of each label counts, so text typed in one field cannot
// overwrite another field.
export function parseBody(body) {
  const fields = {};
  const parts = String(body).slice(0, MAX_BODY).replace(/\r\n/g, '\n').split(/^### +/m).slice(1);
  for (const part of parts) {
    const nl = part.indexOf('\n');
    const label = (nl === -1 ? part : part.slice(0, nl)).trim().toLowerCase();
    const value = (nl === -1 ? '' : part.slice(nl + 1)).trim();
    if (!(label in fields)) fields[label] = value === '_No response_' ? '' : value;
  }
  return fields;
}

// The strict reader, for a form that a second person approves. GitHub does not
// show an HTML comment, and "first label wins" would then let a hidden block
// set a field that the approver never sees. So this reader refuses a form that
// holds HTML, a form that uses a label twice, and a form that is too long.
// Returns { fields } or { problem: 'long' | 'html' | 'repeat' }.
export function parseBodyStrict(body) {
  const text = String(body);
  if (text.length > MAX_BODY) return { problem: 'long' };
  if (/<[!/?A-Za-z]/.test(text)) return { problem: 'html' };
  const labels = text.replace(/\r\n/g, '\n').split(/^### +/m).slice(1).map((part) => part.split('\n')[0].trim().toLowerCase());
  if (new Set(labels).size !== labels.length) return { problem: 'repeat' };
  return { fields: parseBody(text) };
}

// The first line of a value, without hidden characters (control, zero-width,
// filler and direction characters, listed in text.mjs). Hidden characters can
// make one name look like another, or show text in a different order.
export function oneLine(value) {
  return stripHidden(String(value ?? '').slice(0, MAX_LINE))
    .split('\n')[0]
    .replace(/[\t\r]/g, ' ')
    .trim();
}

// Letters, digits and plain punctuation only. Text cleaned this way cannot add a
// link, a mention or formatting to a reply the robot writes.
export function plain(value) {
  return oneLine(value)
    .replace(/[^\p{L}\p{N} .,:&+'()-]/gu, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
