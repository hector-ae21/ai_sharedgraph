import { readUserConfig } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { parseRemote } from '../core/project.js';
import type { ProjectId, Store } from '../types/index.js';
import { openGitStore } from './git-store.js';
import { isRememberedNotFound, rememberNotFound } from './not-found.js';

export { NOT_FOUND_HINT } from './remote.js';

/**
 * Finds the store of a project: the entry of `config.yml` for its owner or a
 * parent group, otherwise a repository named `graphs` under them on the same
 * host. It is reached over SSH first, with the user, host and port of the
 * project remote, when that remote uses SSH, and then over HTTPS.
 *
 * @param id - The project.
 * @param options - URL of the `origin` remote of the project.
 * @returns The store, or `null` when there is none. A repository that cannot be
 * read counts as none, because a private one and a missing one look the same
 * (see `NOT_FOUND_HINT`). A repository not found is remembered for a day, and
 * one that denies access for an hour.
 * @throws {@link SharedgraphError} `store.offline` when no address of a store
 * can be reached, and other failures that say nothing about whether it exists.
 */
export async function resolveStore(
  id: ProjectId,
  options: { remote?: string } = {},
): Promise<Store | null> {
  const { stores } = await readUserConfig();
  const segments = id.owner.split('/');
  const owners = segments.map((_, index) => segments.slice(0, segments.length - index).join('/'));
  for (const owner of owners) {
    const configured = stores[`${id.host}/${owner}`.toLowerCase()];
    if (configured) return openGitStore(configured);
  }
  const ssh = sshAddress(id, options.remote);
  for (const owner of owners) {
    const urls = [`https://${id.host}/${owner}/graphs.git`];
    if (ssh) urls.unshift(ssh(`${owner}/graphs.git`));
    let answered = false;
    let offline: SharedgraphError | undefined;
    for (const url of urls) {
      if (await isRememberedNotFound(url)) {
        answered = true;
        continue;
      }
      const store = await openGitStore(url);
      try {
        await store.readConfig();
        return store;
      } catch (error) {
        if (!(error instanceof SharedgraphError)) throw error;
        if (error.code === 'store.offline') {
          offline = error;
          continue;
        }
        if (error.code !== 'store.missing' && error.code !== 'store.denied') throw error;
        answered = true;
        await rememberNotFound(url, error.code);
      }
    }
    if (offline && !answered) throw offline;
  }
  return null;
}

/** How to address a path over SSH the way the project remote does, when it uses SSH. */
function sshAddress(id: ProjectId, remote?: string): ((path: string) => string) | null {
  if (!remote) return null;
  try {
    if (parseRemote(remote).key !== id.key) return null;
  } catch {
    return null;
  }
  const url = /^(?:git\+)?(ssh:\/\/[^/]+)\//i.exec(remote.trim());
  if (url) return (path) => `${url[1]}/${path}`;
  if (remote.includes('://')) return null;
  const short = /^((?:[^/@]*@)?(?:\[[^\]/]*\]|[^/:@[\]]{2,})):(\/?)/.exec(remote.trim());
  return short ? (path) => `${short[1]}:${short[2]}${path}` : null;
}
