import { posix } from 'node:path';
import type { Language } from './types.js';

const EXTENSIONS: Record<string, Language> = {
  ts: 'js',
  tsx: 'js',
  mts: 'js',
  cts: 'js',
  js: 'js',
  jsx: 'js',
  mjs: 'js',
  cjs: 'js',
  vue: 'js',
  svelte: 'js',
  php: 'php',
  py: 'py',
  rs: 'rs',
  go: 'other',
  java: 'other',
  kt: 'other',
  cs: 'other',
  c: 'other',
  cc: 'other',
  cpp: 'other',
  h: 'other',
  hpp: 'other',
  swift: 'other',
  scala: 'other',
};

/** Path patterns that limit a text search to source files. */
export const SOURCE_PATHSPECS: string[] = Object.keys(EXTENSIONS).map((ext) => `*.${ext}`);

const TEST_PATH =
  /(^|\/)(tests?|__tests__|spec|e2e)\/|\.(test|spec)\.[^/]+$|_test\.(php|py|go|rs)$|(^|\/)test_[^/]*\.py$/;

const MODIFIERS =
  '(?:(?:export|default|declare|public|private|protected|internal|static|final|abstract|async|override|readonly|open|virtual|pub(?:\\([^)]*\\))?|unsafe|extern|const|get|set)\\s+)*';
const KEYWORD_DEFINITION = new RegExp(
  `^\\s*${MODIFIERS}(?:function\\b(?:\\s*\\*)?|(?:fn|def|fun)(?=\\s)|func(?=\\s)(?:\\s*\\([^)]*\\))?)\\s*(?:&\\s*)?([A-Za-z_$][\\w$]*)`,
);
const ASSIGNED_FUNCTION =
  /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]*)?=\s*(?:async\b\s*)?(?:function\b|\(|<|[A-Za-z_$][\w$]*\s*=>)/;
const METHOD = new RegExp(`^\\s*${MODIFIERS}(?:\\*\\s*)?(#?[A-Za-z_$][\\w$]*)\\s*(?:<[^()]*>)?\\(`);
const TYPE_DEFINITION =
  /(?:^|\s)(class|interface|trait|struct|enum|impl)(?:\s*<[^<>]*>)?\s+([A-Za-z_]\w*)(?:\s*<[^<>]*>)?(?:\s+for\s+([A-Za-z_]\w*))?/;
const NOT_NAMES = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'return',
  'function',
  'await',
  'new',
  'else',
  'do',
  'typeof',
  'with',
  'match',
  'foreach',
  'elseif',
]);

/**
 * The language of a file, by its extension.
 *
 * @param file - A path.
 * @returns The language, or `null` when the file is not source code.
 */
export function languageOf(file: string): Language | null {
  return EXTENSIONS[posix.extname(file).slice(1).toLowerCase()] ?? null;
}

/**
 * Whether a path belongs to the tests of a project.
 *
 * @param file - A path with forward slashes.
 * @returns Whether it is a test.
 */
export function isTestPath(file: string): boolean {
  return TEST_PATH.test(file);
}

/**
 * Blanks comments and the content of strings, keeping lines and columns. Code
 * inside template literals and interpolations is kept.
 *
 * @param text - Source code, with any line ending.
 * @param language - Its language.
 * @returns The lines of the code.
 */
