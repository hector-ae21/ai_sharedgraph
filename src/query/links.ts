import { clean } from '../core/text.js';
import type { CrossLink, Graph, GraphEdge, GraphNode, GroupProject } from '../types/index.js';
import { isTestPath } from './source.js';
import { graphDefinitions } from './symbols.js';
import type { Definition, SymbolRef } from './types.js';

/** A symbol of this project that another one may use. */
export interface Exported extends SymbolRef {
  /** Steps from the function or type asked about, `0` for itself. */
  depth: number;
  /** Whether this project has more than one definition of the name. */
  repeated: boolean;
}

const USES = new Set([
  'calls',
  'indirect_call',
  'imports',
  'imports_from',
  'inherits',
  'extends',
  'implements',
  'references',
]);
const MAX_PATH = 1024;
const MAX_NAME = 200;
const IMPORTS = new Set(['imports', 'imports_from']);
const MANIFEST = /(^|\/)(package\.json|composer\.json|pyproject\.toml|Cargo\.toml|go\.mod)$/;

/**
 * What the graph of another project says about some symbols of this one.
 *
 * A link is proven when the graph writes the full name of what it uses: a PHP
 * class under a PSR-4 prefix of this project, a Java class by the path of its
 * file, or a Rust `use` path of one of its crates. A use of a node the graph
 * holds no file for, with the same name, is only a name match.
 *
 * @param other - The other graph and the name of its project.
 * @param symbols - The symbols. Only those outside a type can be proven.
 * @param packages - Package names of this project.
 * @param depth - Furthest step followed from a proven link, over calls of the other graph.
 * @returns The proven links, the name matches and the files that import a package
 * of this project.
 */
export function crossLinks(
  other: { project: string; graph: Graph },
  symbols: Exported[],
  packages: string[],
  depth: number,
): { proven: CrossLink[]; nameOnly: CrossLink[]; imports: GroupProject['imports'] } {
  const nodes = new Map(other.graph.nodes.map((node) => [node.id, node]));
  const definitions = new Map(graphDefinitions(other.graph).map((item) => [item.key, item]));
  const asked = new Set(symbols.filter((symbol) => symbol.depth === 0).map((item) => item.name));
  const proven = new Map<string, CrossLink>();
  const nameOnly = new Map<string, CrossLink>();
  const imports = new Set<string>();
  const reached: { id: string; link: CrossLink }[] = [];
  const modules = moduleLabels(packages);

  const linkOf = (edge: GraphEdge, symbol: string): CrossLink => {
    const from = definitions.get(edge.source);
    const file = slashed(edge.source_file ?? from?.file);
    const line = from?.line ?? lineOf(edge);
    return {
      project: other.project,
      name: clean(from?.name ?? file.split('/').pop() ?? '').slice(0, MAX_NAME),
      file: clean(from?.file ?? file),
      line: line || 1,
      relation: clean(edge.relation),
      symbol: clean(symbol),
      test: isTestPath(file),
    };
  };

  for (const edge of other.graph.edges) {
    if (!USES.has(edge.relation)) continue;
    const target = nodes.get(edge.target);
    if (!target || !isOutside(target)) continue;
    const file = slashed(edge.source_file);
    if (file.length > MAX_PATH || /\p{Cc}/u.test(file)) continue;
    if (IMPORTS.has(edge.relation) && modules.has(target.label) && !MANIFEST.test(file)) {
      imports.add(clean(file));
    }
    const match = symbols.find(
      (symbol) => symbol.owner === null && provenTarget(edge, target, symbol, packages),
    );
    if (match) {
      const link = { ...linkOf(edge, match.name), depth: match.depth + 1 };
      const key = `${link.file}\0${link.line}\0${link.name}\0${link.symbol}`;
      if (!proven.has(key)) {
        proven.set(key, link);
        if (definitions.has(edge.source)) reached.push({ id: edge.source, link });
      }
      continue;
    }
    const name = bareName(target.label);
    if (asked.has(name)) {
      const link = linkOf(edge, name);
      nameOnly.set(`${link.file}\0${link.line}\0${link.name}\0${name}`, link);
    }
  }

  follow(other.graph, definitions, reached, depth, (link) => {
    const key = `${link.file}\0${link.line}\0${link.name}\0${link.symbol}`;
    if (!proven.has(key)) proven.set(key, link);
  });
  const inProven = new Set([...proven.values()].map((link) => link.file));
  return {
    proven: [...proven.values()],
    nameOnly: [...nameOnly.values()],
    imports: [...imports].filter((file) => !inProven.has(file)).sort(),
  };
}

