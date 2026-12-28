const ESCAPE_SEQUENCE =
  /(?:\u001b\]|\u009d)[\s\S]*?(?:\u0007|\u001b\\|\u009c|$)|(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]|\u001b[ -/]*[0-~]?/g;
const LINE_BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]+/g;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

const INVISIBLE = /[\u00ad\u061c\u180e\u200b\u2060-\u2064\u206a-\u206f\ufeff\u{e0000}-\u{e007f}]/gu;
const LOOSE_JOINER = /(?<![^\u0000-\u007f])[\u200c\u200d]|[\u200c\u200d](?![^\u0000-\u007f])/g;

/**
 * Makes untrusted text safe to print on one line: removes escape sequences and
 * control characters, including those that reorder text, and invisible ones,
 * and turns line breaks and tabs into a space. A zero width joiner or non-joiner
 * stays between letters outside ASCII, where scripts need it.
 *
 * @param value - The text to clean.
 * @returns The cleaned text.
 */
export function clean(value: string): string {
  return value
    .replace(ESCAPE_SEQUENCE, '')
    .replace(LINE_BREAKS, ' ')
    .replace(CONTROL, '')
    .replace(INVISIBLE, '')
    .replace(LOOSE_JOINER, '');
}

/**
 * Removes credentials from every URL inside a text: the user information and
 * any query or fragment.
 *
 * @param value - The text that may hold URLs.
 * @returns The text without credentials.
 */
export function redact(value: string): string {
  return value.replace(/(?<=[a-z0-9+.-]:\/\/)[^/\s'"]*@/gi, '').replace(/[^\s'"]+/g, withoutQuery);
}

function withoutQuery(word: string): string {
  const url = word.search(/[a-z0-9+.-]:\/\//i);
  if (url < 0) return word;
  const mark = word.slice(url).search(/[?#]/);
  return mark < 0 ? word : word.slice(0, url + mark);
}

/**
 * A count with its noun, singular for one.
 *
 * @param count - How many.
 * @param one - The words for one.
 * @param many - The words for any other count, with an `s` added by default.
 * @returns The count and the words.
 */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * Makes a text stand for itself inside a regular expression.
 *
 * @param value - The text.
 * @returns It with every metacharacter escaped.
 */
export function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
