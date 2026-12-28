/**
 * Edits of JSON that may hold comments and trailing commas. Only the text of
 * what is added or removed changes.
 */
import type { JsonNode } from '../types/index.js';

const SKIPPED = /(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/y;
const STRING = /"(?:[^"\\\n]|\\.)*"/y;
const LITERAL = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;

/**
 * Reads a document.
 *
 * @param text - The document.
 * @returns Its root, with where every member is written.
 * @throws `SyntaxError` when it is not JSON with comments.
 */
export function parseJsonc(text: string): JsonNode {
  let at = 0;
  const skip = (): void => {
    SKIPPED.lastIndex = at;
    SKIPPED.exec(text);
    at = SKIPPED.lastIndex;
  };
  const read = (pattern: RegExp): string => {
    pattern.lastIndex = at;
    const found = pattern.exec(text);
    if (!found) throw new SyntaxError(`Unexpected text at ${at}.`);
    at = pattern.lastIndex;
    return found[0];
  };
  const expect = (char: string): void => {
    if (text[at] !== char) throw new SyntaxError(`Expected ${char} at ${at}.`);
    at += 1;
  };
  const value = (depth: number): JsonNode => {
    if (depth > 100) throw new SyntaxError('The document is nested too deeply.');
    skip();
    const start = at;
    const open = text[at];
    if (open !== '{' && open !== '[') {
      const parsed: unknown = JSON.parse(read(open === '"' ? STRING : LITERAL));
      return { start, end: at, value: parsed, members: [] };
    }
    const close = open === '{' ? '}' : ']';
    const node: JsonNode = { start, end: 0, value: open === '{' ? {} : [], members: [] };
    at += 1;
    for (skip(); text[at] !== close; skip()) {
      const keyStart = at;
      let key = '';
      if (open === '{') {
        key = JSON.parse(read(STRING)) as string;
        skip();
        expect(':');
      }
      const child = value(depth + 1);
      if (open === '{') {
        node.members.push({ key, start: keyStart, node: child });
        Object.defineProperty(node.value, key, {
          value: child.value,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      } else {
        (node.value as unknown[]).push(child.value);
      }
      skip();
      if (text[at] !== ',') break;
      at += 1;
    }
    skip();
    expect(close);
    node.end = at;
    return node;
  };
  const root = value(0);
  skip();
  if (at !== text.length) throw new SyntaxError(`Unexpected text at ${at}.`);
  return root;
}

/** The white space that starts the line of a position. */
function indentAt(text: string, position: number): string {
  return /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', position - 1) + 1))?.[0] ?? '';
}

/**
 * Adds a member as the first one of an object.
 *
 * @param text - The document.
 * @param object - The object, as {@link parseJsonc} read it from this text.
 * @param key - Name of the member.
 * @param value - Its value.
 * @returns The new document and the text that was inserted.
 */
export function addMember(
  text: string,
  object: JsonNode,
  key: string,
  value: unknown,
): { text: string; added: string } {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const unit = /\n([ \t]+)\S/.exec(text)?.[1] ?? '  ';
  const closing = indentAt(text, object.start);
  const first = object.members[0];
  const own = first ? indentAt(text, first.start) : '';
  const indent = own.length > closing.length ? own : closing + unit;
  const written = JSON.stringify(value, null, unit).split('\n').join(`${eol}${indent}`);
  let added = `${eol}${indent}${JSON.stringify(key)}: ${written}`;
  if (first) added += ',';
  else if (!text.slice(object.start, object.end).includes('\n')) added += `${eol}${closing}`;
  const at = object.start + 1;
  return { text: text.slice(0, at) + added + text.slice(at), added };
}

/**
 * Takes a member out of an object, with the comma that separates it.
 *
 * @param text - The document.
 * @param object - The object, as {@link parseJsonc} read it from this text.
 * @param key - Name of the member.
 * @returns The new document.
 */
export function removeMember(text: string, object: JsonNode, key: string): string {
  const index = object.members.findIndex((member) => member.key === key);
  const member = object.members[index];
  if (!member) return text;
  let { start } = member;
  let { end } = member.node;
  const comma = (from: number): number => {
    SKIPPED.lastIndex = from;
    SKIPPED.exec(text);
    return text[SKIPPED.lastIndex] === ',' ? SKIPPED.lastIndex : -1;
  };
  const after = comma(end);
  let before = '';
  if (after >= 0) end = after + 1;
  else {
    const previous = object.members[index - 1];
    const separator = previous ? comma(previous.node.end) : -1;
    if (separator >= 0) before = text.slice(0, separator);
    if (separator >= 0) before += text.slice(separator + 1, start).replace(/\s+$/, '');
  }
  const head = before || text.slice(0, start).replace(/\r?\n[ \t]*$/, '');
  return head + text.slice(end);
}
