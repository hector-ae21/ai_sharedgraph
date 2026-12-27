import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { formatStoreConfig, isProjectName, parseStoreConfig } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { redact } from '../core/text.js';
import type { GraphBundle, Store, StoreConfig, StoredGraph } from '../types/index.js';
import { MAX_FILE_BYTES, installFolder, isBundleFile, parseMeta, verifyBundle } from './bundle.js';
import { forgetNotFound } from './not-found.js';
import { renderReadme } from './readme.js';
import { Remote } from './remote.js';

const CONFIG = 'sharedgraph.yml';
const README = 'README.md';
const MAIN_ATTEMPTS = 5;
const MAX_CONFIG_BYTES = 1024 * 1024;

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
 * Turns an empty repository into a store, as {@link prepareGitStore} does.
 *
 * @param url - Git URL or path of a local repository.
 * @param config - The configuration of the new store.
 * @throws {@link SharedgraphError} `store.conflict` when the repository already
 * is a store or holds something else.
 */
export async function createGitStoreLayout(url: string, config: StoreConfig): Promise<void> {
  if ((await prepareGitStore(url, config)) === 'existing') {
    throw new SharedgraphError('store.conflict', 'The repository already is a graph store.');
  }
}

/**
 * The warnings left by the publications of a store since the last call.
 *
 * @param store - A store.
 * @returns One line for each warning.
 */
export function takeWarnings(store: Store): string[] {
  return store instanceof GitStore ? store.warnings.splice(0) : [];
}

class GitStore implements Store {
  private base: string | undefined;
  readonly warnings: string[] = [];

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
    return parseStoreConfig(entry.text);
  }

  async writeConfig(next: StoreConfig, message: string): Promise<void> {
    const text = formatStoreConfig(next);
    await commitMain(this.remote, message, async (current) => {
      this.base ??= current.config?.sha;
      if (current.config?.sha !== this.base) {
        throw new SharedgraphError('store.conflict', `${CONFIG} changed in the store.`, {
          hint: 'Run the command again.',
        });
      }
      return { config: text, readme: renderReadme(next, await this.list()) };
    });
    this.base = await this.remote.writeBlob(text);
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

  async fetch(project: string, destination: string): Promise<GraphBundle> {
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
      const verified = await verifyBundle(temporary);
      if (verified.files.length + 1 !== entries.size) {
        throw new SharedgraphError('graph.corrupt', 'The graph holds files that meta.json omits.');
      }
      return verified;
    });
    return { meta, dir: destination };
  }

  async publish(project: string, bundle: GraphBundle, expected: string | null): Promise<string> {
    const branch = branchOf(project);
    const meta = await verifyBundle(bundle.dir);
    const names = ['meta.json', ...meta.files.map((file) => file.path)].sort();
    const entries = [];
    for (const name of names) {
      const sha = await this.remote.writeBlob(await readFile(join(bundle.dir, name)));
      entries.push({ mode: '100644', type: 'blob', sha, name });
    }
    const tree = await this.remote.writeTree(entries);
    const commit = await this.remote.commit(
      tree,
      null,
      `Publish graph of ${project} at ${meta.commit.slice(0, 10)}\n`,
    );
    await this.remote.push(commit, branch, expected);
    await this.refreshReadme().catch((error: unknown) => {
      if (!(error instanceof SharedgraphError)) throw error;
      this.warnings.push(
        `The graph was published, but the README was not updated: ${error.message}`,
      );
    });
    return commit;
  }

  private async refreshReadme(): Promise<void> {
    await commitMain(this.remote, 'Update the README', async (current) =>
      current.config
        ? { readme: renderReadme(parseStoreConfig(current.config.text), await this.list()) }
        : null,
    );
  }

  private async stored(project: string, revision: string): Promise<StoredGraph> {
    try {
      const entries = await this.entries(revision);
      const entry = entries.get('meta.json');
      if (!entry) throw new SharedgraphError('graph.corrupt', 'The graph has no meta.json.');
      const meta = parseMeta(await this.remote.blob(entry.sha, MAX_FILE_BYTES['meta.json']));
      const declared =
        meta.files.length + 1 === entries.size &&
        meta.files.every((file) => entries.get(file.path)?.size === file.bytes);
      if (!declared) {
        throw new SharedgraphError('graph.corrupt', 'The files do not match meta.json.');
      }
      return { project, revision, meta };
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

async function commitMain(
  remote: Remote,
  message: string,
  change: (current: {
    config: { sha: string; text: string } | null;
  }) => Promise<{ config?: string; readme: string } | null>,
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    const head = (await remote.heads('main')).get('main') ?? null;
    const entries = head ? await remote.tree(head) : [];
    const next = await change({ config: head ? await configEntry(remote, head) : null });
    if (!next) return;
    const files = new Map([[README, next.readme]]);
    if (next.config !== undefined) files.set(CONFIG, next.config);
    const kept = entries.filter((entry) => !files.has(entry.name));
    let changed = false;
    for (const [name, content] of files) {
      const sha = await remote.writeBlob(content);
      if (entries.find((entry) => entry.name === name)?.sha !== sha) changed = true;
      kept.push({ mode: '100644', type: 'blob', sha, size: 0, name });
    }
    if (!changed) return;
    const commit = await remote.commit(await remote.writeTree(kept), head, `${message}\n`);
    try {
      await remote.push(commit, 'main');
      return;
    } catch (error) {
      const moved = error instanceof SharedgraphError && error.code === 'store.conflict';
      if (!moved || attempt >= MAIN_ATTEMPTS) throw error;
    }
  }
}
