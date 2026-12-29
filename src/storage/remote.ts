import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { longPathHint, SharedgraphError } from '../core/errors.js';
import { git, runGit } from '../core/exec.js';
import { withLock } from '../core/locks.js';
import { PRIVATE_FOLDER, storeDir } from '../core/paths.js';
import { heldBranches } from '../core/snapshot.js';
import { clean, redact } from '../core/text.js';
import type { RunOptions, RunResult, TreeEntry } from '../types/index.js';

/** Hint shared by every "cannot reach that repository" failure. */
export const NOT_FOUND_HINT =
  'A private repository and a missing one look the same: check that it exists and that Git can sign in to it, or set the store for this owner in config.yml.';

const LIST_TIMEOUT_MS = 30_000;
const TRANSFER_TIMEOUT_MS = 300_000;
const LOCK_WAIT_MS = TRANSFER_TIMEOUT_MS;
const MAX_BRANCHES = 2000;
const MAX_BRANCH_BYTES = 64 * 1024 * 1024;
const MAX_TRANSFER_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_PARTIAL_BYTES = 1024 * 1024 * 1024;
const PARTIAL = 'blob:none';
/**
 * Remote of a partial repository. Git records a filtered fetch under the name of
 * its remote and refuses a name that is a path, so the URL cannot be the name.
 */
const PROMISOR = 'sharedgraph-store';
const MEASURE_EVERY_MS = 250;

/** Object plumbing on the local bare repository of a store, and its exchange with the remote. */
export class Remote {
  private identity: Record<string, string> | undefined;

  private constructor(
    private readonly target: string,
    private readonly dir: string,
    private readonly bounded: boolean,
    private readonly partial: boolean = false,
  ) {}

  /** What `fetch`, `push` and `ls-remote` are given. */
  private get source(): string {
    return this.partial ? PROMISOR : this.target;
  }

  /**
   * Prepares the local bare repository of a store. It does not use the network.
   *
   * @param url - Git URL or path of a local repository.
   * @param into - The Git folder to hold its objects, instead of the one under
   * the home folder. Only without it are the branches and the bytes of a
   * fetch limited, as for a store.
   * @returns The connection to the store.
   * @throws {@link SharedgraphError} `config.invalid` when `url` is not a URL or a path.
   */
  static async open(url: string, into?: string): Promise<Remote> {
    return Remote.prepared(url, into, false);
  }

  /**
   * As {@link Remote.open}, with a repository of its own that asks the server for
   * commits and trees only, and for each blob when it is needed. A server that
   * cannot filter sends everything, within a limit.
   *
   * @param url - Git URL or path of a local repository.
   * @returns The connection to the store.
   * @throws {@link SharedgraphError} `config.invalid` when `url` is not a URL or a path.
   */
  static async openPartial(url: string): Promise<Remote> {
    return Remote.prepared(url, undefined, true);
  }

  private static async prepared(
    url: string,
    into: string | undefined,
    partial: boolean,
  ): Promise<Remote> {
    if (url.trim() === '' || url.startsWith('-') || /[\u0000-\u001f]|^[a-z0-9+.-]+::/i.test(url)) {
      throw new SharedgraphError('config.invalid', 'The store URL is not a URL or a path.');
    }
    const local = !/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !/^[^/\\]{2,}:/.test(url);
    const target = local ? resolve(url) : url;
    const dir = into ?? `${storeDir(target)}${partial ? '-graphs' : ''}`;
    const remote = new Remote(target, dir, into === undefined, partial);
    await remote.locked(() => remote.prepare());
    return remote;
  }

  private async prepare(): Promise<void> {
    if (await exists(join(this.dir, 'HEAD'))) return;
    await mkdir(dirname(this.dir), PRIVATE_FOLDER);
    await git(['init', '--bare', '--quiet', this.dir]);
  }

