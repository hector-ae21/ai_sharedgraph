import { basename, join } from 'node:path';
import { isProjectName } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { runGit } from '../core/exec.js';
import { withLock } from '../core/locks.js';
import { graphDir } from '../core/paths.js';
import { parseRemote } from '../core/project.js';
import { resolveStore } from '../storage/resolve.js';
import type { GraphMeta, ProjectId, Store } from '../types/index.js';
import { COPY_LOCK_WAIT_MS, localGraph, removeOldRevisions, setCurrent } from './local.js';

/**
 * Whether a graph built on this computer stays instead of a published one: the
 * published commit is in its history. When the working tree cannot tell, the
 * published graph wins.
 *
 * @param local - The copy held on this computer.
 * @param published - Commit of the published graph.
 * @returns Whether the local build is kept.
 */
export async function keepsBuild(
  local: { meta: GraphMeta; builtIn?: string },
  published: string,
): Promise<boolean> {
  if (!local.builtIn) return false;
  try {
    const { code } = await runGit(['merge-base', '--is-ancestor', published, local.meta.commit], {
      cwd: local.builtIn,
    });
    return code === 0;
  } catch {
    return false;
  }
}

/**
 * Brings the copy of a project graph up to date.
 *
 * @param id - The project.
 * @param options - The store to use instead of the resolved one, and the age
 * under which the local copy is returned without using the network.
 * @returns The local copy and whether it changed, or `null` when there is no
 * store or no published graph for the project. `keptBuild` is set when a graph
 * built here was kept instead of the published one.
 * @throws {@link SharedgraphError} `store.*` and `graph.*`; the local copy is
 * left as it was.
 */
export async function pullGraph(
  id: ProjectId,
  options: { store?: Store; maxAgeMs?: number } = {},
): Promise<{ meta: GraphMeta; dir: string; updated: boolean; keptBuild?: true } | null> {
  return withLock(
    `pull:${id.key}`,
    async () => {
      const local = await localGraph(id);
      if (local && options.maxAgeMs !== undefined) {
        const age = Date.now() - Date.parse(local.fetchedAt);
        if (age >= 0 && age < options.maxAgeMs) {
          return { meta: local.meta, dir: local.dir, updated: false };
        }
      }
      const store = options.store ?? (await resolveStore(id));
      if (!store) return null;
      const name = await storeName(store, id);
      if (!isProjectName(name)) return null;
      const remote = await store.find(name);
      if (!remote) return null;
      if (!remote.meta) {
        throw new SharedgraphError(
          remote.problem ?? 'graph.corrupt',
          'The graph in the store cannot be read.',
        );
      }
      if (remote.meta.project.key !== id.key) return null;
      if (local?.builtIn && (await keepsBuild(local, remote.meta.commit))) {
        await setCurrent(id, basename(local.dir), { builtIn: local.builtIn });
        return { meta: local.meta, dir: local.dir, updated: false, keptBuild: true as const };
      }
      if (local && basename(local.dir) === remote.revision) {
        await setCurrent(id, remote.revision);
        return { meta: local.meta, dir: local.dir, updated: false };
      }
      const base = graphDir(id);
      const fetched = await store.fetch(name, join(base, remote.revision));
      const revision = basename(fetched.dir);
      await setCurrent(id, revision);
      await removeOldRevisions(id, [revision, local ? basename(local.dir) : revision]);
      return { meta: fetched.meta, dir: fetched.dir, updated: true };
    },
    { waitMs: COPY_LOCK_WAIT_MS },
  );
}

async function storeName(store: Store, id: ProjectId): Promise<string> {
  try {
    const { projects } = await store.readConfig();
    const found = Object.entries(projects).find(([, entry]) => keyOf(entry.url) === id.key);
    if (found) return found[0];
  } catch (error) {
    if (!(error instanceof SharedgraphError) || error.code !== 'store.missing') throw error;
  }
  return id.name;
}

function keyOf(url: string): string | null {
  try {
    return parseRemote(url).key;
  } catch {
    return null;
  }
}
