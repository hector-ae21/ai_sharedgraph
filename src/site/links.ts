import { parseRemote } from '../core/project.js';
import { clean } from '../core/text.js';

/**
 * The web address of a repository named by a Git remote. Credentials, ports of
 * SSH and the `.git` suffix are left out.
 *
 * @param remote - A Git URL.
 * @returns An `https` address, `http` for an `http` remote, or `undefined` when
 * the remote does not name a host, such as a local path.
 */
export function webUrl(remote: string): string | undefined {
  try {
    const { host, owner, name } = parseRemote(remote);
    const scheme = /^(?:git\+)?http:\/\//i.test(remote.trim()) ? 'http' : 'https';
    const path = [...owner.split('/'), name].map(encodeURIComponent).join('/');
    return `${scheme}://${host}/${path}`;
  } catch {
    return undefined;
  }
}

/**
 * The name a page gives its store: the identity of its URL, or the last folder
 * of a local path, so that no folder of this computer is shown.
 *
 * @param url - URL of the store, without credentials.
 * @returns The name.
 */
export function storeName(url: string): string {
  try {
    const { host, owner, name } = parseRemote(url);
    return clean(`${host}/${owner}/${name}`);
  } catch {
    const last =
      url
        .split(/[\\/:]/)
        .filter(Boolean)
        .pop() ?? 'store';
    return clean(last.replace(/\.git$/i, '')) || 'store';
  }
}