  /**
   * The tips of every remote branch. Inside {@link withSnapshot} the remote is
   * asked once, and a successful push updates what is held.
   *
   * @returns Commit by branch name.
   */
  async branches(): Promise<Map<string, string>> {
    const held = heldBranches();
    if (!held) return this.list();
    let listing = held.get(this.target);
    if (!listing) {
      listing = this.list();
      held.set(this.target, listing);
      listing.catch(() => this.forget());
    }
    return listing;
  }

  /** Drops the held branch list, so that the next question goes to the remote. */
  forget(): void {
    heldBranches()?.delete(this.target);
  }

  /**
   * The tips of remote branches, with their objects available locally.
   *
   * @param patterns - Branch names; a trailing `*` matches a whole group.
   * @returns Commit by branch name, for the branches that exist.
   */
  async heads(...patterns: string[]): Promise<Map<string, string>> {
    const all = await this.branches();
    const wanted = (branch: string): boolean =>
      patterns.some((pattern) =>
        pattern.endsWith('*') ? branch.startsWith(pattern.slice(0, -1)) : branch === pattern,
      );
    const found = new Map([...all].filter(([branch]) => wanted(branch)));
    if (this.bounded && found.size > MAX_BRANCHES) {
      throw new SharedgraphError(
        'git.failed',
        `The store has more than ${MAX_BRANCHES} graph branches.`,
      );
    }
    const missing: string[] = [];
    for (const [branch, sha] of found) {
      const local = await this.plumb(['cat-file', '-e', `${sha}^{commit}`]);
      if (local.code !== 0) missing.push(branch);
    }
    if (missing.length === 0) return found;
    await this.locked(async () => {
      const refspecs = missing.map(
        (branch) => `+refs/heads/${branch}:refs/remotes/store/${branch}`,
      );
      try {
        await this.prepare();
        await this.receive(
          [
            '-c',
            'gc.autoDetach=false',
            'fetch',
            '--depth=1',
            this.partial ? `--filter=${PARTIAL}` : '--no-filter',
            '--quiet',
            '--no-tags',
            '--no-write-fetch-head',
            this.source,
            ...refspecs,
          ],
          this.partial
            ? MAX_PARTIAL_BYTES
            : Math.min(refspecs.length * MAX_BRANCH_BYTES, MAX_TRANSFER_BYTES),
        );
      } catch (error) {
        this.forget();
        throw error;
      }
      for (const branch of missing) {
        const sha = await this.text(['rev-parse', `refs/remotes/store/${branch}`]);
        found.set(branch, sha);
        all.set(branch, sha);
      }
    });
    return found;
  }

  /**
   * The entries of the root tree of a commit.
   *
   * @param commit - A commit held locally.
   * @returns Mode, type, object, size (blobs only) and name of each entry.
   */
  async tree(
    commit: string,
  ): Promise<{ mode: string; type: string; sha: string; size: number; name: string }[]> {
    const result = await this.checked(['ls-tree', '-l', '-z', commit]);
    return result.stdout
      .toString('utf8')
      .split('\0')
      .filter((line) => line !== '')
      .map((line) => {
        const tab = line.indexOf('\t');
        const [mode = '', type = '', sha = '', size = ''] = line.slice(0, tab).split(/ +/);
        return { mode, type, sha, size: Number(size) || 0, name: line.slice(tab + 1) };
      });
  }

  /**
   * The entries of a tree, without their sizes, which would need the blobs.
   *
   * @param tree - A tree or a commit held locally.
   * @param recursive - Also what its folders hold, with paths for names.
   * @returns The entries.
   */
  async entries(tree: string, recursive = false): Promise<TreeEntry[]> {
    const result = await this.checked(['ls-tree', '-z', ...(recursive ? ['-r', '-t'] : []), tree]);
    return result.stdout
      .toString('utf8')
      .split('\0')
      .filter((line) => line !== '')
      .map((line) => {
        const tab = line.indexOf('\t');
        const [mode = '', type = '', sha = ''] = line.slice(0, tab).split(' ');
        return { mode, type, sha, name: line.slice(tab + 1) };
      });
  }

