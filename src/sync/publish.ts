import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { SharedgraphError } from '../core/errors.js';
import { runGit } from '../core/exec.js';
import { takeWarnings } from '../storage/git-store.js';
import type { GraphBundle, GraphMeta, Store } from '../types/index.js';

const ATTEMPTS = 4;

/**
 * Publishes a graph unless the store already has one of the same commit or of a
 * newer one: a commit that descends from it or, when the repository the bundle
 * was built from cannot decide that, one committed later. A graph in the store
 * that is corrupt, or that belongs to another address of the project, is replaced.
 *
 * @param store - The store.
 * @param name - Name of the project inside the store.
 * @param bundle - The graph to publish.
 * @param options - `force` publishes even when the store is the same or newer.
 * `replaces` is a revision to replace even when its commit looks newer, for a
 * caller that knows the branch has moved away from it; any other revision is
 * compared as usual.
 * @returns The revision left in the store, the one it replaced, why nothing was
 * published when that is the case, and what else the user should know.
 * @throws {@link SharedgraphError} `graph.version` when the store holds a graph
 * of a newer format, and `store.conflict` when the store keeps changing.
 */
export async function publishGraph(
  store: Store,
  name: string,
  bundle: GraphBundle,
  options: { force?: boolean; replaces?: string } = {},
): Promise<{
  revision: string;
  replaced: string | null;
  skipped?: 'remote-newer' | 'same';
  warnings: string[];
}> {
  for (let attempt = 1; ; attempt += 1) {
    const current = await store.find(name);
    const warnings: string[] = [];
    if (current && !current.meta) {
      if (current.problem === 'graph.version') {
        throw new SharedgraphError(
          'graph.version',
          'The graph in the store has a newer format and was left as it is.',
          { hint: 'Update Sharedgraph.' },
        );
      }
      warnings.push('The graph in the store could not be read and was replaced.');
    } else if (current?.meta && current.meta.project.key !== bundle.meta.project.key) {
      const old = current.meta.project.key;
      warnings.push(`The graph in the store belonged to ${old} and was replaced.`);
    } else if (current?.meta && !options.force && current.revision !== options.replaces) {
      const skipped =
        current.meta.commit === bundle.meta.commit
          ? 'same'
          : (await isNewer(current.meta, bundle))
            ? 'remote-newer'
            : undefined;
      if (skipped) return { revision: current.revision, replaced: null, skipped, warnings };
    }
    const replaced = current?.revision ?? null;
    try {
      const revision = await store.publish(name, bundle, replaced);
      return { revision, replaced, warnings: [...warnings, ...takeWarnings(store, name)] };
    } catch (error) {
      const moved = error instanceof SharedgraphError && error.code === 'store.conflict';
      if (!moved || attempt >= ATTEMPTS) throw error;
    }
  }
}

async function isNewer(remote: GraphMeta, bundle: GraphBundle): Promise<boolean> {
  return (
    (await descends(bundle, remote.commit)) ??
    Date.parse(remote.committedAt) > Date.parse(bundle.meta.committedAt)
  );
}

/** Whether `commit` descends from the commit of the bundle, or `null` when unknown. */
async function descends(bundle: GraphBundle, commit: string): Promise<boolean | null> {
  let root: unknown;
  try {
    const text = await readFile(join(dirname(bundle.dir), 'source.json'), 'utf8');
    root = (JSON.parse(text) as { root?: unknown }).root;
  } catch {
    return null;
  }
  if (typeof root !== 'string') return null;
  try {
    const { code } = await runGit(['merge-base', '--is-ancestor', bundle.meta.commit, commit], {
      cwd: root,
    });
    return code === 0 ? true : code === 1 ? false : null;
  } catch {
    return null;
  }
}
