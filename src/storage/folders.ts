import { isProjectName } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { safeSegment } from '../core/paths.js';
import { backOff } from '../core/retry.js';
import type {
  FolderGraph,
  GraphsEdit,
  GraphBundle,
  GraphMeta,
  StoreConfig,
  StoredGraph,
  TreeEntry,
} from '../types/index.js';
import { MAX_FILE_BYTES, SIGNATURE_FILE, parseMeta, verifyBundle } from './bundle.js';
import { graphEntries, installGraph, writeGraphTree } from './graph-files.js';
import {
  GRAPHS_BRANCH,
  decodeBranch,
  encodeBranch,
  listedFolder,
  projectFolder,
} from './layout.js';
import { Remote } from './remote.js';

/** Most graphs a store with folders holds. */
export const MAX_GRAPHS = 20_000;

/** The README at the root of the branch `graphs`. */
export const GRAPHS_README = [
  '# Code graphs',
  'One folder for each project and one for each of its branches, written by Sharedgraph.',
  '',
].join('\n');

const ATTEMPTS = 40;
const README = 'README.md';

const queues = new Map<string, Promise<unknown>>();

/** The graphs of a store with folders, all in the branch `graphs`. */
export class Folders {
  private remote: Promise<Remote> | undefined;

  constructor(private readonly url: string) {}

  /** Every graph, those that cannot be read included. */
  async list(config: StoreConfig): Promise<StoredGraph[]> {
    const all = await this.read();
    await this.receiveMetas(all);
    const listed = new Map<string, string>();
    for (const name of Object.keys(config.projects)) {
      const folder = listedFolder(config, name);
      if (folder) listed.set(folder.at(-1) as string, name);
    }
    const names = new Set<string>();
    for (const graph of all) {
      const leaf = graph.folder.slice(graph.folder.lastIndexOf('/') + 1);
      const name = listed.get(leaf) ?? (await this.unlistedName(graph, leaf));
      if (name && isProjectName(name)) names.add(name);
    }
    const found: StoredGraph[] = [];
    for (const name of [...names].sort()) {
      for (const graph of located(config, all, name)) found.push(await this.stored(name, graph));
    }
    return found;
  }

  /** Every graph of one project, that of its main branch first. */
  async graphs(config: StoreConfig, project: string): Promise<StoredGraph[]> {
    const mine = located(config, await this.read(), project);
    await this.receiveMetas(mine);
    const found: StoredGraph[] = [];
    for (const graph of mine) found.push(await this.stored(project, graph));
    return found;
  }

  /** The graph of a branch of a project, or `null`. */
  async find(config: StoreConfig, project: string, branch?: string): Promise<StoredGraph | null> {
    const graph = await this.graphOf(config, project, branch);
    if (!graph) return null;
    await this.receiveMetas([graph]);
    return this.stored(project, graph);
  }

  /** Downloads and verifies the graph of a branch of a project. */
  async fetch(
    config: StoreConfig,
    project: string,
    destination: string,
    hooks: Parameters<typeof installGraph>[3],
    branch?: string,
  ): Promise<GraphBundle> {
    const graph = await this.graphOf(config, project, branch);
    if (!graph) {
      throw new SharedgraphError('graph.missing', `No graph is published for ${project}.`);
    }
    const remote = await this.open();
    const entries = graphEntries(graph.files);
    const limit = [...entries.keys()].reduce(
      (total, name) => total + MAX_FILE_BYTES[name as keyof typeof MAX_FILE_BYTES],
      1024 * 1024,
    );
    await remote.receiveBlobs(
      [...entries.values()].map((entry) => entry.sha),
      limit,
    );
    const meta = await installGraph(remote, entries, destination, {
      ...hooks,
      authenticate: async (dir, found) => {
        assertBranch(found, graph.branch);
        await hooks.authenticate?.(dir, found);
      },
    });
    return { meta, dir: destination };
  }

  /**
   * Replaces the graph of one branch of a project when its revision is `expected`.
   *
   * @returns The new revision.
   */
  async publish(
    config: StoreConfig,
    project: string,
    bundle: GraphBundle,
    expected: string | null,
    signature?: Buffer,
    branch?: string,
  ): Promise<string> {
    const meta = await verifyBundle(bundle.dir);
    const target = branch ?? meta.branch;
    assertBranch(meta, target);
    const folder = encodeBranch(target);
    if (!folder) {
      throw new SharedgraphError('config.invalid', 'The branch name is too long to publish.');
    }
    const remote = await this.open();
    const tree = await writeGraphTree(remote, bundle, meta, signature);
    const path =
      listedFolder(config, project) ?? projectFolder(config.owner, meta.project, project);
    const message = `Publish graph of ${project} (${target}) at ${meta.commit.slice(0, 10)}`;
    await this.replace(config, project, target, [...path, folder], tree, expected, message);
    return tree;
  }

  /** Deletes the graph of a branch of a project when its revision is `expected`. */
  async remove(
    config: StoreConfig,
    project: string,
    expected: string,
    branch?: string,
  ): Promise<void> {
    const graph = await this.graphOf(config, project, branch);
    if (!graph) {
      throw new SharedgraphError('store.conflict', 'The store changed while publishing.');
    }
    const message = `Remove graph of ${project} (${graph.branch})`;
    await this.replace(config, project, graph.branch, null, null, expected, message);
  }

