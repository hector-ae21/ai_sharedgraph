import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { SharedgraphError } from '../core/errors.js';
import { withLock } from '../core/locks.js';
import { PRIVATE_FOLDER, graphDir } from '../core/paths.js';
import { effectivePolicy } from '../security/signatures.js';
import { installFolder, parseMeta, retry, sha256, verifyBundle } from '../storage/bundle.js';
import type { CopyTrust, GraphBundle, GraphMeta, ProjectId, UserConfig } from '../types/index.js';

const POINTER = 'current.json';

/** How long a command waits for another one that is changing the copy of a project. */
export const COPY_LOCK_WAIT_MS = 5 * 60 * 1000;

/**
 * The copy of a project graph held on this computer. Its folder is never
 * modified: a newer graph goes to another folder.
 *
 * @param id - The project.
 * @returns The graph, or `null` when there is no usable copy. `fetchedAt` is when
 * the copy was last installed or checked, `builtIn` is the working tree of a
 * graph that was built on this computer and the rest is what {@link CopyTrust}
 * says.
 */
export async function localGraph(
  id: ProjectId,
): Promise<
  ({ meta: GraphMeta; dir: string; fetchedAt: string; builtIn?: string } & CopyTrust) | null
> {
  try {
    const base = graphDir(id);
    const pointer = JSON.parse(await readFile(join(base, POINTER), 'utf8')) as {
      revision?: unknown;
      fetchedAt?: unknown;
      builtIn?: unknown;
      verified?: CopyTrust['verified'];
      storePolicy?: CopyTrust['storePolicy'];
    };
    const { revision, fetchedAt, builtIn, verified, storePolicy } = pointer;
    if (typeof revision !== 'string' || !/^[0-9a-f]{40,64}$/.test(revision)) return null;
    if (typeof fetchedAt !== 'string') return null;
    const dir = join(base, revision);
    const meta = parseMeta(await readFile(join(dir, 'meta.json')));
    if (meta.project.key !== id.key) return null;
    for (const file of meta.files) {
      if ((await stat(join(dir, file.path))).size !== file.bytes) return null;
    }
    return {
      meta,
      dir,
      fetchedAt,
      ...(typeof builtIn === 'string' ? { builtIn } : {}),
      ...(typeof verified?.signer === 'string' && typeof verified.key === 'string'
        ? { verified }
        : {}),
      ...(storePolicy === 'warn' || storePolicy === 'require' ? { storePolicy } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Refuses a published copy that does not meet the policy `require`: one whose
 * signature was not verified when it was fetched, or whose signer is no longer
 * trusted. Graphs built on this computer need no signature.
 *
 * @param local - The copy.
 * @param id - The project.
 * @param user - The configuration of the user.
 * @throws {@link SharedgraphError} `signature.missing` or `signature.untrusted`.
 */
export function assertTrusted(
  local: { builtIn?: string } & CopyTrust,
  id: ProjectId,
  user: UserConfig,
): void {
  if (local.builtIn || effectivePolicy(user, id, local.storePolicy) !== 'require') return;
  const hint = 'Run sharedgraph pull to fetch and verify it.';
  const { verified } = local;
  if (!verified) {
    throw new SharedgraphError(
      'signature.missing',
      'No signature was verified for the copy of the graph on this computer.',
      { hint },
    );
  }
  if (user.signing?.signers?.[verified.signer] !== verified.key) {
    throw new SharedgraphError(
      'signature.untrusted',
      'The signer of the copy of the graph on this computer is not trusted.',
      { hint },
    );
  }
}

/**
 * Makes a revision the current copy of a project, checked now.
 *
 * @param id - The project.
 * @param revision - Revision whose folder is already in place.
 * @param options - `builtIn` is the working tree of a graph built on this computer;
 * the rest is what {@link CopyTrust} says.
 */
export async function setCurrent(
  id: ProjectId,
  revision: string,
  options: { builtIn?: string } & CopyTrust = {},
): Promise<void> {
  const base = graphDir(id);
  const temporary = join(base, `${POINTER}.${randomUUID()}`);
  await mkdir(base, PRIVATE_FOLDER);
  try {
    const pointer = { revision, fetchedAt: new Date().toISOString(), ...options };
    await writeFile(temporary, JSON.stringify(pointer));
    await retry(() => rename(temporary, join(base, POINTER)));
  } finally {
    await rm(temporary, { force: true });
  }
}

/**
 * Makes a graph built on this computer the current copy of its project, as a
 * fetched one would be: the folder appears at once and then the copy switches to it.
 *
 * @param id - The project.
 * @param bundle - The graph that was built.
 * @param root - Working tree it was built from.
 * @returns The installed copy.
 * @throws {@link SharedgraphError} `graph.*` when the bundle is not valid, and `lock.busy`.
 */
export async function installBuild(
  id: ProjectId,
  bundle: GraphBundle,
  root: string,
): Promise<GraphBundle> {
  return withLock(
    `pull:${id.key}`,
    async () => {
      const previous = await localGraph(id);
      const revision = sha256(await readFile(join(bundle.dir, 'meta.json')));
      const dir = join(graphDir(id), revision);
      const meta = await installFolder(dir, async (temporary) => {
        for (const name of ['meta.json', ...bundle.meta.files.map((file) => file.path)]) {
          await copyFile(join(bundle.dir, name), join(temporary, name));
        }
        return verifyBundle(temporary);
      });
      await setCurrent(id, revision, { builtIn: root });
      await removeOldRevisions(id, [revision, previous ? basename(previous.dir) : revision]);
      return { meta, dir };
    },
    { waitMs: COPY_LOCK_WAIT_MS },
  );
}

/**
 * Removes the folders of copies that are no longer needed.
 *
 * @param id - The project.
 * @param keep - Revisions to leave in place.
 */
export async function removeOldRevisions(id: ProjectId, keep: string[]): Promise<void> {
  const base = graphDir(id);
  for (const name of await readdir(base)) {
    const revision = /^([0-9a-f]{40,64})(?:\.(?:tmp|old)-[0-9a-f-]+)?$/.exec(name)?.[1];
    if (revision && !keep.includes(revision)) {
      await rm(join(base, name), { recursive: true, force: true }).catch(() => {});
    }
  }
}
