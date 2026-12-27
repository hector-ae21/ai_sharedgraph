import { resolve } from 'node:path';
import { DEFAULT_EXCLUDE } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { git } from '../core/exec.js';
import { currentProject, parseRemote } from '../core/project.js';
import { rememberRoot } from '../core/roots.js';
import { clean } from '../core/text.js';
import type {
  CommandContext,
  ProjectContext,
  ProjectEntry,
  ProjectId,
  Store,
  StoreConfig,
} from '../types/index.js';

/**
 * The project of the folder a command was given, or of the current folder.
 *
 * @param context - The command context. Its first positional is the folder.
 * @param path - The folder, relative to the current one.
 * @returns The project.
 * @throws `project.unknown`.
 */
export async function requireProject(
  context: CommandContext,
  path?: string,
): Promise<ProjectContext> {
  const project = await currentProject(resolve(context.cwd, path ?? '.'));
  if (project) {
    await rememberRoot(project.id, project.root);
    return project;
  }
  throw new SharedgraphError('project.unknown', 'This folder is not a project.', {
    hint: 'Run it inside a Git repository with a commit and an origin remote.',
  });
}

/**
 * The store of a project.
 *
 * @param project - Identity and remote URL of the project.
 * @returns The store, or `null` when there is none.
 */
export async function findStore(
  project: Pick<ProjectContext, 'id' | 'remote'>,
): Promise<Store | null> {
  const { resolveStore } = await import('../storage/resolve.js');
  return resolveStore(project.id, { remote: project.remote });
}

/** What to tell someone whose project has no store. */
export async function notFoundHint(): Promise<string> {
  const { NOT_FOUND_HINT } = await import('../storage/resolve.js');
  return NOT_FOUND_HINT;
}

/**
 * The failure for a store whose graph of a project was published under another
 * address, such as before its repository was renamed. Such a graph is not used.
 *
 * @param key - Identity the graph was published with.
 * @returns The error, `graph.missing`.
 */
export function oldAddress(key: string): SharedgraphError {
  return new SharedgraphError(
    'graph.missing',
    `The published graph belongs to the old address ${clean(key)}.`,
    { hint: 'Run sharedgraph build and sharedgraph publish.' },
  );
}

/**
 * The store of a project that needs one.
 *
 * @param project - Identity and remote URL of the project.
 * @returns The store.
 * @throws `store.missing`.
 */
export async function requireStore(project: Pick<ProjectContext, 'id' | 'remote'>): Promise<Store> {
  const store = await findStore(project);
  if (store) return store;
  throw new SharedgraphError('store.missing', `No store was found for ${project.id.key}.`, {
    hint: await notFoundHint(),
  });
}

/**
 * The entry of a store that names a project, matched by the identity of its URL.
 *
 * @param config - The store configuration.
 * @param id - The project.
 * @returns The name and the entry, or `null` when the project is not listed.
 */
export function findEntry(
  config: StoreConfig,
  id: ProjectId,
): { name: string; entry: ProjectEntry } | null {
  for (const [name, entry] of Object.entries(config.projects)) {
    try {
      if (parseRemote(entry.url).key === id.key) return { name, entry };
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * The entry of a project that has to be listed in the store.
 *
 * @param store - The store.
 * @param id - The project.
 * @returns The configuration of the store, the name and the entry.
 * @throws `project.unknown`.
 */
export async function requireEntry(
  store: Store,
  id: ProjectId,
): Promise<{ config: StoreConfig; name: string; entry: ProjectEntry }> {
  const config = await store.readConfig();
  const found = findEntry(config, id);
  if (found) return { config, ...found };
  throw new SharedgraphError('project.unknown', `The store does not list ${id.key}.`, {
    hint: 'Add it with sharedgraph add <repo-url>.',
  });
}

/**
 * The build settings of a project: its own values over the defaults of the store.
 * Without a store, the graph is built locally and nothing is sent to a model.
 *
 * @param config - The store configuration, when there is one.
 * @param entry - The entry of the project, when it is listed.
 * @returns Engine, model policy and exclude patterns.
 */
export function buildSettings(
  config?: StoreConfig,
  entry?: ProjectEntry,
): { engine: string; model: StoreConfig['defaults']['model']; exclude: string[] } {
  const defaults = config?.defaults ?? {
    engine: 'graphify',
    model: 'none' as const,
    exclude: [...DEFAULT_EXCLUDE],
  };
  return {
    engine: entry?.engine ?? defaults.engine,
    model: entry?.model ?? defaults.model,
    exclude: [...new Set([...defaults.exclude, ...(entry?.exclude ?? [])])],
  };
}

/**
 * How many commits of a project came after another one.
 *
 * @param root - The working tree.
 * @param commit - The older commit.
 * @returns The number of commits, or `null` when the commit is not in this clone.
 */
export async function commitsBehind(root: string, commit: string): Promise<number | null> {
  if (!/^[0-9a-f]{40,64}$/.test(commit)) return null;
  try {
    return Number(await git(['rev-list', '--count', `${commit}..HEAD`, '--'], { cwd: root }));
  } catch {
    return null;
  }
}

/** A commit as people write it. */
export function shortCommit(commit: string): string {
  return commit.slice(0, 10);
}