export function maskSource(text: string, language: Language): string[] {
  const source = text.replace(/\r\n?/g, '\n');
  const out = [...source];
  const blank = (from: number, to: number): void => {
    for (let i = from; i < to && i < out.length; i++) if (out[i] !== '\n') out[i] = ' ';
  };
  const skipTo = (needle: string, from: number): number => {
    const found = source.indexOf(needle, from);
    return found < 0 ? source.length : found + needle.length;
  };
  const interpolations: { quote: string; depth: number }[] = [];
  let last = '';

  const string = (start: number, quote: string): number => {
    const multiline =
      quote.length === 3 || quote === '`' || language === 'php' || language === 'rs';
    const formatted =
      language === 'py' && /[fF][rR]?$|[rR][fF]$/.test(source.slice(start - 2, start));
    let from = start;
    let i = start;
    while (i < source.length) {
      if (source[i] === '\\') {
        i += 2;
        continue;
      }
      if (source.startsWith(quote, i)) {
        blank(from, i);
        return i + quote.length;
      }
      if (source[i] === '\n' && !multiline) break;
      const opensCode =
        (quote === '`' && source.startsWith('${', i)) ||
        (language === 'php' && quote === '"' && source.startsWith('{$', i)) ||
        (formatted && source[i] === '{' && source[i + 1] !== '{');
      if (opensCode) {
        blank(from, i);
        interpolations.push({ quote, depth: 0 });
        return i + (quote === '`' ? 2 : 1);
      }
      i++;
    }
    blank(from, i);
    return i;
  };

  let i = 0;
  while (i < source.length) {
    const char = source[i] as string;
    const next = source[i + 1];
    const hash = char === '#' && (language === 'py' || (language === 'php' && next !== '['));
    const slashes = language !== 'py' && char === '/';
    if (hash || (slashes && next === '/')) {
      const end = skipTo('\n', i);
      blank(i, end);
      i = end;
      continue;
    }
    if (slashes && next === '*') {
      const end = skipTo('*/', i + 2);
      blank(i, end);
      i = end;
      continue;
    }
    if (language === 'js' && char === '/' && (last === '' || '(,=:[!&|?{};'.includes(last))) {
      const regex = /^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\//.exec(source.slice(i, i + 500));
      if (regex) {
        blank(i + 1, i + regex[0].length - 1);
        i += regex[0].length;
        last = '/';
        continue;
      }
    }
    if (language === 'rs' && char === 'r') {
      const raw = /^r(#*)"/.exec(source.slice(i, i + 20));
      if (raw && !/\w/.test(source[i - 1] ?? '')) {
        const end = skipTo(`"${raw[1]}`, i + raw[0].length);
        blank(i + raw[0].length, end - (raw[1] as string).length - 1);
        i = end;
        continue;
      }
    }
    if (language === 'rs' && char === "'") {
      const literal = /^'(?:\\[^'\n]+|[^\\'\n])'/.exec(source.slice(i, i + 16));
      if (literal) {
        blank(i + 1, i + literal[0].length - 1);
        i += literal[0].length;
      } else i++;
      continue;
    }
    if (char === '"' || char === "'" || (char === '`' && language !== 'py')) {
      const triple = language === 'py' && source.startsWith(char.repeat(3), i);
      const quote = triple ? char.repeat(3) : char;
      i = string(i + quote.length, quote);
      last = char;
      continue;
    }
    const open = interpolations[interpolations.length - 1];
    if (open && char === '{') open.depth++;
    if (open && char === '}') {
      if (open.depth === 0) {
        interpolations.pop();
        i = string(i + 1, open.quote);
        continue;
      }
      open.depth--;
    }
    if (!/\s/.test(char)) last = char;
    i++;
  }
  return out.join('').split('\n');
}

/**
 * The text that follows the parenthesis closing the one at a position.
 *
 * @param lines - Masked lines.
 * @param row - Index of the line of the opening parenthesis.
 * @param column - Its column.
 * @returns The first characters after the closing parenthesis, or `''`.
 */
export function afterParentheses(lines: string[], row: number, column: number): string {
  let depth = 0;
  for (let r = row; r < lines.length && r < row + 60; r++) {
    const line = lines[r] as string;
    for (let c = r === row ? column : 0; c < line.length; c++) {
      if (line[c] === '(') depth++;
      else if (line[c] === ')' && --depth === 0) {
        const rest = line.slice(c + 1).trim();
        return rest || (lines[r + 1] ?? '').trim();
      }
    }
  }
  return '';
}

/**
 * Whether the name at a position declares a function instead of calling it.
 *
 * @param lines - Masked lines.
 * @param row - Index of the line.
 * @param column - Column of the name.
 * @param open - Column of the parenthesis after the name.
 * @param language - Language of the file.
 * @returns Whether it is a declaration.
 */
export function isDeclaration(
  lines: string[],
  row: number,
  column: number,
  open: number,
  language: Language,
): boolean {
  const before = (lines[row] as string).slice(Math.max(0, column - 500), column);
  if (
    /(?:\bfunction\b(?:\s*\*)?|\bfn|\bdef|\bfun|\bfunc(?:\s+\([^()]*\))?)\s*(?:&\s*)?$/.test(before)
  ) {
    return true;
  }
  if (language !== 'js' && language !== 'other') return false;
  if (!new RegExp(`^\\s*${MODIFIERS}(?:\\*\\s*)?$`).test(before)) return false;
  return /^[{:]/.test(afterParentheses(lines, row, open));
}

/**
 * The last line of the block that starts at a line, judged by indentation.
 *
 * @param lines - Masked lines.
 * @param line - Line the block starts at, starting at 1.
 * @returns The last line of the block, starting at 1.
 */
export function blockEnd(lines: string[], line: number): number {
  const first = lines[line - 1] ?? '';
  const indent = indentOf(first);
  const braces = count(first, '{');
  if (braces > 0 && braces === count(first, '}')) return line;
  let previous = line;
  for (let row = line; row < lines.length; row++) {
    const text = (lines[row] as string).trim();
    if (!text) continue;
    if (indentOf(lines[row] as string) > indent) {
      previous = row + 1;
      continue;
    }
    if (text === '{' || /^where\b/.test(text)) continue;
    if (/^[)\]}]/.test(text)) {
      if (/(\{|\(|\[|=>|:)$/.test(text)) continue;
      return row + 1;
    }
    return previous;
  }
  return previous;
}

/** A definition found in the text of a file. */
export interface TextDefinition {
  /** Bare name. */
  name: string;
  /** Type that holds it, or `null`. */
  owner: string | null;
  /** Line, starting at 1. */
  line: number;
  /** Function or type. */
  kind: 'function' | 'class';
  /** Types a type extends or implements. */
  parents: string[];
}

/**
 * The functions and types declared in a file.
 *
 * @param lines - Masked lines.
 * @param language - Language of the file.
 * @returns The definitions, in file order.
 */
export function textDefinitions(lines: string[], language: Language): TextDefinition[] {
  const found: TextDefinition[] = [];
  const owners: { name: string; end: number }[] = [];
  lines.forEach((line, row) => {
    const number = row + 1;
    while (owners.length && (owners[owners.length - 1] as { end: number }).end < number) {
      owners.pop();
    }
    const owner = owners[owners.length - 1]?.name ?? null;
    const type = TYPE_DEFINITION.exec(line);
    if (type) {
      const name = (type[3] ?? type[2]) as string;
      owners.push({ name, end: blockEnd(lines, number) });
      if (type[1] !== 'impl') {
        const clause = /\b(?:extends|implements)\b([^{]*)/.exec(line)?.[1] ?? '';
        const bases = language === 'py' ? (/^[^(]*\(([^)]*)\)/.exec(line)?.[1] ?? '') : clause;
        const parents = bases.match(/[A-Za-z_]\w*/g) ?? [];
        found.push({
          name,
          owner: null,
          line: number,
          kind: 'class',
          parents: parents.filter((parent) => parent !== 'implements' && parent !== 'extends'),
        });
      }
      return;
    }
    let name = KEYWORD_DEFINITION.exec(line)?.[1];
    if (!name && language === 'js') name = ASSIGNED_FUNCTION.exec(line)?.[1];
    if (!name && (language === 'js' || language === 'other')) {
      const method = METHOD.exec(line);
      if (method && !NOT_NAMES.has(method[1] as string)) {
        const open = method[0].length - 1;
        if (/^[{:]/.test(afterParentheses(lines, row, open))) name = method[1];
      }
    }
    if (name) found.push({ name, owner, line: number, kind: 'function', parents: [] });
  });
  return found;
}

/**
 * Line ranges that Rust compiles only for tests.
 *
 * @param text - Source code.
 * @param lines - Its masked lines.
 * @returns Pairs of first and last line, starting at 1.
 */
export function testRanges(text: string, lines: string[]): [number, number][] {
  if (!text.includes('#[cfg(test)]')) return [];
  const ranges: [number, number][] = [];
  lines.forEach((line, row) => {
    if (!line.trim().startsWith('#[cfg(test)]')) return;
    let start = row;
    while (start + 1 < lines.length && /^\s*(#\[.*)?$/.test(lines[start] as string)) start++;
    ranges.push([row + 1, blockEnd(lines, start + 1)]);
  });
  return ranges;
}

/**
 * The names a file imports.
 *
 * @param text - Source code.
 * @param language - Its language.
 * @returns For each local name, the name it has where it comes from and the module.
 */
export function imports(
  text: string,
  language: Language,
): Map<string, { original: string; module: string }> {
  const found = new Map<string, { original: string; module: string }>();
  const add = (entry: string, module: string): void => {
    const [original, local] = entry
      .trim()
      .replace(/^type\s+/, '')
      .split(/(?<!\s)\s+as\s+|(?<!\s)\s*:\s+/);
    if (original) found.set(local ?? original, { original, module });
  };
  if (language === 'js') {
    const statement =
      /\b(?:import|export)\s+(?:type\s+)?([\w$*{](?:(?!\b(?:import|export)\s)[\w$*{},\s])*?)(?<!\s)\s+from\s*['"]([^'"\n]+)['"]|\b(?:const|let|var)\s+(\{[^{}]*\}|[\w$]+)\s*=\s*require\(\s*['"]([^'"\n]+)['"]/g;
    for (const match of text.matchAll(statement)) {
      const clause = (match[1] ?? match[3]) as string;
      const module = (match[2] ?? match[4]) as string;
      const named = /^[^{]*\{([^}]*)\}/.exec(clause)?.[1];
      for (const entry of named?.split(',') ?? []) add(entry, module);
      const rest = clause.replace(/^([^{]*)\{[^}]*\}/, '$1');
      for (const part of rest.split(',')) {
        const local = /^\s*(?:\*\s+as\s+)?([\w$]+)\s*$/.exec(part)?.[1];
        if (local) found.set(local, { original: local, module });
      }
    }
  } else if (language === 'py') {
    for (const match of text.matchAll(/^[^\S\n]*from\s+([.\w]+)\s+import\s+\(?([^)#\n]+)/gm)) {
      for (const entry of (match[2] as string).split(',')) add(entry, match[1] as string);
    }
    for (const match of text.matchAll(/^[^\S\n]*import\s+([\w.]+)(?:\s+as\s+(\w+))?/gm)) {
      const module = match[1] as string;
      found.set(match[2] ?? module, { original: module, module });
    }
  } else if (language === 'rs') {
    for (const match of text.matchAll(
      /\buse\s+((?:\w+::)*)(\{[^{}]*\}|\w+(?:\s+as\s+\w+)?)\s*;/g,
    )) {
      const module = (match[1] as string).replace(/::$/, '');
      for (const entry of (match[2] as string).replace(/[{}]/g, '').split(',')) add(entry, module);
    }
  } else if (language === 'php') {
    for (const match of text.matchAll(
      /^[^\S\n]*use\s+(?:function\s+)?\\?([\w\\]+?)(?:\s+as\s+(\w+))?\s*;/gm,
    )) {
      const path = (match[1] as string).split('\\');
      const original = path.pop() as string;
      found.set(match[2] ?? original, { original, module: path.join('/') });
    }
  }
  return found;
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function count(line: string, char: string): number {
  return line.split(char).length - 1;
}
