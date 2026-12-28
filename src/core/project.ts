import { resolve } from 'node:path';
import type { ProjectContext, ProjectId } from '../types/index.js';
import { SharedgraphError } from './errors.js';
import { runGit } from './exec.js';
import { safeSegment } from './paths.js';

const DEFAULT_PORTS: Record<string, string> = { https: '443', http: '80', git: '9418' };
const HOST =
  /^(?:[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?(?:\.[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?)*|\[[0-9a-f:.]+\])$/;

/**
 * Reads the identity of a project from a remote URL: `https`, `http`, `ssh`,
 * `git` and the `user@host:path` form. Credentials are dropped. The port is part
 * of the host only for web and `git` URLs that name a non-default one, so that
 * the SSH and HTTPS remotes of a project give the same identity.
 *
 * @param url - The remote URL.
 * @returns The identity of the project.
 * @throws {@link SharedgraphError} `project.unknown` when the URL does not name a
 * host, an owner and a repository. The message never repeats the URL.
 */
export function parseRemote(url: string): ProjectId {
  const text = url.trim();
  if (text.length === 0 || text.length > 2048 || /[\u0000-\u0020\u007f-\u009f\\]/.test(text)) {
    throw invalid();
  }
  const full = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)\/([^?#]*)(?:[?#].*)?$/i.exec(text);
  let scheme = 'ssh';
  let authority: string;
  let path: string;
  if (full) {
    scheme = (full[1] as string).toLowerCase().replace(/^git\+/, '');
    if (!['https', 'http', 'ssh', 'git'].includes(scheme)) throw invalid();
    authority = full[2] as string;
    path = full[3] as string;
  } else {
    const short = /^((?:[^/@]*@)?(?:\[[^\]/]*\]|[^/:@[\]]{2,})):(?!\/\/)(.*)$/.exec(text);
    if (!short) throw invalid();
    authority = short[1] as string;
    path = short[2] as string;
  }
  const hostAndPort = authority.slice(authority.lastIndexOf('@') + 1);
  const parts = /^(\[[^\]]*\]|[^:]*)(?::(\d{1,5}))?$/.exec(hostAndPort);
  if (!parts) throw invalid();
  const hostName = (parts[1] as string).toLowerCase().replace(/\.$/, '');
  if (!HOST.test(hostName)) throw invalid();
  const port = parts[2];
  const host =
    port && scheme !== 'ssh' && port !== DEFAULT_PORTS[scheme] ? `${hostName}:${port}` : hostName;

  const segments = path
    .replace(/^\/+|(?<!\/)\/+$/g, '')
    .replace(/\.git$/i, '')
    .split('/');
  if (
    segments.length < 2 ||
    segments.length > 21 ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    throw invalid();
  }
  const name = segments[segments.length - 1] as string;
  const owner = segments.slice(0, -1).join('/');
  const key = [host, ...segments].map(safeSegment).join('/');
  return { host, owner, name, key };
}

/**
 * A remote URL as it may be kept and shown: web URLs lose the user information,
 * other URLs only the password, and both lose the query and the fragment.
 *
 * @param url - The remote URL.
 * @returns The URL without credentials.
 */
export function withoutCredentials(url: string): string {
  return url
    .trim()
    .replace(/^(https?:\/\/)[^/?#]*@/i, '$1')
    .replace(/^([a-z][a-z0-9+.-]*:\/\/[^/?#@:]*):[^/?#]*@/i, '$1@')
    .replace(/^([a-z][a-z0-9+.-]*:\/\/[^?#]*)[?#].*$/i, '$1');
}

/**
 * The project that holds a folder. Nothing is written to it.
 *
 * @param cwd - A folder.
 * @returns The project, or `null` when the folder is not in a Git working tree
 * with a commit and an `origin` remote that {@link parseRemote} accepts.
 * @throws {@link SharedgraphError} `git.failed` when Git is too old.
 */
export async function currentProject(cwd: string): Promise<ProjectContext | null> {
  const read = async (...args: string[]): Promise<string | null> => {
    try {
      const result = await runGit(args, { cwd });
      return result.code === 0 ? result.stdout.toString('utf8').trim() : null;
    } catch (error) {
      if (error instanceof SharedgraphError) throw error;
      return null;
    }
  };
  const [tree, url] = await Promise.all([
    read('rev-parse', '--show-toplevel', 'HEAD', '--symbolic-full-name', 'HEAD'),
    read('remote', 'get-url', 'origin'),
  ]);
  const [root, head, ref] = tree?.split(/\r?\n/) ?? [];
  if (!root || !head || !url) return null;
  let id: ProjectId;
  try {
    id = parseRemote(url);
  } catch {
    return null;
  }
  return {
    id,
    remote: withoutCredentials(url),
    root: resolve(root),
    head,
    branch: ref?.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null,
  };
}

function invalid(): SharedgraphError {
  return new SharedgraphError('project.unknown', 'The remote URL does not name a repository.', {
    hint: 'Use https://host/owner/name, ssh://host/owner/name or git@host:owner/name.',
  });
}
