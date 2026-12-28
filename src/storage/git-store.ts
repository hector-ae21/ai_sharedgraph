import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { formatStoreConfig, isProjectName, parseStoreConfig } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { redact } from '../core/text.js';
import type { GraphBundle, GraphMeta, Store, StoreConfig, StoredGraph } from '../types/index.js';
import {
  BundleError,
  MAX_FILE_BYTES,
  SIGNATURE_FILE,
  installFolder,
  isBundleFile,
  parseMeta,
  verifyBundle,
} from './bundle.js';
import { forgetNotFound } from './not-found.js';
import { renderReadme } from './readme.js';
import { Remote } from './remote.js';

const CONFIG = 'sharedgraph.yml';
const README = 'README.md';
const MAIN_ATTEMPTS = 5;
const MAX_CONFIG_BYTES = 1024 * 1024;

type TreeEntry = Parameters<Remote['writeTree']>[0][number];

/**
 * Opens a store kept in a Git repository. The network is used by its methods,
 * not by this function.
 *
 * @param url - Git URL or path of a local repository.
 * @returns The store.
 * @throws {@link SharedgraphError} `config.invalid` when `url` is not usable.
 */
export async function openGitStore(url: string): Promise<Store> {
  return new GitStore(redact(url), await Remote.open(url));
}

/**
 * Turns an empty repository into a store by committing `sharedgraph.yml` and the
 * README to `main`. A repository that already is a store is left as it is. The
 * repository must exist.
 *
 * @param url - Git URL or path of a local repository.
 * @param config - The configuration of the new store.
 * @param options - `dryRun` only looks at the repository.
 * @returns `created` when the repository was empty, `existing` when it already
 * is a store.
 * @throws {@link SharedgraphError} `store.conflict` when the repository holds
 * something else, and `config.invalid` when its `sharedgraph.yml` is not valid.
 */
export async function prepareGitStore(
  url: string,
  config: StoreConfig,
  options: { dryRun?: boolean } = {},
): Promise<'created' | 'existing'> {
  const text = formatStoreConfig(config);
  const remote = await Remote.open(url);
  for (let attempt = 1; ; attempt += 1) {
    if ((await remote.branches()).size > 0) {
      const head = (await remote.heads('main')).get('main');
      const entry = head ? await configEntry(remote, head) : null;
      if (!entry) {
        throw new SharedgraphError(
          'store.conflict',
          'The repository is not empty and is not a graph store.',
          { hint: 'The repository must be empty: create one without a README or any commit.' },
        );
      }
      parseStoreConfig(entry.text);
      if (!options.dryRun) await forgetNotFound(url);
      return 'existing';
    }
    if (options.dryRun) return 'created';
    const entries = [];
    for (const [name, content] of [
      [README, renderReadme(config, [])],
      [CONFIG, text],
    ] as const) {
      const sha = await remote.writeBlob(content);
      entries.push({ mode: '100644', type: 'blob', sha, name });
    }
    const tree = await remote.writeTree(entries);
    const commit = await remote.commit(tree, null, 'Create the graph store\n');
    try {
      await remote.push(commit, 'main', null);
    } catch (error) {
      const moved = error instanceof SharedgraphError && error.code === 'store.conflict';
      if (moved && attempt < MAIN_ATTEMPTS) continue;
      throw error;
    }
    await forgetNotFound(url);
    return 'created';
  }
}

/**
 * Commits a file Sharedgraph generates to `main`, leaving the rest as it is. A
 * file that is already there is replaced only when it carries `marker`.
 *
 * @param url - Git URL or path of a local repository.
 * @param file - Path inside the repository, with `/`, and the content of the file.
 * @param options - `marker` is the first line of the generated file, and
 * `dryRun` only looks at the repository.
 * @returns Whether the file was, or would be, created, replaced or left as it is.
 * @throws {@link SharedgraphError} `store.conflict` when the file there was not
 * generated, and `store.*` when the repository cannot be read or written.
 */
export async function writeStoreFile(
  url: string,
  file: { path: string; content: string },
  options: { marker: string; dryRun?: boolean },
): Promise<'created' | 'updated' | 'unchanged'> {
  const remote = await Remote.open(url);
  let outcome: 'created' | 'updated' | 'unchanged' = 'created';
  const look = async (head: string | null): Promise<boolean> => {
    const current = head ? await readPath(remote, head, file.path) : null;
    if (current !== null && !current.startsWith(`${options.marker}\n`)) {
      throw new SharedgraphError(
        'store.conflict',
        `The store already has a ${file.path} that Sharedgraph did not write.`,
        { hint: 'Merge the job into it by hand, or move it and run the command again.' },
      );
    }
    outcome = current === null ? 'created' : current === file.content ? 'unchanged' : 'updated';
    return outcome !== 'unchanged';
  };
  if (options.dryRun) {
    await look((await remote.heads('main')).get('main') ?? null);
  } else {
    await commitMain(remote, `Write ${file.path}`, async ({ head }) =>
      (await look(head)) ? new Map([[file.path, file.content]]) : null,
    );
  }
  return outcome;
}

