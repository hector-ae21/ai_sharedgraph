import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { prepareGitStore } from '../../src/storage/git-store.js';
import type { Engine, GraphMeta, StoreConfig } from '../../src/types/index.js';
import { folder, gitIn } from '../support/sandbox.js';

/** Whether the suites that use a store run it with folders. */
export const FOLDERS = process.env.SHAREDGRAPH_TEST_LAYOUT === 'folders';

export const CONFIG: StoreConfig = {
  version: 1,
  ...(FOLDERS ? { layout: 'folders' as const } : {}),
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
  await prepareGitStore(path, config);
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

/**
 * Writes a graph with any entries, bypassing the checks of the store: the branch
 * of the project, or in a store with folders its folder of `main`.
 */
export function forge(
  repository: string,
  project: string,
  entries: { name: string; content: Buffer | string; mode?: string }[],
): void {
  const plumb = (args: string[], input: Buffer | string = ''): string =>
    execFileSync('git', args, {
      cwd: repository,
      input,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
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
  if (!FOLDERS) {
    const commit = plumb(['commit-tree', tree, '-m', 'forged']);
    plumb(['update-ref', `refs/heads/graph/${project}`, commit]);
    return;
  }
  const nest = (parent: string | null, [name = '', ...rest]: string[]): string => {
    const found = parent ? plumb(['ls-tree', '-z', parent]).split('\0').filter(Boolean) : [];
    const others = found.filter((line) => line.slice(line.indexOf('\t') + 1) !== name);
    const child = found.find((line) => line.slice(line.indexOf('\t') + 1) === name);
    const inner = rest.length ? nest(child?.split(/[ \t]/)[2] ?? null, rest) : tree;
    return plumb(['mktree', '-z'], [...others, `040000 tree ${inner}\t${name}`, ''].join('\0'));
  };
  let tip: string | null = null;
  try {
    tip = plumb(['rev-parse', '--verify', '--quiet', 'refs/heads/graphs']);
  } catch {
    tip = null;
  }
  const root = nest(tip, ['example.invalid', 'acme', project, '@main']);
  plumb(['update-ref', 'refs/heads/graphs', plumb(['commit-tree', root, '-m', 'forged'])]);
}

/** The refs that hold graphs, as a pattern of a hook. */
export const GRAPH_REFS = FOLDERS ? 'refs/heads/graphs' : 'refs/heads/graph/*';

/** What names the graph of a project of `example.invalid/acme` in a repository. */
export function graphRef(project: string): string {
  return FOLDERS ? `graphs:example.invalid/acme/${project}/@main` : `graph/${project}`;
}

/** The projects that have a graph in a store, ordered. */
export function held(repository: string): string[] {
  if (FOLDERS) {
    return gitIn(repository, 'ls-tree', '-r', '--name-only', 'graphs')
      .split('\n')
      .filter((path) => path.endsWith('/meta.json'))
      .map((path) => path.split('/').at(-3) as string)
      .sort();
  }
  return gitIn(repository, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/graph/*')
    .split('\n')
    .filter(Boolean)
    .map((ref) => ref.slice('graph/'.length));
}

/** Puts the graph of one project in the place of that of another, as a push by hand would. */
export function copyGraph(repository: string, from: string, to: string): void {
  if (!FOLDERS) {
    gitIn(repository, 'update-ref', `refs/heads/graph/${to}`, `refs/heads/graph/${from}`);
    return;
  }
  const names = ['meta.json', 'meta.json.sig', 'graph.json.gz', 'report.md'];
  const entries = names.flatMap((name) => {
    try {
      const path = `${graphRef(from)}/${name}`;
      return [{ name, content: execFileSync('git', ['show', path], { cwd: repository }) }];
    } catch {
      return [];
    }
  });
  forge(repository, to, entries);
}
