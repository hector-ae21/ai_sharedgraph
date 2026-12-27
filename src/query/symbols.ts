import type { Graph, GraphNode } from '../types/index.js';
import { isTestPath } from './source.js';
import type { Definition, ParsedQuery, SymbolMatch } from './types.js';

const MAX_NAME = 200;
const UNREADABLE = /[\s\p{C}\p{Default_Ignorable_Code_Point}]/u;
const OPERATOR = /^operator (?:(?:new|delete)(?:\[\])?|[A-Za-z_]\w*[*&]?)$/;

/**
 * Splits a query such as `name`, `name@file`, `Class::method`, `$object->method`,
 * `parse::<u8>` or `new Widget`.
 *
 * @param query - The query as written.
 * @returns Its parts, without parentheses or generic arguments.
 */
export function parseQuery(query: string): ParsedQuery {
  const at = query.indexOf('@', 1);
  const file = at < 0 ? null : query.slice(at + 1).replace(/\\/g, '/') || null;
  let text = (at < 0 ? query : query.slice(0, at)).trim();
  let construct = /^new\s+/.test(text);
  text = text.replace(/^new\s+/, '').replace(/\(.*$/s, '');
  for (let previous = ''; previous !== text;) {
    previous = text;
    text = text.replace(/(?<!-)<(?:[^<>]|->|=>)*>/g, '');
  }
  const parts = text.split(/\?->|->|\?\.|::|\.|\\/).filter((part) => part.trim() !== '');
  let name = (parts.pop() ?? '').trim();
  let qualifier = parts.pop()?.trim().replace(/^\$/, '') || null;
  if (qualifier && /^(__construct|constructor)$/.test(name)) {
    [name, qualifier, construct] = [qualifier, null, true];
  }
  return { name, qualifier, file, construct };
}

/**
 * The functions and types of a graph.
 *
 * @param graph - The graph.
 * @returns One definition for each node that has a file and can be called.
 */
export function graphDefinitions(graph: Graph): Definition[] {
  const labels = new Map(graph.nodes.map((node) => [node.id, node.label]));
  const owners = new Map<string, string>();
  for (const edge of graph.edges) {
    if (edge.relation !== 'method') continue;
    const label = labels.get(edge.source);
    const owner = label === undefined ? null : bareName(label);
    if (owner !== null) owners.set(edge.target, owner);
  }
  const found: Definition[] = [];
  for (const node of graph.nodes) {
    const definition = toDefinition(node, owners.get(node.id) ?? null);
    if (definition) found.push(definition);
  }
  return found;
}

/**
 * The definitions that match a query.
 *
 * @param graph - The graph.
 * @param query - As for {@link parseQuery}.
 * @param options - Whether definitions in tests count.
 * @returns The matches, ordered by file and line.
 */
export function findSymbols(
  graph: Graph,
  query: string,
  options: { tests: boolean },
): SymbolMatch[] {
  const production = graphDefinitions(graph).filter(
    (definition) => options.tests || !isTestPath(definition.file),
  );
  return matchDefinitions(production, parseQuery(query));
}

/**
 * The definitions that match the parts of a query. An exact name wins over one
 * that differs in case, and functions win over types unless a construction is asked.
 *
 * @param definitions - Candidates.
 * @param query - The parsed query.
 * @returns The matches, ordered by file and line.
 */
export function matchDefinitions(definitions: Definition[], query: ParsedQuery): Definition[] {
  const lower = query.name.toLowerCase();
  let found = definitions.filter(
    (definition) =>
      definition.name.toLowerCase() === lower &&
      (query.file === null || definition.file.includes(query.file)),
  );
  const exact = found.filter((definition) => definition.name === query.name);
  if (exact.length) found = exact;
  if (query.qualifier !== null) {
    const qualifier = query.qualifier.toLowerCase();
    found = found.filter((definition) => {
      const stem =
        definition.file
          .split('/')
          .pop()
          ?.replace(/\.[^.]*$/, '') ?? '';
      return definition.owner?.toLowerCase() === qualifier || stem.toLowerCase() === qualifier;
    });
  }
  const wanted = query.construct ? 'class' : 'function';
  const preferred = found.filter((definition) => definition.kind === wanted);
  return (preferred.length ? preferred : found).sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line,
  );
}

function toDefinition(node: GraphNode, owner: string | null): Definition | null {
  if (typeof node.source_file !== 'string' || !node.source_file) return null;
  const callable = node.label.endsWith(')');
  if (!callable && node['_callable_class'] !== true) return null;
  const line = Number(/\d+/.exec(String(node.source_location ?? ''))?.[0] ?? 0);
  const name = bareName(node.label);
  if (!name || line < 1) return null;
  return {
    key: node.id,
    name,
    owner: callable ? owner : null,
    file: node.source_file.replace(/\\/g, '/'),
    line,
    kind: callable ? 'function' : 'class',
  };
}

/**
 * The name in a label, or `null` when it could be read as anything but the name
 * of a symbol: it holds white space, control or invisible characters, or is very
 * long. C++ operators named with a second word are accepted.
 */
function bareName(label: string): string | null {
  const name = label
    .replace(/^\./, '')
    .replace(/\(.*$/s, '')
    .split(/::|->|\./)
    .pop() as string;
  if (name.length > MAX_NAME) return null;
  return OPERATOR.test(name) || !UNREADABLE.test(name) ? name : null;
}