  private replace(
    config: StoreConfig,
    project: string,
    branch: string,
    target: string[] | null,
    tree: string | null,
    expected: string | null,
    message: string,
  ): Promise<void> {
    return queued(this.url, async () => {
      const remote = await this.open();
      for (let attempt = 1; ; attempt += 1) {
        if (attempt > 1) remote.forget();
        const tip = await this.tip();
        const all = tip ? await readTree(remote, tip) : [];
        const current = located(config, all, project).find((graph) => graph.branch === branch);
        if ((current?.tree ?? null) !== expected) {
          throw new SharedgraphError('store.conflict', 'The store changed while publishing.');
        }
        const edits: GraphsEdit[] = [];
        const own = target?.join('/');
        for (const graph of all) {
          const path = [...graph.folder.split('/'), encodeBranch(graph.branch) as string];
          if (graph.branch === branch && sameProject(graph, project) && path.join('/') !== own) {
            edits.push({ path, tree: null });
          }
        }
        if (target) edits.push({ path: target, tree });
        try {
          await pushGraphs(remote, tip, edits, message);
          return;
        } catch (error) {
          const moved = error instanceof SharedgraphError && error.code === 'store.conflict';
          if (!moved || attempt >= ATTEMPTS) throw error;
          await backOff(attempt);
        }
      }
    });
  }

  private open(): Promise<Remote> {
    this.remote ??= Remote.openPartial(this.url);
    return this.remote;
  }

  private async tip(): Promise<string | null> {
    const remote = await this.open();
    return (await remote.heads(GRAPHS_BRANCH)).get(GRAPHS_BRANCH) ?? null;
  }

  private async read(): Promise<FolderGraph[]> {
    const tip = await this.tip();
    return tip ? readTree(await this.open(), tip) : [];
  }

  private async graphOf(
    config: StoreConfig,
    project: string,
    branch?: string,
  ): Promise<FolderGraph | null> {
    const mine = located(config, await this.read(), project);
    const main = branch ?? config.projects[project]?.branch;
    if (main === undefined) return mine[0] ?? null;
    return mine.find((graph) => graph.branch === main) ?? null;
  }

  private async receiveMetas(graphs: FolderGraph[]): Promise<void> {
    const shas = graphs.flatMap((graph) =>
      graph.files.filter((file) => file.name === 'meta.json' && file.type === 'blob'),
    );
    if (!shas.length) return;
    const remote = await this.open();
    await remote.receiveBlobs(
      shas.map((file) => file.sha),
      shas.length * MAX_FILE_BYTES['meta.json'] + 1024 * 1024,
    );
  }

  private async meta(files: Map<string, TreeEntry>): Promise<GraphMeta> {
    const entry = files.get('meta.json');
    if (!entry) throw new SharedgraphError('graph.corrupt', 'The graph has no meta.json.');
    const remote = await this.open();
    if ((await remote.blobSize(entry.sha)) > MAX_FILE_BYTES['meta.json']) {
      throw new SharedgraphError('graph.corrupt', 'meta.json is too large.');
    }
    return parseMeta(await remote.blob(entry.sha, MAX_FILE_BYTES['meta.json']));
  }

