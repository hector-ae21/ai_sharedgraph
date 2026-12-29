import { basename, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isProjectName, readUserConfig } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { runGit } from '../core/exec.js';
import { withLock } from '../core/locks.js';
import { clean } from '../core/text.js';
import { graphDir } from '../core/paths.js';
import { parseRemote } from '../core/project.js';
import { effectivePolicy, enforceSignature, noteSigned } from '../security/signatures.js';
import { resolveStore } from '../storage/resolve.js';
import type {
  GraphMeta,
  LocalPointer,
  ProjectId,
  PulledGraph,
  Store,
  StoreConfig,
  StoredGraph,
} from '../types/index.js';
import {
  COPY_LOCK_WAIT_MS,
  localBranches,
  localGraph,
  pruneBuilds,
  removeOldRevisions,
  setBranches,
  setCurrent,
} from './local.js';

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
 * Brings the copies of the graphs of a project up to date. In a store with
 * folders that is every published graph of it, or that of `branch`.
 *
 * @param id - The project.
 * @param options - The store to use instead of the resolved one, and in a store
 * with folders the one branch to fetch.
 * @returns The copy of the main branch, or of `branch`, and whether it changed,
 * or `null` when there is no store or no published graph for the project.
 * `keptBuild` is set when a graph built here was kept instead of the published
 * one, `warning` when the signature policy is `warn` and the published graph does
 * not meet it or another branch could not be fetched, and `branches` says what
 * became of each branch of a store with folders.
 * @throws {@link SharedgraphError} `store.*`, `graph.*`, and `signature.*` under
 * the policy `require`; the local copy is left as it was.
 */
export async function pullGraph(
  id: ProjectId,
  options: { store?: Store; branch?: string } = {},
): Promise<PulledGraph | null> {
  return withLock(
    `pull:${id.key}`,
    async () => {
      const store = options.store ?? (await resolveStore(id));
      if (!store) return null;
      const { name, config } = await storeName(store, id);
      if (!isProjectName(name)) return null;
      if (config?.layout === 'folders') {
        return pullBranches(id, store, name, config, options.branch);
      }
      const local = await localGraph(id);
      const remote = await store.find(name);
      if (!remote) return null;
      if (!remote.meta) throw unreadable(remote);
      if (remote.meta.project.key !== id.key) return null;
      if (options.branch !== undefined && remote.meta.branch !== options.branch) return null;
      await setBranches(id, null);
      const copy = await refreshCopy(id, store, remote, local, config);
      const { pointer, ...pulled } = copy;
      const { revision, ...noted } = pointer;
      await setCurrent(id, revision, noted);
      if (copy.fetched) {
        await removeOldRevisions(id, [revision, local ? basename(local.dir) : revision]);
      }
      return answer(pulled);
    },
    { waitMs: COPY_LOCK_WAIT_MS },
  );
}

/** A graph that was brought up to date, and where it is now. */
interface Copy {
  meta: GraphMeta;
  dir: string;
  updated: boolean;
  keptBuild?: true;
  warning?: string;
  fetched: boolean;
  pointer: Omit<LocalPointer, 'fetchedAt'>;
}

function answer({ meta, dir, updated, keptBuild, warning }: Omit<Copy, 'pointer'>): PulledGraph {
  return {
    meta,
    dir,
    updated,
    ...(keptBuild && { keptBuild }),
    ...(warning === undefined ? {} : { warning }),
  };
}

function unreadable(graph: StoredGraph): SharedgraphError {
  return new SharedgraphError(
    graph.problem ?? 'graph.corrupt',
    'The graph in the store cannot be read.',
  );
}

