import { basename, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isProjectName, readUserConfig } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { runGit } from '../core/exec.js';
import { withLock } from '../core/locks.js';
import { graphDir } from '../core/paths.js';
import { parseRemote } from '../core/project.js';
import { effectivePolicy, enforceSignature, noteSigned } from '../security/signatures.js';
import { resolveStore } from '../storage/resolve.js';
import type { GraphMeta, ProjectId, Store, StoreConfig } from '../types/index.js';
import { COPY_LOCK_WAIT_MS, localGraph, removeOldRevisions, setCurrent } from './local.js';

/**
 * Whether a graph built on this computer stays instead of a published one: it is
 * the published graph itself, or the published commit is in its history. When the
 * working tree cannot tell, the published graph wins.
 *
 * @param local - The copy held on this computer.
 * @param published - Metadata of the published graph.
 * @returns Whether the local build is kept.
 */
export async function keepsBuild(
  local: { meta: GraphMeta; builtIn?: string },
  published: GraphMeta,
): Promise<boolean> {
  if (!local.builtIn) return false;
  if (isDeepStrictEqual(local.meta, published)) return true;
  try {
    const { code } = await runGit(
      ['merge-base', '--is-ancestor', published.commit, local.meta.commit],
      {
        cwd: local.builtIn,
      },
    );
    return code === 0;
  } catch {
    return false;
  }
}

/**
 * Brings the copy of a project graph up to date.
 *
 * @param id - The project.
 * @param options - The store to use instead of the resolved one.
 * @returns The local copy and whether it changed, or `null` when there is no
 * store or no published graph for the project. `keptBuild` is set when a graph
 * built here was kept instead of the published one, and `warning` when the
 * signature policy is `warn` and the published graph does not meet it.
 * @throws {@link SharedgraphError} `store.*`, `graph.*`, and `signature.*` under
 * the policy `require`; the local copy is left as it was.
 */
export async function pullGraph(
  id: ProjectId,
  options: { store?: Store } = {},
): Promise<{
  meta: GraphMeta;
  dir: string;
  updated: boolean;
  keptBuild?: true;
  warning?: string;
} | null> {
  return withLock(
    `pull:${id.key}`,
    async () => {
      const local = await localGraph(id);
      const store = options.store ?? (await resolveStore(id));
      if (!store) return null;
      const { name, config } = await storeName(store, id);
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
      if (local?.builtIn && (await keepsBuild(local, remote.meta))) {
        await setCurrent(id, basename(local.dir), { builtIn: local.builtIn });
        return { meta: local.meta, dir: local.dir, updated: false, keptBuild: true as const };
      }
      const user = await readUserConfig();
      const policy = effectivePolicy(user, id, config?.signatures);
      let checked: { warning?: string; signer?: string } = {};
      const check = async (dir: string, meta: GraphMeta): Promise<void> => {
        checked = await enforceSignature(policy, dir, meta, id, user.signing?.signers);
      };
      const current = async (revision: string, meta: GraphMeta): Promise<{ warning?: string }> => {
        const { signer, warning } = checked;
        if (signer) await noteSigned(id, meta);
        const key = signer === undefined ? undefined : user.signing?.signers?.[signer];
        const same = local && basename(local.dir) === revision;
        const verified = signer && key ? { signer, key } : same ? local.verified : undefined;
        await setCurrent(id, revision, {
          ...(verified && { verified }),
          ...(config?.signatures && { storePolicy: config.signatures }),
        });
        return warning ? { warning } : {};
      };
      if (local && basename(local.dir) === remote.revision) {
        await check(local.dir, local.meta);
        const noted = await current(remote.revision, local.meta);
        return { meta: local.meta, dir: local.dir, updated: false, ...noted };
      }
      const base = graphDir(id);
      const fetched = await store.fetch(name, join(base, remote.revision), undefined, check);
      const revision = basename(fetched.dir);
      const noted = await current(revision, fetched.meta);
      await removeOldRevisions(id, [revision, local ? basename(local.dir) : revision]);
      return { meta: fetched.meta, dir: fetched.dir, updated: true, ...noted };
    },
    { waitMs: COPY_LOCK_WAIT_MS },
  );
}

async function storeName(
  store: Store,
  id: ProjectId,
): Promise<{ name: string; config?: StoreConfig }> {
  try {
    const config = await store.readConfig();
    const found = Object.entries(config.projects).find(([, entry]) => keyOf(entry.url) === id.key);
    return { name: found?.[0] ?? id.name, config };
  } catch (error) {
    if (!(error instanceof SharedgraphError) || error.code !== 'store.missing') throw error;
  }
  return { name: id.name };
}

function keyOf(url: string): string | null {
  try {
    return parseRemote(url).key;
  } catch {
    return null;
  }
}
