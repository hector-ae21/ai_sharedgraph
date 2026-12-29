import { readdir, readFile } from 'node:fs/promises';
import { extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TSDocParser } from '@microsoft/tsdoc';
import ts from 'typescript';

const defaultRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const root = resolve(process.argv[2] ?? defaultRoot);
const codeRoots = ['src', 'bin', 'scripts', 'python', 'chocolatey'];
const codeExtensions = new Set(['.ts', '.js', '.mjs']);
const ignoredDirectories = new Set(['.git', '.test-build', 'build', 'dist', 'node_modules']);
/** Folders of private working notes. A plugin folder and the settings of an agent are not. */
const privateMarkers = [
  ['codex', ''],
  ['perplexity', ''],
  ['claude', 'memory'],
  ['claude', 'plans'],
  ['plans', ''],
].map((parts) => `.${parts.join('/')}`);
const allowedDirectives = new Set();
/** Which files may not name which identifiers, so that only the entry point prints. */
const reservedNames = [
  {
    in: /^src[/]cli[/]commands[/]/,
    names: new Set(['console', 'stdout', 'stderr']),
    why: 'commands return their result and never print',
  },
];
/** British forms that printed and published text spells the American way. */
const britishSpelling =
  /\b(?:organis(?:ation|ations|e|ed|es|ing)|(?:behavi|col|fav|hon|neighb)our(?:s|al|ed|ing)?|catalogue[sd]?|(?:un)?recognis(?:e|ed|es|ing)|(?:un)?(?:labell|cancell)(?:ed|ing)|modell(?:ed|ing)|unmodelling|normalis(?:e|ed|es|ing|ation)|artefacts?|licence[sd]?|analys(?:ed|ing))\b/i;
/** History and the questions as they were asked keep their words; tests hold the words this rule rejects. */
const spellingExempt =
  /^(?:CHANGELOG\.md|package-lock\.json|test\/|benchmark\/questions[-a-z]*\.yml$)/;
const textKinds = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
]);
const parser = new TSDocParser();
const violations = [];

for (const directory of codeRoots) {
  for (const path of await files(resolve(root, directory))) {
    if (!codeExtensions.has(extname(path))) continue;
    await verifyComments(path);
    await verifyStringSpelling(path);
    await verifyNames(path);
  }
}

for (const path of await files(root)) {
  const extension = extname(path);
  if (!codeExtensions.has(extension) && !['.json', '.md', '.yml', '.yaml'].includes(extension))
    continue;
  const text = await readFile(path, 'utf8');
  if (!codeExtensions.has(extension) && !spellingExempt.test(name(path)))
    verifySpelling(path, text);
  const source = text.replaceAll('\\', '/');
  for (const marker of privateMarkers) {
    if (source.includes(marker))
      violations.push(`${name(path)}: references private planning material`);
  }
}

if (violations.length > 0) {
  throw new Error(
    `Source policy violations:\n${violations.map((violation) => `- ${violation}`).join('\n')}`,
  );
}

console.log('Source comments and public-reference boundaries are valid.');

async function verifyComments(path) {
  const source = await readFile(path, 'utf8');
  for (const { pos, end, kind } of comments(path, source)) {
    const comment = source.slice(pos, end);
    const location = lineAndColumn(source, pos);
    if (allowedDirectives.has(comment.trim())) continue;
    if (kind === ts.SyntaxKind.SingleLineCommentTrivia || !comment.startsWith('/**')) {
      violations.push(`${name(path)}:${location}: only TSDoc block comments are permitted`);
      continue;
    }
    for (const message of parser.parseString(comment).log.messages) {
      violations.push(`${name(path)}:${location}: ${message.text}`);
    }
  }
}

/**
 * The comments of a source, in order. They are read around the tokens of the
 * parsed file, so that text such as `//` inside a string, a template or a regular
 * expression is not taken for a comment.
 */
function comments(path, text) {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found = new Map();
  const collect = (ranges) => {
    for (const range of ranges ?? []) found.set(range.pos, range);
  };
  const visit = (node) => {
    if (ts.isJSDoc(node)) return;
    collect(ts.getLeadingCommentRanges(text, node.pos));
    collect(ts.getTrailingCommentRanges(text, node.pos));
    collect(ts.getTrailingCommentRanges(text, node.end));
    for (const child of node.getChildren(source)) visit(child);
  };
  visit(source);
  return [...found.values()].sort((left, right) => left.pos - right.pos);
}

async function verifyStringSpelling(path) {
  const source = ts.createSourceFile(
    path,
    await readFile(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const visit = (node) => {
    if (textKinds.has(node.kind) && britishSpelling.test(node.text)) {
      const location = lineAndColumn(source.text, node.getStart(source));
      violations.push(
        `${name(path)}:${location}: British spelling "${britishSpelling.exec(node.text)[0]}"`,
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

async function verifyNames(path) {
  const rules = reservedNames.filter((rule) => rule.in.test(name(path)));
  if (rules.length === 0) return;
  const source = ts.createSourceFile(
    path,
    await readFile(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const visit = (node) => {
    for (const rule of rules) {
      if (ts.isIdentifier(node) && rule.names.has(node.text)) {
        const location = lineAndColumn(source.text, node.getStart(source));
        violations.push(`${name(path)}:${location}: "${node.text}" is reserved; ${rule.why}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

/** Escaped line breaks, as JSON writes them, do not join a word to the one before. */
function verifySpelling(path, text) {
  text.split('\n').forEach((line, index) => {
    const found = britishSpelling.exec(line.replace(/\\[nrt]/g, ' '));
    if (found) violations.push(`${name(path)}:${index + 1}: British spelling "${found[0]}"`);
  });
}

async function files(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const paths = [];
  for (const entry of entries) {
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) paths.push(...(await files(path)));
    if (entry.isFile()) paths.push(path);
  }
  return paths;
}

function lineAndColumn(source, position) {
  const before = source.slice(0, position);
  const line = before.split('\n').length;
  const lastBreak = before.lastIndexOf('\n');
  return `${line}:${position - lastBreak}`;
}

function name(path) {
  return relative(root, path).replaceAll('\\', '/');
}
