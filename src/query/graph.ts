import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { SharedgraphError } from '../core/errors.js';
import { MAX_EXPANDED_BYTES, parseGraphJson } from '../storage/bundle.js';
import type { Graph, GraphEdge, GraphNode } from '../types/index.js';

const MAX_COMPRESSED = 128 * 1024 * 1024;
const MAX_SOURCE_PATH = 4096;
const expand = promisify(gunzip);

/**
 * Loads `graph.json.gz` from the folder of a bundle.
 *
 * @param dir - The folder.
 * @returns The graph, with `links` read as edges and `_src` and `_tgt` as the ends of an edge.
 * @throws {@link SharedgraphError} `graph.missing` when there is no file and `graph.corrupt`
 * when it is too large, is not gzipped JSON or does not have the shape of a graph.
 */
export async function loadGraph(dir: string): Promise<Graph> {
  let packed: Buffer;
  try {
    packed = await readFile(join(dir, 'graph.json.gz'));
  } catch (error) {
    throw new SharedgraphError('graph.missing', 'The graph file is not there.', { cause: error });
  }
  if (packed.length > MAX_COMPRESSED) throw corrupt('it is too large');
  let data: unknown;
  try {
    const text = await expand(packed, { maxOutputLength: MAX_EXPANDED_BYTES });
    data = parseGraphJson(text);
  } catch (error) {
    throw corrupt('it cannot be read', error);
  }
  return normalize(data);
}

function normalize(data: unknown): Graph {
  if (!isRecord(data)) throw corrupt('it is not an object');
  const nodes = data['nodes'];
  const edges = data['links'] ?? data['edges'];
  if (!Array.isArray(nodes) || !Array.isArray(edges)) throw corrupt('nodes or edges are missing');
  for (const node of nodes) {
    if (!isRecord(node) || typeof node['id'] !== 'string' || typeof node['label'] !== 'string') {
      throw corrupt('a node has no id or label');
    }
    assertPath(node['source_file']);
  }
  const normalized = edges.map((edge): GraphEdge => {
    if (!isRecord(edge)) throw corrupt('an edge is not an object');
    const source = edge['_src'] ?? edge['source'];
    const target = edge['_tgt'] ?? edge['target'];
    const relation = edge['relation'];
    if (typeof source !== 'string' || typeof target !== 'string' || typeof relation !== 'string') {
      throw corrupt('an edge has no ends or relation');
    }
    assertPath(edge['source_file']);
    return { ...edge, source, target, relation };
  });
  return { nodes: nodes as GraphNode[], edges: normalized };
}

function assertPath(file: unknown): void {
  if (typeof file === 'string' && file.length > MAX_SOURCE_PATH) {
    throw corrupt('a source path is too long');
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function corrupt(reason: string, cause?: unknown): SharedgraphError {
  return new SharedgraphError('graph.corrupt', `The graph is not usable: ${reason}.`, {
    hint: 'Fetch it again with sharedgraph pull.',
    cause,
  });
}
