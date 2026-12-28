import { clean } from '../core/text.js';
import type { Graph, GraphNode, SiteGraph } from '../types/index.js';

/** Longest name a page shows. */
const MAX_NAME = 200;

/** A list of texts that holds each one once. */
function table(): { values: string[]; index: (value: string) => number } {
  const values: string[] = [];
  const known = new Map<string, number>();
  const index = (value: string): number => {
    let found = known.get(value);
    if (found === undefined) {
      found = values.push(value) - 1;
      known.set(value, found);
    }
    return found;
  };
  return { values, index };
}

function kindOf(node: GraphNode, name: string, path: string, line: number): string {
  if (path && line <= 1 && path.split('/').pop() === name) return 'file';
  if (node['_callable_class'] === true) return 'class';
  if (name.endsWith(')')) return name.startsWith('.') ? 'method' : 'function';
  const type = node['file_type'];
  return typeof type === 'string' && type !== 'code' ? clean(type).slice(0, MAX_NAME) : '';
}

/**
 * The part of a graph a page holds: names, files, lines, kinds and relations.
 * Nodes that carry text of the sources, such as the comments graphify keeps as
 * `rationale`, are left out with their edges, and so is every other property.
 *
 * @param graph - The graph.
 * @returns The data of the graph.
 */
export function siteGraph(graph: Graph): SiteGraph {
  const strings = table();
  const files = table();
  const kinds = table();
  const relations = table();
  const numbers = new Map<string, number>();
  const nodes: number[] = [];
  for (const node of graph.nodes) {
    if (node['file_type'] === 'rationale') continue;
    const name = clean(node.label).slice(0, MAX_NAME);
    const source = typeof node.source_file === 'string' ? node.source_file : '';
    const path = clean(source.replace(/\\/g, '/'));
    const line = Number(/\d{1,9}/.exec(String(node.source_location ?? ''))?.[0] ?? 0);
    const kind = kindOf(node, name, path, line);
    numbers.set(node.id, nodes.length / 4);
    nodes.push(strings.index(name), path ? files.index(path) : -1, line);
    nodes.push(kind ? kinds.index(kind) : -1);
  }
  const edges: number[] = [];
  for (const edge of graph.edges) {
    const source = numbers.get(edge.source);
    const target = numbers.get(edge.target);
    if (source === undefined || target === undefined) continue;
    edges.push(source, target, relations.index(clean(edge.relation).slice(0, MAX_NAME)));
  }
  return {
    strings: strings.values,
    files: files.values,
    kinds: kinds.values,
    relations: relations.values,
    nodes,
    edges,
  };
}
