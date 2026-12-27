const ESCAPE_SEQUENCE =
  /(?:\u001b\]|\u009d)[\s\S]*?(?:\u0007|\u001b\\|\u009c|$)|(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]|\u001b[ -/]*[0-~]?/g;
const LINE_BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]+/g;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * Makes untrusted text safe to print on one line: removes escape sequences and
 * control characters, including those that reorder text, and turns line breaks
 * and tabs into a space.
 *
 * @param value - The text to clean.
 * @returns The cleaned text.
 */
export function clean(value: string): string {
  return value.replace(ESCAPE_SEQUENCE, '').replace(LINE_BREAKS, ' ').replace(CONTROL, '');
}

/**
 * Removes credentials from every URL inside a text: the user information and
 * any query or fragment.
 *
 * @param value - The text that may hold URLs.
 * @returns The text without credentials.
 */
export function redact(value: string): string {
  return value
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^/\s'"]*@/gi, '$1')
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/[^\s'"?#]*)[?#][^\s'"]*/gi, '$1');
}