  /**
   * Fetches, in one request, those of some blobs that are not held locally.
   *
   * @param shas - The objects.
   * @param limit - Most bytes the answer may take.
   */
  async receiveBlobs(shas: string[], limit: number): Promise<void> {
    await this.locked(async () => {
      const held = await this.text([
        'cat-file',
        '--batch-all-objects',
        '--unordered',
        '--batch-check=%(objectname)',
      ]);
      const local = new Set(held.split('\n'));
      const missing = [...new Set(shas)].filter((sha) => !local.has(sha));
      if (!missing.length) return;
      await this.receive(
        [
          '-c',
          'gc.autoDetach=false',
          '-c',
          'fetch.negotiationAlgorithm=noop',
          'fetch',
          this.source,
          '--quiet',
          '--no-tags',
          '--no-write-fetch-head',
          '--recurse-submodules=no',
          `--filter=${PARTIAL}`,
          '--stdin',
        ],
        limit,
        `${missing.join('\n')}\n`,
      );
    });
  }

  /**
   * The size of a blob held locally.
   *
   * @param sha - The object.
   * @returns Its size in bytes.
   */
  async blobSize(sha: string): Promise<number> {
    return Number(await this.text(['cat-file', '-s', sha]));
  }

  /**
   * The bytes of a blob held locally.
   *
   * @param sha - The object.
   * @param maxBytes - Largest accepted size.
   * @returns The content.
   */
  async blob(sha: string, maxBytes: number): Promise<Buffer> {
    return (await this.checked(['cat-file', 'blob', sha], { maxBytes })).stdout;
  }

  /**
   * Stores bytes as a blob, without any conversion.
   *
   * @param content - The bytes.
   * @returns The object.
   */
  async writeBlob(content: Buffer | string): Promise<string> {
    return this.text(['hash-object', '-w', '--no-filters', '--stdin'], { input: content });
  }

  /**
   * Stores a tree.
   *
   * @param entries - Its entries.
   * @returns The object.
   */
  async writeTree(entries: TreeEntry[]): Promise<string> {
    const input = entries
      .map(({ mode, type, sha, name }) => `${mode} ${type} ${sha}\t${name}\0`)
      .join('');
    return this.text(['mktree', '-z', ...(this.partial ? ['--missing'] : [])], { input });
  }

  /**
   * Stores a commit, signed with the Git identity of the user when there is one.
   *
   * @param tree - Its tree.
   * @param parent - Its parent, or `null` for a root commit.
   * @param message - Its message.
   * @returns The object.
   */
  async commit(tree: string, parent: string | null, message: string): Promise<string> {
    this.identity ??= await this.fallbackIdentity();
    const parents = parent === null ? [] : ['-p', parent];
    return this.text(['commit-tree', tree, ...parents], { input: message, env: this.identity });
  }

  /**
   * Pushes a commit to a branch.
   *
   * @param commit - The commit, or `null` to delete the branch.
   * @param branch - The remote branch.
   * @param expected - `undefined` for a fast-forward push; otherwise the commit the
   * branch must be at to be replaced, or `null` when it must not exist.
   * @throws {@link SharedgraphError} `store.conflict` when the branch moved.
   */
  async push(commit: string | null, branch: string, expected?: string | null): Promise<void> {
    const ref = `refs/heads/${branch}`;
    const lease = expected === undefined ? [] : [`--force-with-lease=${ref}:${expected ?? ''}`];
    try {
      await this.network(
        [
          ...(this.partial ? ['-c', 'pack.window=0'] : []),
          'push',
          '--porcelain',
          ...lease,
          this.source,
          `${commit ?? ''}:${ref}`,
        ],
        TRANSFER_TIMEOUT_MS,
      );
    } catch (error) {
      this.forget();
      throw error;
    }
    const held = await heldBranches()?.get(this.target);
    if (commit === null) held?.delete(branch);
    else held?.set(branch, commit);
  }