/**
 * The warnings left by publishing or removing the graph of one project since
 * they were last taken.
 *
 * @param store - A store.
 * @param project - Name of the project inside the store.
 * @returns One line for each warning.
 */
export function takeWarnings(store: Store, project: string): string[] {
  if (!(store instanceof GitStore)) return [];
  const found = store.warnings.get(project) ?? [];
  store.warnings.delete(project);
  return found;
}

class GitStore implements Store {
  private base: string | undefined;
  private text: string | undefined;
  readonly warnings = new Map<string, string[]>();

  constructor(
    readonly url: string,
    private readonly remote: Remote,
  ) {}

  async readConfig(): Promise<StoreConfig> {
    const head = (await this.remote.heads('main')).get('main');
    const entry = head ? await configEntry(this.remote, head) : null;
    if (!entry) {
      throw new SharedgraphError('store.missing', 'The repository is not a graph store.', {
        hint: `It has no ${CONFIG} in the branch main.`,
      });
    }
    this.base = entry.sha;
    this.text = entry.text;
    return parseStoreConfig(entry.text);
  }

  async writeConfig(next: StoreConfig, message: string): Promise<void> {
    const text = formatStoreConfig(next, this.text);
    await commitMain(this.remote, message, async (current) => {
      if (current.config?.sha !== this.base) {
        throw new SharedgraphError('store.conflict', `${CONFIG} changed in the store.`, {
          hint: 'Run the command again.',
        });
      }
      return new Map([
        [CONFIG, text],
        [README, renderReadme(next, await this.list())],
      ]);
    });
    this.base = await this.remote.writeBlob(text);
    this.text = text;
  }

  async list(): Promise<StoredGraph[]> {
    const heads = await this.remote.heads('graph/*');
    const graphs: StoredGraph[] = [];
    for (const [branch, revision] of heads) {
      const project = branch.slice('graph/'.length);
      if (isProjectName(project)) graphs.push(await this.stored(project, revision));
    }
    return graphs.sort((a, b) => (a.project < b.project ? -1 : 1));
  }

  async find(project: string): Promise<StoredGraph | null> {
    const branch = branchOf(project);
    const revision = (await this.remote.heads(branch)).get(branch);
    return revision ? this.stored(project, revision) : null;
  }

  async fetch(
    project: string,
    destination: string,
    accept?: (dir: string, meta: GraphMeta) => Promise<void>,
    authenticate?: (dir: string, meta: GraphMeta) => Promise<void>,
  ): Promise<GraphBundle> {
    const branch = branchOf(project);
    const revision = (await this.remote.heads(branch)).get(branch);
    if (!revision) {
      throw new SharedgraphError('graph.missing', `No graph is published for ${project}.`);
    }
    const entries = await this.entries(revision);
    const meta = await installFolder(destination, async (temporary) => {
      for (const entry of entries.values()) {
        const content = await this.remote.blob(entry.sha, entry.size + 1);
        await writeFile(join(temporary, entry.name), content, { flag: 'wx' });
      }
      const verified = await verifyBundle(temporary, authenticate);
      if (verified.files.length + 1 + Number(entries.has(SIGNATURE_FILE)) !== entries.size) {
        throw new BundleError('it holds files that meta.json omits', 'format');
      }
      await accept?.(temporary, verified);
      return verified;
    });
    return { meta, dir: destination };
  }

  async publish(
    project: string,
    bundle: GraphBundle,
    expected: string | null,
    signature?: Buffer,
  ): Promise<string> {
    const branch = branchOf(project);
    const meta = await verifyBundle(bundle.dir);
    const names = ['meta.json', ...meta.files.map((file) => file.path)].sort();
    const entries = [];
    for (const name of names) {
      const sha = await this.remote.writeBlob(await readFile(join(bundle.dir, name)));
      entries.push({ mode: '100644', type: 'blob', sha, name });
    }
    if (signature) {
      const sha = await this.remote.writeBlob(signature);
      entries.push({ mode: '100644', type: 'blob', sha, name: SIGNATURE_FILE });
    }
    const tree = await this.remote.writeTree(entries);
    const commit = await this.remote.commit(
      tree,
      null,
      `Publish graph of ${project} at ${meta.commit.slice(0, 10)}\n`,
    );
    await this.remote.push(commit, branch, expected);
    await this.refreshReadme('published', project);
    return commit;
  }

  async remove(project: string, expected: string): Promise<void> {
    await this.remote.push(null, branchOf(project), expected);
    await this.refreshReadme('removed', project);
  }

  /** A README that cannot be updated leaves a warning: the graph branch already changed. */
  private async refreshReadme(done: 'published' | 'removed', project: string): Promise<void> {
    try {
      await commitMain(this.remote, 'Update the README', async ({ config }) =>
        config
          ? new Map([[README, renderReadme(parseStoreConfig(config.text), await this.list())]])
          : null,
      );
    } catch (error) {
      if (!(error instanceof SharedgraphError)) throw error;
      const warning = `The graph was ${done}, but the README was not updated: ${error.message}`;
      this.warnings.set(project, [...(this.warnings.get(project) ?? []), warning]);
    }
  }