  private async unlistedName(graph: FolderGraph, leaf: string): Promise<string> {
    try {
      const { project } = await this.meta(graphEntries(graph.files));
      if (safeSegment(project.name) === leaf) return project.name;
    } catch (error) {
      if (!(error instanceof SharedgraphError)) throw error;
    }
    return leaf.replace(/~([0-9a-f]{2})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
  }

  private async stored(project: string, graph: FolderGraph): Promise<StoredGraph> {
    const base = { project, branch: graph.branch, revision: graph.tree };
    try {
      const files = graphEntries(graph.files);
      const meta = await this.meta(files);
      assertBranch(meta, graph.branch);
      const signed = files.has(SIGNATURE_FILE);
      const declared =
        meta.files.length + 1 + Number(signed) === files.size &&
        meta.files.every((file) => files.has(file.path));
      if (!declared) {
        throw new SharedgraphError('graph.corrupt', 'The files do not match meta.json.');
      }
      return { ...base, meta, signed };
    } catch (error) {
      const code = error instanceof SharedgraphError ? error.code : undefined;
      if (code !== 'graph.corrupt' && code !== 'graph.version') throw error;
      return { ...base, meta: null, problem: code };
    }
  }
}

/** A graph may only stand in the folder of its branch, or of any when it was built detached. */
function assertBranch(meta: GraphMeta, branch: string): void {
  if (meta.branch !== branch && meta.branch !== meta.commit) {
    throw new SharedgraphError('graph.corrupt', 'The folder holds the graph of another branch.');
  }
}

/**
 * The graphs a tree of `graphs` holds.
 *
 * @param remote - Where the tree is.
 * @param tip - The commit or tree.
 * @returns Every branch folder.
 * @throws {@link SharedgraphError} `git.failed` when there are too many.
 */
export async function readTree(remote: Remote, tip: string): Promise<FolderGraph[]> {
  const graphs = new Map<string, FolderGraph>();
  const rest: TreeEntry[] = [];
  for (const entry of await remote.entries(tip, true)) {
    const slash = entry.name.lastIndexOf('/');
    const branch = entry.type === 'tree' ? decodeBranch(entry.name.slice(slash + 1)) : null;
    if (branch !== null && slash > 0) {
      const folder = entry.name.slice(0, slash);
      graphs.set(entry.name, { folder, branch, tree: entry.sha, files: [] });
    } else {
      rest.push(entry);
    }
  }
  if (graphs.size > MAX_GRAPHS) {
    throw new SharedgraphError('git.failed', `The store has more than ${MAX_GRAPHS} graphs.`);
  }
  for (const entry of rest) {
    const slash = entry.name.lastIndexOf('/');
    const graph = graphs.get(entry.name.slice(0, Math.max(slash, 0)));
    graph?.files.push({ ...entry, name: entry.name.slice(slash + 1) });
  }
  return [...graphs.values()];
}

/** Whether a graph is in a folder that carries the name of a project. */
export function sameProject(graph: FolderGraph, project: string): boolean {
  const leaf = graph.folder.slice(graph.folder.lastIndexOf('/') + 1);
  const wanted = safeSegment(project);
  return leaf === wanted || (wanted === 'readme.md' && graph.folder === '~72eadme.md');
}

/**
 * The graphs of a project: for each branch the one in the folder the store gives
 * the project, otherwise the one in another folder of its name, as a project that
 * was moved or is not listed any more has. That of the main branch comes first.
 *
 * @param config - The store configuration.
 * @param all - Every graph of the store.
 * @param project - Name of the project inside the store.
 * @returns One graph for each branch.
 */
export function located(config: StoreConfig, all: FolderGraph[], project: string): FolderGraph[] {
  const expected = listedFolder(config, project)?.join('/');
  const main = config.projects[project]?.branch ?? 'main';
  const found = new Map<string, FolderGraph>();
  for (const graph of all.filter((candidate) => sameProject(candidate, project))) {
    if (graph.folder === expected || !found.has(graph.branch)) found.set(graph.branch, graph);
  }
  const rank = (graph: FolderGraph): string => `${graph.branch === main ? 0 : 1}${graph.branch}`;
  return [...found.values()].sort((a, b) => (rank(a) < rank(b) ? -1 : 1));
}

/**
 * The tree that results from changing some paths of another, building only the
 * folders on those paths. Folders left empty are removed.
 *
 * @param remote - Where the trees are.
 * @param tree - The tree to change, or `null` for an empty one.
 * @param edits - The changes.
 * @returns The new tree, or `null` when nothing is left.
 */
export async function rewrite(
  remote: Remote,
  tree: string | null,
  edits: GraphsEdit[],
): Promise<string | null> {
  const entries = new Map(
    (tree ? await remote.entries(tree) : []).map((entry) => [entry.name, entry]),
  );
  const below = new Map<string, GraphsEdit[]>();
  for (const { path, tree: next } of edits) {
    const [name = '', ...inner] = path;
    if (inner.length) {
      below.set(name, [...(below.get(name) ?? []), { path: inner, tree: next }]);
    } else if (next) {
      entries.set(name, { mode: '040000', type: 'tree', sha: next, name });
    } else {
      entries.delete(name);
    }
  }
  for (const [name, inner] of below) {
    const child = entries.get(name);
    if (child && child.type !== 'tree') {
      throw new SharedgraphError('store.conflict', `${name} in the store is not a folder.`);
    }
    const sha = await rewrite(remote, child?.sha ?? null, inner);
    if (sha) entries.set(name, { mode: '040000', type: 'tree', sha, name });
    else entries.delete(name);
  }
  return entries.size ? remote.writeTree([...entries.values()]) : null;
}

/**
 * Replaces the commit of `graphs`, which has no parent, with one that holds the
 * changes, when the branch is still at `tip`.
 *
 * @param remote - The store.
 * @param tip - The commit the changes are made to, or `null` when there is none.
 * @param edits - The changes.
 * @param message - Message of the commit.
 * @throws {@link SharedgraphError} `store.conflict` when the branch moved.
 */
export async function pushGraphs(
  remote: Remote,
  tip: string | null,
  edits: GraphsEdit[],
  message: string,
): Promise<void> {
  const before = tip ? await remote.writeTree(await remote.entries(tip)) : null;
  const changed = await rewrite(remote, tip, edits);
  const root = new Map(
    (changed ? await remote.entries(changed) : []).map((entry) => [entry.name, entry]),
  );
  const sha = await remote.writeBlob(GRAPHS_README);
  root.set(README, { mode: '100644', type: 'blob', sha, name: README });
  const tree = await remote.writeTree([...root.values()]);
  if (tree === before) return;
  const commit = await remote.commit(tree, null, `${message}\n`);
  await remote.push(commit, GRAPHS_BRANCH, tip);
}

/** Runs the writes of one store in this process one after another. */
function queued<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  queues.set(key, next);
  return next;
}