async function pullBranches(
  id: ProjectId,
  store: Store,
  name: string,
  config: StoreConfig,
  only?: string,
): Promise<PulledGraph | null> {
  const published = (await store.graphs(name)).filter(
    (graph) => !graph.meta || graph.meta.project.key === id.key,
  );
  const wanted = published.filter((graph) => only === undefined || graph.branch === only);
  if (!wanted.length) return null;
  const main = config.projects[name]?.branch ?? (wanted[0]?.branch as string);
  const known = (await localBranches(id)) ?? { main, branches: {} };
  const current = await localGraph(id);
  const branches = { ...known.branches };
  if (current?.builtIn && current.meta.branch !== current.meta.commit) {
    branches[current.meta.branch] ??= {
      revision: basename(current.dir),
      fetchedAt: current.fetchedAt,
      builtIn: current.builtIn,
      commit: current.meta.commit,
    };
  }
  const copies: { branch: string; copy: Copy }[] = [];
  const warnings: string[] = [];
  for (const graph of wanted) {
    const branch = graph.branch as string;
    try {
      if (!graph.meta) throw unreadable(graph);
      const local = await localGraph(id, branch);
      const own = local ?? (current?.meta.branch === branch ? current : null);
      const copy = await refreshCopy(id, store, graph, own, config, branch);
      copies.push({ branch, copy });
      branches[branch] = {
        ...copy.pointer,
        commit: copy.meta.commit,
        fetchedAt: new Date().toISOString(),
        published: true,
      };
      if (copy.warning) warnings.push(copy.warning);
    } catch (error) {
      const required = branch === main || only !== undefined || wanted.length === 1;
      if (required || !(error instanceof SharedgraphError)) throw error;
      warnings.push(`${clean(branch)}: ${error.code}: ${error.message}`);
    }
  }
  const listed = new Set(published.map((graph) => graph.branch));
  for (const [branch, pointer] of Object.entries(branches)) {
    if (listed.has(branch) || !pointer.published) continue;
    if (pointer.builtIn) delete pointer.published;
    else delete branches[branch];
  }
  await setBranches(id, await pruneBuilds({ main, branches }));
  const first = copies.find(({ branch }) => branch === main) ?? copies[0];
  if (!first) return null;
  const { revision, ...noted } = first.copy.pointer;
  await setCurrent(id, revision, noted);
  await removeOldRevisions(id, [revision, ...(current ? [basename(current.dir)] : [])]);
  return {
    ...answer(first.copy),
    updated: copies.some(({ copy }) => copy.updated),
    ...(warnings.length ? { warning: warnings.join('; ') } : {}),
    branches: copies.map(({ branch, copy }) => ({
      branch,
      commit: copy.meta.commit,
      updated: copy.updated,
    })),
  };
}

/** Brings the copy of one published graph up to date, without noting it as current. */
async function refreshCopy(
  id: ProjectId,
  store: Store,
  remote: StoredGraph,
  local: Awaited<ReturnType<typeof localGraph>>,
  config: StoreConfig | undefined,
  branch?: string,
): Promise<Copy> {
  const published = remote.meta as GraphMeta;
  if (local?.builtIn && (await keepsBuild(local, published))) {
    const pointer = { revision: basename(local.dir), builtIn: local.builtIn };
    return {
      meta: local.meta,
      dir: local.dir,
      updated: false,
      keptBuild: true,
      fetched: false,
      pointer,
    };
  }
  const user = await readUserConfig();
  const policy = effectivePolicy(user, id, config?.signatures);
  let checked: { warning?: string; signer?: string } = {};
  const check = async (dir: string, meta: GraphMeta): Promise<void> => {
    checked = await enforceSignature(policy, dir, meta, id, user.signing?.signers);
  };
  const copy = async (
    revision: string,
    meta: GraphMeta,
    dir: string,
    updated: boolean,
    fetched: boolean,
  ): Promise<Copy> => {
    const { signer, warning } = checked;
    if (signer) await noteSigned(id, meta);
    const key = signer === undefined ? undefined : user.signing?.signers?.[signer];
    const same = local && basename(local.dir) === revision;
    const verified = signer && key ? { signer, key } : same ? local.verified : undefined;
    const pointer = {
      revision,
      ...(verified && { verified }),
      ...(config?.signatures && { storePolicy: config.signatures }),
    };
    return { meta, dir, updated, fetched, pointer, ...(warning ? { warning } : {}) };
  };
  if (local && basename(local.dir) === remote.revision) {
    await check(local.dir, local.meta);
    return copy(remote.revision, local.meta, local.dir, false, false);
  }
  const base = graphDir(id);
  const fetched = await store.fetch(
    remote.project,
    join(base, remote.revision),
    undefined,
    check,
    branch,
  );
  const changed = branch === undefined || !isDeepStrictEqual(local?.meta, fetched.meta);
  return copy(basename(fetched.dir), fetched.meta, fetched.dir, changed, true);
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
