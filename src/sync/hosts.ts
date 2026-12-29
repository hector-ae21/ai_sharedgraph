import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { SharedgraphError } from '../core/errors.js';
import { runGit } from '../core/exec.js';
import { PRIVATE_FOLDER, home } from '../core/paths.js';
import { parseRemote } from '../core/project.js';
import { ownerOfStore } from '../storage/layout.js';

const TIMEOUT_MS = 30_000;
const MAX_PAGES = 100;
const MAX_PAGE_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const UNSUPPORTED = new Set([
  'bitbucket.org',
  'codeberg.org',
  'dev.azure.com',
  'ssh.dev.azure.com',
]);
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const PATTERN_HINT = 'List the branches by name or pattern under branches in sharedgraph.yml.';

/** One way the branches of a repository may be asked for. */
interface Api {
  /** First page to ask for. */
  url: string;
  /** Whether the host filters the protected branches itself. */
  filtered: boolean;
}

/** An answer of a host. */
interface Page {
  status: number;
  entries: { name: string; protected?: boolean }[] | null;
  next: string | null;
}

/**
 * The names of the protected branches of a project, as its host tells them:
 * GitHub, GitHub Enterprise or GitLab, also under a path of its host. Every page
 * is read. The credential Git uses for that host is sent to it over HTTPS and to
 * no other, and no redirect to another origin is followed.
 *
 * @param url - URL of the project.
 * @param store - URL of the store: `SHAREDGRAPH_READ_TOKEN` is sent only to its host.
 * @returns The names. It is empty when the host names none.
 * @throws {@link SharedgraphError} when the answer cannot be read in full. Its
 * message holds no credential.
 */
export async function protectedBranches(url: string, store: string): Promise<string[]> {
  const id = parseRemote(url);
  const web = /^https?:\/\//i.test(url.trim()) ? new URL(url.trim()) : null;
  const origin = web ? web.origin : `https://${id.host}`;
  const hostname = new URL(origin).hostname;
  if (origin.startsWith('http:') && !LOOPBACK.has(hostname)) {
    throw unreadable(`${id.host} is not reached over HTTPS.`);
  }
  if (UNSUPPORTED.has(hostname)) throw unsupported(id.host);
  const segments = [...id.owner.split('/'), id.name];
  const token = await credential(origin, segments.join('/'), ownerOfStore(store));
  let denied = false;
  for (const api of candidates(origin, hostname, segments)) {
    const first = await page(api.url, token);
    if (first.status === 401 || first.status === 403) {
      denied = true;
      continue;
    }
    if (first.status === 404 || (first.status === 200 && !first.entries)) continue;
    if (first.status !== 200) throw unreadable(`${id.host} answered ${first.status}.`);
    return collect(api, first, token, id.host);
  }
  if (denied) {
    throw unreadable(
      `${id.host} denied access to the branches.`,
      'Check that Git can sign in to it with a token that can read the branches.',
    );
  }
  if (hostname === 'github.com' || hostname === 'gitlab.com') {
    throw unreadable(`${id.host} does not show the repository.`, 'Check access to it.');
  }
  throw unsupported(id.host);
}

function candidates(origin: string, hostname: string, segments: string[]): Api[] {
  const github = (base: string): Api => ({
    url: `${base}/repos/${segments.map(encodeURIComponent).join('/')}/branches?protected=true&per_page=100`,
    filtered: true,
  });
  const gitlab = (depth: number): Api => ({
    url: `${[origin, ...segments.slice(0, depth)].join('/')}/api/v4/projects/${encodeURIComponent(
      segments.slice(depth).join('/'),
    )}/repository/branches?per_page=100`,
    filtered: false,
  });
  if (hostname === 'github.com') return [github('https://api.github.com')];
  if (hostname === 'gitlab.com') return [gitlab(0)];
  const found = [gitlab(0)];
  if (segments.length === 2) found.push(github(`${origin}/api/v3`));
  for (let depth = 1; depth <= segments.length - 2; depth += 1) found.push(gitlab(depth));
  return found;
}

async function collect(
  api: Api,
  first: Page,
  token: string | null,
  host: string,
): Promise<string[]> {
  const names: string[] = [];
  let current = first;
  for (let pages = 1; ; pages += 1) {
    for (const entry of current.entries ?? []) {
      if (api.filtered || entry.protected === true) names.push(entry.name);
    }
    if (!current.next) return names;
    if (pages >= MAX_PAGES || new URL(current.next, api.url).origin !== new URL(api.url).origin) {
      throw unreadable(`${host} did not give the whole list of branches.`);
    }
    current = await page(new URL(current.next, api.url).href, token);
    if (current.status !== 200 || !current.entries) {
      throw unreadable(`${host} did not give the whole list of branches.`);
    }
  }
}

async function page(url: string, token: string | null): Promise<Page> {
  let target = new URL(url);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'sharedgraph',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  try {
    for (let hop = 0; ; hop += 1) {
      const response = await fetch(target, {
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel();
        const next = new URL(location, target);
        if (next.origin !== target.origin || hop >= MAX_REDIRECTS) {
          throw unreadable(`${target.host} redirected elsewhere, which is not followed.`);
        }
        target = next;
        continue;
      }
      const link = /<([^>]+)>\s*;\s*rel="next"/.exec(response.headers.get('link') ?? '');
      return {
        status: response.status,
        entries: response.status === 200 ? branchList(await body(response)) : null,
        next: link?.[1] ?? null,
      };
    }
  } catch (error) {
    if (error instanceof SharedgraphError) throw error;
    throw unreadable(`${target.host} cannot be read.`);
  }
}

async function body(response: Response): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > MAX_PAGE_BYTES) throw unreadable('The host sent a list that is too large.');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function branchList(text: string): Page['entries'] {
  try {
    const value: unknown = JSON.parse(text);
    const valid =
      Array.isArray(value) &&
      value.every((item) => typeof (item as { name?: unknown } | null)?.name === 'string');
    return valid ? (value as NonNullable<Page['entries']>) : null;
  } catch {
    return null;
  }
}

/** The token Git would use for a repository, asked without ever prompting. */
async function credential(
  origin: string,
  path: string,
  storeOwner: string | undefined,
): Promise<string | null> {
  const { protocol, host } = new URL(origin);
  const read = process.env.SHAREDGRAPH_READ_TOKEN;
  if (read && storeOwner?.split('/')[0] === host) return read;
  await mkdir(home(), PRIVATE_FOLDER);
  try {
    const result = await runGit(
      ['-c', 'credential.interactive=never', '-c', 'core.askPass=', 'credential', 'fill'],
      {
        cwd: home(),
        remote: true,
        timeoutMs: TIMEOUT_MS,
        env: { GIT_ASKPASS: '', SSH_ASKPASS: '', GIT_CEILING_DIRECTORIES: dirname(home()) },
        input: `protocol=${protocol.slice(0, -1)}\nhost=${host}\npath=${path}.git\n\n`,
      },
    );
    if (result.code !== 0) return null;
    const password = /^password=(.+)$/m.exec(result.stdout.toString('utf8'))?.[1]?.trim();
    return password && /^[\x21-\x7e]+$/.test(password) ? password : null;
  } catch {
    return null;
  }
}

function unsupported(host: string): SharedgraphError {
  return unreadable(`The protected branches of ${host} cannot be asked for.`, PATTERN_HINT);
}

function unreadable(message: string, hint?: string): SharedgraphError {
  return new SharedgraphError('git.failed', message, hint ? { hint } : {});
}
