/**
 * Reads which keys a TOML document defines, without reading their values.
 */

const PART = /\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([A-Za-z0-9_-]+))\s*/y;

/** A header or a key of a document. */
export interface TomlDefinition {
  /** Full path of the table or the key. */
  path: string[];
  /** Whether it is a table header. */
  header: boolean;
}

/** The statements of a document without comments, one for each logical line. */
function statements(text: string): string[] {
  const found: string[] = [];
  let current = '';
  let depth = 0;
  let quote = '';
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] as string;
    if (quote) {
      if (char === '\\' && quote.startsWith('"')) {
        current += char + (text[(index += 1)] ?? '');
        continue;
      }
      if (text.startsWith(quote, index)) {
        current += quote;
        index += quote.length - 1;
        quote = '';
      } else current += char;
    } else if (char === '"' || char === "'") {
      quote = text.startsWith(char.repeat(3), index) ? char.repeat(3) : char;
      current += quote;
      index += quote.length - 1;
    } else if (char === '#') {
      const end = text.indexOf('\n', index);
      index = (end < 0 ? text.length : end) - 1;
    } else if (char === '\n' && depth === 0) {
      found.push(current.trim());
      current = '';
    } else {
      if (char === '[' || char === '{') depth += 1;
      if (char === ']' || char === '}') depth -= 1;
      current += char;
    }
  }
  if (quote || depth !== 0) throw new SyntaxError('A string or a bracket is not closed.');
  found.push(current.trim());
  return found.filter(Boolean);
}

/** A dotted key at the start of a text, and the text after it. */
function dotted(text: string): { path: string[]; rest: string } {
  const path: string[] = [];
  let at = 0;
  for (;;) {
    PART.lastIndex = at;
    const found = PART.exec(text);
    if (!found) throw new SyntaxError('A key cannot be read.');
    const [, basic, literal, bare] = found;
    path.push(basic === undefined ? (literal ?? (bare as string)) : JSON.parse(`"${basic}"`));
    at = PART.lastIndex;
    if (text[at] !== '.') return { path, rest: text.slice(at) };
    at += 1;
  }
}

/**
 * Every table header and key of a document.
 *
 * @param text - The document.
 * @returns They, in order. Keys inside inline tables are not listed.
 * @throws `SyntaxError` when the document cannot be read that far.
 */
export function definitions(text: string): TomlDefinition[] {
  let table: string[] = [];
  return statements(text.replace(/\r\n/g, '\n')).map((statement) => {
    const header = statement.startsWith('[');
    const { path, rest } = dotted(header ? statement.replace(/^\[\[?/, '') : statement);
    if (!rest.startsWith(header ? ']' : '=')) throw new SyntaxError('A line cannot be read.');
    if (header) table = path;
    return { path: header ? path : [...table, ...path], header };
  });
}