/** Walks up the calls of the other graph from the definitions that hold a proven link. */
function follow(
  graph: Graph,
  definitions: Map<string, Definition>,
  start: { id: string; link: CrossLink }[],
  depth: number,
  found: (link: CrossLink) => void,
): void {
  const into = new Map<string, GraphEdge[]>();
  for (const edge of graph.edges) {
    if (edge.relation !== 'calls' && edge.relation !== 'indirect_call') continue;
    const list = into.get(edge.target);
    if (list) list.push(edge);
    else into.set(edge.target, [edge]);
  }
  const queue = [...start].sort((a, b) => (a.link.depth as number) - (b.link.depth as number));
  const seen = new Set(queue.map((item) => item.id));
  for (let next = 0; next < queue.length; next += 1) {
    const { id, link } = queue[next] as { id: string; link: CrossLink };
    const level = (link.depth as number) + 1;
    if (level > depth) continue;
    for (const edge of into.get(id) ?? []) {
      const from = definitions.get(edge.source);
      if (!from || seen.has(edge.source)) continue;
      seen.add(edge.source);
      const step: CrossLink = {
        project: link.project,
        name: clean(from.name),
        file: clean(from.file),
        line: from.line,
        relation: 'calls',
        symbol: link.name,
        depth: level,
        test: isTestPath(from.file),
      };
      found(step);
      queue.push({ id: edge.source, link: step });
    }
  }
}

function provenTarget(
  edge: GraphEdge,
  target: GraphNode,
  symbol: Exported,
  packages: string[],
): boolean {
  const stem = symbol.file.replace(/\.[^./]+$/, '');
  if (symbol.file.endsWith('.php')) {
    return packages.some((prefix) => {
      if (!prefix.endsWith('\\') || !target.label.startsWith(prefix)) return false;
      const rest = target.label.slice(prefix.length).split('\\');
      return rest.at(-1) === symbol.name && endsWithPath(stem, rest.join('/'));
    });
  }
  if (symbol.file.endsWith('.java')) {
    const path = target.label.replaceAll('.', '/');
    return (
      target.label.includes('.') &&
      bareName(target.label) === symbol.name &&
      endsWithPath(stem, path)
    );
  }
  if (!symbol.file.endsWith('.rs')) return false;
  const segments = rustSegments(edge);
  const [root] = segments;
  if (!root || segments.at(-1) !== symbol.name) return false;
  if (!packages.some((name) => name.replaceAll('-', '_') === root)) return false;
  const module = segments.slice(1, -1).join('/');
  return !symbol.repeated || (module !== '' && endsWithPath(stem.replace(/\/mod$/, ''), module));
}

function rustSegments(edge: GraphEdge): string[] {
  const path = edge['_rust_use_module_path'] as { segments?: unknown } | undefined;
  const segments = path?.segments;
  return Array.isArray(segments) ? segments.map(String) : [];
}

/** The labels a graph gives the modules of some packages. */
function moduleLabels(packages: string[]): Set<string> {
  const labels = new Set<string>();
  for (const name of packages) {
    const mangled = name.toLowerCase().replace(/[^a-z0-9_]+/g, '_');
    labels.add(name).add(`ref_${mangled}`).add(`go_pkg_${mangled}`);
    labels.add(name.replaceAll('-', '_'));
  }
  return labels;
}

/** Whether a node stands for something the project of its graph does not define. */
function isOutside(node: GraphNode): boolean {
  return !node.source_file || node['file_type'] === 'concept' || node['external'] === true;
}

function endsWithPath(stem: string, path: string): boolean {
  return stem === path || stem.endsWith(`/${path}`);
}

function bareName(label: string): string {
  return label
    .replace(/\(.*$/s, '')
    .split(/\\|::|\.|->/)
    .pop() as string;
}

function slashed(file: unknown): string {
  return String(file ?? '').replace(/\\/g, '/');
}

function lineOf(edge: GraphEdge): number {
  return Number(/\d+/.exec(String(edge.source_location ?? ''))?.[0] ?? 0);
}
