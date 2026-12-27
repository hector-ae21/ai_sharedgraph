import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createGitStoreLayout } from '../../src/storage/git-store.js';
import type { Engine, GraphMeta, StoreConfig } from '../../src/types/index.js';
import { folder, gitIn } from '../support/sandbox.js';

export const CONFIG: StoreConfig = {
  version: 1,
  defaults: { engine: 'graphify', model: 'none', exclude: [] },
  projects: { app: { url: 'https://example.invalid/acme/app.git', branch: 'main' } },
};

/** A new bare repository. */
export function bare(): string {
  const path = folder();
  gitIn(path, 'init', '--quiet', '--bare', '--initial-branch=main');
  return path;
}

/** A new bare repository that already is a store. */
export async function newStore(config: StoreConfig = CONFIG): Promise<string> {
  const path = bare();
  await createGitStoreLayout(path, config);
  return path;
}

/** An engine that lists the sources as nodes. */
export function fakeEngine(seen: string[] = []): Engine {
  return {
    id: 'graphify',
    detect: async () => ({ command: 'fake', version: '0.9.134' }),
    supported: () => true,
    build: async ({ source, output }) => {
      const files = readdirSync(source, { recursive: true, withFileTypes: true })
        .filter((entry) => !entry.isDirectory())
        .map((entry) => relative(source, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
        .sort();
      seen.push(...files);
      mkdirSync(output, { recursive: true });
      const graphFile = join(output, 'graph.json');
      writeFileSync(graphFile, JSON.stringify({ nodes: files.map((id) => ({ id })), links: [] }));
      return { graphFile, counts: { nodes: files.length, edges: 0 } };
    },
  };
}

export function sha256(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

/** A valid `meta.json` for the given files. */
export function meta(files: Record<string, Buffer>): GraphMeta {
  return {
    formatVersion: 1,
    project: {
      host: 'example.invalid',
      owner: 'acme',
      name: 'app',
      key: 'example.invalid/acme/app',
    },
    branch: 'main',
    commit: 'a'.repeat(40),
    committedAt: '2026-01-01T00:00:00.000Z',
    builtAt: '2026-01-01T00:00:00.000Z',
    engine: { id: 'graphify', version: '0.9.134' },
    model: 'none',
    files: Object.entries(files).map(([path, content]) => ({
      path: path as 'graph.json.gz',
      bytes: content.length,
      sha256: sha256(content),
    })),
    counts: { nodes: 0, edges: 0 },
  };
}

export const GRAPH = gzipSync('{"nodes":[],"links":[]}');

/** Writes a graph branch with any entries, bypassing the checks of the store. */
export function forge(
  repository: string,
  project: string,
  entries: { name: string; content: Buffer | string; mode?: string }[],
): void {
  const plumb = (args: string[], input: Buffer | string): string =>
    execFileSync('git', args, {
      cwd: repository,
      input,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.invalid',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.invalid',
      },
    }).trim();
  const lines = entries.map(({ name, content, mode = '100644' }) => {
    const sha = plumb(['hash-object', '-w', '--no-filters', '--stdin'], content);
    return `${mode} blob ${sha}\t${name}\0`;
  });
  const tree = plumb(['mktree', '-z'], lines.join(''));
  const commit = plumb(['commit-tree', tree, '-m', 'forged'], '');
  plumb(['update-ref', `refs/heads/graph/${project}`, commit], '');
}