  private async stored(project: string, revision: string): Promise<StoredGraph> {
    try {
      const entries = await this.entries(revision);
      const entry = entries.get('meta.json');
      if (!entry) throw new SharedgraphError('graph.corrupt', 'The graph has no meta.json.');
      const meta = parseMeta(await this.remote.blob(entry.sha, MAX_FILE_BYTES['meta.json']));
      const signed = entries.has(SIGNATURE_FILE);
      const declared =
        meta.files.length + 1 + Number(signed) === entries.size &&
        meta.files.every((file) => entries.get(file.path)?.size === file.bytes);
      if (!declared) {
        throw new SharedgraphError('graph.corrupt', 'The files do not match meta.json.');
      }
      return { project, revision, meta, signed };
    } catch (error) {
      const code = error instanceof SharedgraphError ? error.code : undefined;
      if (code !== 'graph.corrupt' && code !== 'graph.version') throw error;
      return { project, revision, meta: null, problem: code };
    }
  }

  private async entries(
    revision: string,
  ): Promise<Map<string, { sha: string; size: number; name: string }>> {
    const entries = new Map<string, { sha: string; size: number; name: string }>();
    for (const { mode, type, sha, size, name } of await this.remote.tree(revision)) {
      const accepted =
        mode === '100644' &&
        type === 'blob' &&
        isBundleFile(name) &&
        size <= MAX_FILE_BYTES[name] &&
        !entries.has(name);
      if (!accepted) {
        throw new SharedgraphError('graph.corrupt', 'The graph branch holds an entry not allowed.');
      }
      entries.set(name, { sha, size, name });
    }
    return entries;
  }
}

function branchOf(project: string): string {
  if (!isProjectName(project)) {
    throw new SharedgraphError('usage.invalid', 'The project name is not valid.', {
      hint: 'Use letters, digits, ".", "_" and "-".',
    });
  }
  return `graph/${project}`;
}

async function configEntry(
  remote: Remote,
  head: string,
): Promise<{ sha: string; text: string } | null> {
  const entry = (await remote.tree(head)).find((item) => item.name === CONFIG);
  if (!entry || entry.type !== 'blob' || entry.size > MAX_CONFIG_BYTES) return null;
  const content = await remote.blob(entry.sha, MAX_CONFIG_BYTES);
  return { sha: entry.sha, text: content.toString('utf8') };
}

/** The entries of a tree with a blob put at a path below it. */
async function placed(
  remote: Remote,
  entries: TreeEntry[],
  [name = '', ...rest]: string[],
  blob: string,
): Promise<TreeEntry[]> {
  const found = entries.find((entry) => entry.name === name);
  const others = entries.filter((entry) => entry.name !== name);
  if (!rest.length) return [...others, { mode: '100644', type: 'blob', sha: blob, name }];
  if (found && found.type !== 'tree') {
    throw new SharedgraphError('store.conflict', `${name} in the store is not a folder.`);
  }
  const inside = found ? await remote.tree(found.sha) : [];
  const sha = await remote.writeTree(await placed(remote, inside, rest, blob));
  return [...others, { mode: '040000', type: 'tree', sha, name }];
}

/** The text of a file of a commit, or `null` when there is none. */
async function readPath(remote: Remote, commit: string, path: string): Promise<string | null> {
  const parts = path.split('/');
  let tree = commit;
  for (const [index, name] of parts.entries()) {
    const entry = (await remote.tree(tree)).find((item) => item.name === name);
    if (!entry) return null;
    if (index < parts.length - 1) tree = entry.sha;
    else if (entry.type === 'blob') {
      return (await remote.blob(entry.sha, MAX_CONFIG_BYTES)).toString('utf8');
    }
  }
  return null;
}

async function commitMain(
  remote: Remote,
  message: string,
  change: (current: {
    head: string | null;
    config: { sha: string; text: string } | null;
  }) => Promise<Map<string, string> | null>,
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    const head = (await remote.heads('main')).get('main') ?? null;
    const entries = head ? await remote.tree(head) : [];
    const config = head ? await configEntry(remote, head) : null;
    const files = await change({ head, config });
    if (!files) return;
    let next: TreeEntry[] = entries;
    for (const [path, content] of files) {
      next = await placed(remote, next, path.split('/'), await remote.writeBlob(content));
    }
    const tree = await remote.writeTree(next);
    if (head && tree === (await remote.writeTree(entries))) return;
    const commit = await remote.commit(tree, head, `${message}\n`);
    try {
      await remote.push(commit, 'main');
      return;
    } catch (error) {
      const moved = error instanceof SharedgraphError && error.code === 'store.conflict';
      if (!moved || attempt >= MAIN_ATTEMPTS) throw error;
    }
  }
}
