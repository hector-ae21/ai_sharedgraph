type Graph = import('../../types/site.js').SiteGraph;
type Model = import('../../types/site.js').SiteModel;

/** Numbers each node takes in the data of a graph. */
const NODE_FIELDS = 4;

/** Numbers each edge takes in the data of a graph. */
const EDGE_FIELDS = 3;

/**
 * Indexes the edges of a graph by their ends.
 *
 * @param graph - The data of the graph.
 * @returns The model.
 */
function buildModel(graph: Graph): Model {
  const count = graph.nodes.length / NODE_FIELDS;
  const [outStart, out] = byEnd(graph.edges, 0, count);
  const [intoStart, into] = byEnd(graph.edges, 1, count);
  return { graph, count, outStart, out, intoStart, into };
}

/** Edge numbers ordered by the node at one end, and where each node starts. */
function byEnd(edges: number[], end: 0 | 1, count: number): [Int32Array, Int32Array] {
  const start = new Int32Array(count + 1);
  const total = edges.length / EDGE_FIELDS;
  for (let edge = 0; edge < total; edge += 1) {
    const node = edges[edge * EDGE_FIELDS + end] as number;
    start[node + 1] = (start[node + 1] as number) + 1;
  }
  for (let node = 0; node < count; node += 1) {
    start[node + 1] = (start[node + 1] as number) + (start[node] as number);
  }
  const next = start.slice();
  const ordered = new Int32Array(total);
  for (let edge = 0; edge < total; edge += 1) {
    const node = edges[edge * EDGE_FIELDS + end] as number;
    const at = next[node] as number;
    ordered[at] = edge;
    next[node] = at + 1;
  }
  return [start, ordered];
}

/** The name of a node. */
function nameOf(model: Model, node: number): string {
  return model.graph.strings[model.graph.nodes[node * NODE_FIELDS] as number] ?? '';
}

/** The number of the file of a node, or `-1`. */
function fileOf(model: Model, node: number): number {
  return model.graph.nodes[node * NODE_FIELDS + 1] as number;
}

/** The kind of a node, or an empty string. */
function kindOf(model: Model, node: number): string {
  return model.graph.kinds[model.graph.nodes[node * NODE_FIELDS + 3] as number] ?? '';
}

/** The path of a node and its line, or an empty string. */
function placeOf(model: Model, node: number): string {
  const path = model.graph.files[fileOf(model, node)];
  if (path === undefined) return '';
  const line = model.graph.nodes[node * NODE_FIELDS + 2] as number;
  return line > 0 ? `${path}:${line}` : path;
}

/** How many edges start or end at a node. */
function degreeOf(model: Model, node: number): number {
  const out = (model.outStart[node + 1] as number) - (model.outStart[node] as number);
  return out + (model.intoStart[node + 1] as number) - (model.intoStart[node] as number);
}
