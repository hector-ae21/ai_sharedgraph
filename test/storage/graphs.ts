import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { GraphBundle, GraphMeta, StoreConfig } from '../../src/types/index.js';
import { folder, gitIn } from '../support/sandbox.js';
import { bare, sha256 } from './fixtures.js';

/** A bare repository that accepts partial fetches, as hosted servers do. */
export function server(): string {
  const path = bare();
  gitIn(path, 'config', 'uploadpack.allowFilter', 'true');
  return path;
}

/** A store configuration with folders that lists the projects by their URL. */
export function folders(
  urls: Record<string, string>,
  extra: Partial<StoreConfig> = {},
): StoreConfig {
  const projects = Object.fromEntries(
    Object.entries(urls).map(([name, url]) => [name, { url, branch: 'main' }]),
  );
  return {
    version: 1,
    defaults: { engine: 'graphify', model: 'none', exclude: [] },
    projects,
    layout: 'folders',
    ...extra,
  };
}

/** A valid bundle of a project of `example.invalid/acme`. */
export function bundle(name: string, options: Partial<GraphMeta> = {}): GraphBundle {
  const dir = folder();
  const graph = gzipSync(
    JSON.stringify({ nodes: [{ id: `${name}:${options.branch ?? 'main'}` }], links: [] }),
  );
  const meta: GraphMeta = {
    formatVersion: 1,
    project: {
      host: 'example.invalid',
      owner: 'acme',
      name,
      key: `example.invalid/acme/${name.toLowerCase()}`,
    },
    branch: 'main',
    commit: 'a'.repeat(40),
    committedAt: '2026-01-01T00:00:00.000Z',
    builtAt: '2026-01-01T00:00:00.000Z',
    engine: { id: 'graphify', version: '0.9.134' },
    model: 'none',
    files: [{ path: 'graph.json.gz', bytes: graph.length, sha256: sha256(graph) }],
    counts: { nodes: 1, edges: 0 },
    ...options,
  };
  writeFileSync(join(dir, 'graph.json.gz'), graph);
  writeFileSync(join(dir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
  return { meta, dir };
}

export const url = (path: string): string => `https://example.invalid/acme/${path}.git`;
