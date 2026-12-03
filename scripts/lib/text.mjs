// One text-cleaning helper for every script that reads text a person typed.
// The rating flow and the conference flow both use it, so the two lists cannot drift apart.

// Characters a reader cannot see, or that change how the text around them shows.
// Each row: first code point, last code point, what it is.
// The tests read this list too, so a new row is tested in both flows at once.
export const HIDDEN_RANGES = [
  [0x0000, 0x0008, 'control characters'],
  [0x000b, 0x000c, 'control characters'],
  [0x000e, 0x001f, 'control characters'],
  [0x007f, 0x009f, 'control characters'],
  [0x00ad, 0x00ad, 'soft hyphen'],
  [0x061c, 0x061c, 'Arabic letter mark (changes text direction)'],
  [0x115f, 0x1160, 'Hangul filler letters (blank)'],
  [0x180e, 0x180e, 'Mongolian vowel separator (zero width)'],
  [0x200b, 0x200f, 'zero-width characters and direction marks'],
  [0x202a, 0x202e, 'direction overrides'],
  [0x2060, 0x206f, 'word joiner, invisible operators, direction isolates'],
  [0x3164, 0x3164, 'Hangul filler letter (blank)'],
  [0xfeff, 0xfeff, 'zero-width no-break space'],
  [0xffa0, 0xffa0, 'halfwidth Hangul filler letter (blank)'],
  [0xfff9, 0xfffb, 'interlinear annotation marks'],
  [0xe0000, 0xe007f, 'tag characters (invisible)'],
];

const hex = (n) => `\\u{${n.toString(16)}}`;
const HIDDEN = new RegExp(`[${HIDDEN_RANGES.map(([a, b]) => (a === b ? hex(a) : `${hex(a)}-${hex(b)}`)).join('')}]`, 'gu');

// Removes every hidden character. Tab, new line and carriage return stay,
// so the caller decides what to do with lines.
export function stripHidden(text) {
  return String(text ?? '').replace(HIDDEN, '');
}