  private async list(): Promise<Map<string, string>> {
    const listed = await this.network(['ls-remote', this.source, 'refs/heads/*'], LIST_TIMEOUT_MS);
    const found = new Map<string, string>();
    for (const line of listed.stdout.toString('utf8').split('\n')) {
      const match = /^([0-9a-f]{40,64})\trefs\/heads\/(.+)$/.exec(line.trim());
      if (match) found.set(match[2] as string, match[1] as string);
    }
    return found;
  }

  /**
   * Fetches, stopping once more bytes arrive than the branches of a store may
   * take. What the store has sent so far is then deleted with its folder.
   */
  private async receive(args: string[], limit: number, input?: string): Promise<void> {
    if (!this.bounded) {
      await this.network(args, TRANSFER_TIMEOUT_MS, undefined, input);
      return;
    }
    const before = await size(this.dir);
    const exceeded = new AbortController();
    let measuring = Promise.resolve();
    const measure = async (): Promise<void> => {
      if ((await size(this.dir)) - before > limit) exceeded.abort();
    };
    const timer = setInterval(() => {
      measuring = measuring.then(measure);
    }, MEASURE_EVERY_MS);
    let failure: unknown;
    try {
      await this.network(args, TRANSFER_TIMEOUT_MS, exceeded.signal, input);
    } catch (error) {
      failure = error;
    } finally {
      clearInterval(timer);
      await measuring;
    }
    await measure();
    if (exceeded.signal.aborted) {
      await rm(this.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      throw new SharedgraphError('git.failed', 'The store sent more than a store may hold.', {
        hint: this.partial
          ? 'A server without partial fetch sends the whole store: check its size.'
          : 'Check what its branches hold.',
      });
    }
    if (failure) throw failure;
  }

  private async fallbackIdentity(): Promise<Record<string, string>> {
    const env: Record<string, string> = {};
    for (const [key, variable, fallback] of [
      ['user.name', 'NAME', 'sharedgraph'],
      ['user.email', 'EMAIL', 'sharedgraph@localhost'],
    ] as const) {
      if ((await this.plumb(['config', '--get', key])).code === 0) continue;
      for (const role of ['AUTHOR', 'COMMITTER']) {
        const name = `GIT_${role}_${variable}`;
        if (!process.env[name]) env[name] = fallback;
      }
    }
    return env;
  }

  private locked<T>(task: () => Promise<T>): Promise<T> {
    const name = this.dir.split(/[\\/]/).pop() ?? 'store';
    return withLock(`store-${name}`, task, { waitMs: LOCK_WAIT_MS });
  }

  private plumb(args: string[], options: RunOptions = {}): Promise<RunResult> {
    const named = this.partial ? ['-c', `remote.${PROMISOR}.url=${this.target}`] : [];
    return runGit([`--git-dir=${this.dir}`, ...named, ...args], options);
  }

  private async checked(args: string[], options: RunOptions = {}): Promise<RunResult> {
    const result = await this.plumb(args, options);
    if (result.code !== 0) {
      throw new SharedgraphError(
        'git.failed',
        `git ${args[0]} failed (exit ${result.code}): ${readable(result.stderr)}`,
        longPathHint(result.stderr),
      );
    }
    return result;
  }

  private async text(args: string[], options: RunOptions = {}): Promise<string> {
    return (await this.checked(args, options)).stdout.toString('utf8').trim();
  }

  /** Variables that keep Git and SSH from opening a window or asking for a password. */
  private async silent(): Promise<Record<string, string>> {
    const env: Record<string, string> = {
      GIT_ASKPASS: '',
      SSH_ASKPASS: '',
      SSH_ASKPASS_REQUIRE: 'never',
      GCM_INTERACTIVE: 'never',
    };
    const custom =
      process.env.GIT_SSH_COMMAND ||
      process.env.GIT_SSH ||
      (await this.plumb(['config', '--get', 'core.sshCommand'])).code === 0;
    if (!custom) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes';
    return env;
  }

  private async network(
    args: string[],
    timeoutMs: number,
    signal?: AbortSignal,
    input?: string,
  ): Promise<RunResult> {
    let result: RunResult;
    try {
      result = await this.plumb(
        ['-c', 'credential.interactive=never', '-c', 'core.askPass=', ...args],
        {
          timeoutMs,
          remote: true,
          env: await this.silent(),
          ...(signal && { signal }),
          ...(input !== undefined && { input }),
        },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/exceeded \d+ ms/.test(message)) {
        throw new SharedgraphError('store.offline', 'The store did not answer in time.', {
          cause: error,
        });
      }
      throw new SharedgraphError('git.failed', `git could not run: ${readable(message)}`, {
        ...(longPathHint(message) ?? { hint: 'Check that Git is installed and on PATH.' }),
        cause: error,
      });
    }
    if (result.code !== 0) throw classify(result);
    return result;
  }
}

/**
 * Turns the output of a failed `ls-remote`, `fetch` or `push` into an error.
 *
 * @param result - The outcome of Git.
 * @returns The failure with its code.
 */
export function classify(result: RunResult): SharedgraphError {
  const detail = readable(result.stderr);
  const tooLong = longPathHint(result.stderr);
  if (tooLong) {
    return new SharedgraphError('git.failed', `Git failed on the store: ${detail}`, tooLong);
  }
  const rejected = result.stdout
    .toString('utf8')
    .split('\n')
    .find((line) => line.startsWith('!\t'));
  if (rejected) {
    const moved =
      /stale info|non-fast-forward|fetch first|cannot lock|failed to lock|already exists|failed to update ref|incorrect old value/i;
    if (/unable to migrate objects/i.test(`${rejected}\n${result.stderr}`)) {
      return new SharedgraphError('store.conflict', 'The store could not take the push.', {
        hint: 'Run the command again.',
      });
    }
    return moved.test(`${rejected}\n${result.stderr}`)
      ? new SharedgraphError('store.conflict', 'The store changed while publishing.')
      : new SharedgraphError(
          'store.denied',
          `The store rejected the push: ${readable(rejected.slice(2))} ${detail}`,
          { hint: 'Check branch protection and write access in the store.' },
        );
  }
  const text = result.stderr;
  if (
    /could not resolve|failed to connect|couldn't connect|connection (refused|timed out|reset)|network is unreachable|timed out|early EOF|unexpected disconnect|SSL[ _]/i.test(
      text,
    )
  ) {
    return new SharedgraphError('store.offline', `The store cannot be reached: ${detail}`);
  }
  if (
    /repository .{0,2000}?not found|does not appear to be a git repository|project you were looking for|returned error: 404/i.test(
      text,
    )
  ) {
    return new SharedgraphError('store.missing', `The store was not found: ${detail}`, {
      hint: NOT_FOUND_HINT,
    });
  }
  if (
    /authentication failed|permission denied|access denied|could not read (username|password)|unable to get password|terminal prompts disabled|returned error: 40[13]|not allowed|could not read from remote repository/i.test(
      text,
    )
  ) {
    return new SharedgraphError('store.denied', `Access to the store was denied: ${detail}`, {
      hint: NOT_FOUND_HINT,
    });
  }
  return new SharedgraphError('git.failed', `Git failed on the store: ${detail}`);
}

function readable(text: string): string {
  return redact(clean(text.trim())).slice(0, 1000);
}

/** Bytes of the files below a folder; one that goes away meanwhile counts as none. */
async function size(folder: string): Promise<number> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const sizes = await Promise.all(
    entries.map(async (entry) => {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) return size(path);
      return stat(path).then(
        (info) => info.size,
        () => 0,
      );
    }),
  );
  return sizes.reduce((total, bytes) => total + bytes, 0);
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
