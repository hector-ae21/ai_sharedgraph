import { randomBytes } from 'node:crypto';
import { copyFile, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { buildSettings, sendsOutside } from '../core/config.js';
import { NothingToAnalyze } from '../engines/common.js';
import { SharedgraphError } from '../core/errors.js';
import { git } from '../core/exec.js';
import { inParallel } from '../core/parallel.js';
import { PRIVATE_FOLDER, home } from '../core/paths.js';
import { parseRemote } from '../core/project.js';
import { clean, redact } from '../core/text.js';
import { takeWarnings, writingOneReadme } from '../storage/git-store.js';
import { Remote } from '../storage/remote.js';
import type {
  Engine,
  GraphBundle,
  ModelInput,
  ProjectEntry,
  ProjectId,
  Store,
  StoreConfig,
  StoredGraph,
  SyncOptions,
  SyncOutcome,
} from '../types/index.js';
import { planBranches } from './branches.js';
import { buildGraph } from './build.js';
import { committedFiles } from './committed.js';
import { protectedBranches } from './hosts.js';
import { publishGraph } from './publish.js';

const PREFIX = 'sync-';
const KEEP_MS = 24 * 60 * 60 * 1000;

const UNREACHABLE: Partial<Record<string, string>> = {
  'store.offline': 'The repository of the project cannot be reached.',
  'store.denied': 'Access to the repository of the project was denied.',
  'store.missing': 'The repository of the project was not found.',
};

/**
 * Publishes the graph of every listed project whose branch is not at the commit
 * of its published graph, or of every one with `full`. Each one is built from a
 * shallow copy under the work folder, which is removed afterwards. One project
 * that fails does not stop the others. In a store with folders it does this for
 * every selected branch, building one commit once, and then removes the graphs of
 * branches that are gone or not selected, when the branches could be read in full.
 * A branch other than the listed one with nothing to analyze is not a failure: it
 * is `empty`, and a graph it had is removed under the same conditions.
 *
 * @param store - The store.
 * @param options - Which projects, how many at once, and what is allowed.
 * @param engine - The engine to use instead of the configured ones.
 * @returns One outcome for each project, or for each of its graphs, ordered by name.
 * @throws {@link SharedgraphError} `store.*` and `config.invalid` when the store
 * cannot be read, and `project.unknown` for a name the store does not list.
 */
export async function syncStore(
  store: Store,
  options: SyncOptions,
  engine?: Engine,
): Promise<SyncOutcome[]> {
  const config = await store.readConfig();
  const unknown = options.only.find((name) => !Object.hasOwn(config.projects, name));
  if (unknown !== undefined) {
    throw new SharedgraphError('project.unknown', `The store does not list ${clean(unknown)}.`, {
      hint: 'Name projects as sharedgraph.yml does.',
    });
  }
  const names = Object.keys(config.projects)
    .filter((name) => !options.only.length || options.only.includes(name))
    .sort();
  await removeOldCopies();
  const each = (): Promise<SyncOutcome[][]> =>
    inParallel(names, options.parallel, async (name) => {
      try {
        const entry = config.projects[name] as ProjectEntry;
        if (config.layout === 'folders') {
          return await syncBranches(store, config, name, entry, options, engine);
        }
        return [await syncProject(store, config, name, entry, options, engine)];
      } catch (error) {
        return [{ project: name, state: 'failed' as const, error: describe(error) }];
      }
    });
  const { result, warning } = await writingOneReadme(store, each);
  const outcomes = result.flat();
  if (warning) {
    for (const outcome of outcomes) {
      if (outcome.state !== 'published' && outcome.state !== 'removed') continue;
      outcome.warnings = [...(outcome.warnings ?? []), warning];
    }
  }
  return outcomes;
}

async function syncProject(
  store: Store,
  config: StoreConfig,
  name: string,
  entry: ProjectEntry,
  options: SyncOptions,
  engine?: Engine,
): Promise<SyncOutcome> {
  const id = parseRemote(entry.url);
  const published = await store.find(name);
  if (published?.problem === 'graph.version') {
    throw new SharedgraphError('graph.version', 'The graph in the store has a newer format.');
  }
  return withCheckout(entry, async (checkout) => {
    const head = (await fromProject(() => checkout.remote.branches())).get(entry.branch);
    if (!head) {
      throw new SharedgraphError(
        'git.failed',
        `The repository has no branch ${clean(entry.branch)}.`,
      );
    }
    const meta = published?.meta;
    const before = meta ? { previous: meta.commit } : {};
    if (!options.full && isCurrent(config, id, published, head)) {
      return { project: name, state: 'current', commit: head, ...before };
    }
    const settings = buildSettings(config, entry);
    const prepared = await prepare(checkout, entry.branch, settings, options);
    if (prepared.state !== 'build') {
      return { project: name, commit: head, ...before, ...prepared };
    }
    const bundle = await checkout.build(id, entry.branch, settings, engine);
    const result = await publishGraph(
      store,
      name,
      bundle,
      published ? { replaces: published.revision } : {},
    );
    const sends = prepared.sends ? { sends: prepared.sends } : {};
    return {
      project: name,
      ...publication(result),
      commit: bundle.meta.commit,
      ...before,
      ...sends,
    };
  });
}

/** Syncs every selected branch of a project of a store with folders. */
async function syncBranches(
  store: Store,
  config: StoreConfig,
  name: string,
  entry: ProjectEntry,
  options: SyncOptions,
  engine?: Engine,
): Promise<SyncOutcome[]> {
  const id = parseRemote(entry.url);
  const published = await store.graphs(name);
  return withCheckout(entry, async (checkout) => {
    const heads = await fromProject(() => checkout.remote.branches());
    const plan = await planBranches(config, entry, heads, {
      protected: () => protectedBranches(entry.url, store.url),
      dates: (branches) => checkout.dates(branches),
    });
    const outcomes: SyncOutcome[] = [];
    const empty = new Set<string>();
    const pending = new Map<string, { branch: string; graph: StoredGraph | undefined }[]>();
    for (const branch of plan.branches) {
      const head = heads.get(branch) as string;
      const graph = published.find((found) => found.branch === branch);
      const before = graph?.meta ? { previous: graph.meta.commit } : {};
      if (graph?.problem === 'graph.version') {
        const error = 'graph.version: The graph in the store has a newer format.';
        outcomes.push({ project: name, branch, state: 'failed', error });
      } else if (!options.full && isCurrent(config, id, graph, head)) {
        outcomes.push({ project: name, branch, state: 'current', commit: head, ...before });
      } else {
        pending.set(head, [...(pending.get(head) ?? []), { branch, graph }]);
      }
    }
    const settings = buildSettings(config, entry);
    for (const [head, group] of pending) {
      let built: GraphBundle | undefined;
      let sends: { sends?: ModelInput } = {};
      let skipped: Skipped | undefined;
      let failure: string | undefined;
      let nothing = false;
      try {
        const [first] = group as [(typeof group)[number]];
        const prepared = await prepare(checkout, first.branch, settings, options);
        if (prepared.state === 'build') {
          built = await checkout.build(id, first.branch, settings, engine);
          if (prepared.sends) sends = { sends: prepared.sends };
        } else {
          skipped = prepared;
        }
      } catch (error) {
        failure = describe(error);
        nothing = error instanceof NothingToAnalyze;
      }
      for (const { branch, graph } of group) {
        const base = {
          project: name,
          branch,
          commit: head,
          ...(graph?.meta ? { previous: graph.meta.commit } : {}),
        };
        if (nothing && branch !== entry.branch) {
          empty.add(branch);
          outcomes.push({ ...base, ...sends, state: 'empty' });
        } else if (failure) outcomes.push({ ...base, state: 'failed', error: failure });
        else if (!built) outcomes.push({ ...base, ...(skipped as Skipped) });
        else {
          try {
            const bundle =
              built.meta.branch === branch ? built : await checkout.retarget(built, branch);
            const result = await publishGraph(store, name, bundle, {
              branch,
              ...(graph ? { replaces: graph.revision } : {}),
            });
            outcomes.push({ ...base, ...publication(result), ...sends });
          } catch (error) {
            outcomes.push({ ...base, state: 'failed', error: describe(error) });
          }
        }
        sends = {};
      }
    }
    if (plan.complete && !options.keepRemoved) {
      const gone = published.filter(
        ({ branch }) =>
          branch !== entry.branch &&
          (!plan.branches.includes(branch as string) || empty.has(branch as string)),
      );
      for (const graph of gone) {
        const branch = graph.branch as string;
        const previous = graph.meta ? { previous: graph.meta.commit } : {};
        const base = { project: name, branch, ...previous };
        if (options.dryRun) {
          outcomes.push({ ...base, state: 'removable' });
          continue;
        }
        try {
          await store.remove(name, graph.revision, branch);
          const warnings = takeWarnings(store, name);
          outcomes.push({ ...base, state: 'removed', ...(warnings.length ? { warnings } : {}) });
        } catch (error) {
          outcomes.push({ ...base, state: 'failed', error: describe(error) });
        }
      }
    }
    outcomes.sort(
      (a, b) =>
        rank(entry, a) - rank(entry, b) || ((a.branch as string) < (b.branch as string) ? -1 : 1),
    );
    if (!outcomes.length) {
      throw new SharedgraphError(
        'git.failed',
        `The repository has no branch ${clean(entry.branch)}.`,
      );
    }
    if (plan.warnings.length) {
      const [first] = outcomes as [SyncOutcome];
      first.warnings = [...plan.warnings, ...(first.warnings ?? [])];
    }
    return outcomes;
  });
}

function rank(entry: ProjectEntry, outcome: SyncOutcome): number {
  return outcome.branch === entry.branch ? 0 : 1;
}

/** Whether the published graph already is that of a commit of the project. */
function isCurrent(
  config: StoreConfig,
  id: ProjectId,
  graph: StoredGraph | null | undefined,
  head: string,
): boolean {
  const meta = graph?.meta;
  const unsigned = config.signatures === 'require' && !graph?.signed;
  return Boolean(meta && meta.commit === head && meta.project.key === id.key && !unsigned);
}

type Skipped = Pick<SyncOutcome, 'state' | 'sends' | 'error'>;

/**
 * Fetches a branch and says whether to build it: not in a dry run, nor when the
 * model it would be sent to was not agreed to.
 */
async function prepare(
  checkout: Checkout,
  branch: string,
  settings: ReturnType<typeof buildSettings>,
  options: SyncOptions,
): Promise<Skipped | { state: 'build'; sends?: ModelInput }> {
  const outside = sendsOutside(settings.model);
  if (options.dryRun && !outside) return { state: 'available' };
  await fromProject(() => checkout.remote.heads(branch));
  if (!outside) return { state: 'build' };
  const files = await committedFiles(checkout.root, `refs/remotes/store/${branch}`);
  const sends: ModelInput = { model: settings.model, ...files };
  if (options.dryRun) return { state: 'available', sends };
  if (!options.allowModel) {
    const error = `model.denied: Nothing was sent to the ${settings.model} model; run it again with --yes to agree.`;
    return { state: 'failed', sends, error };
  }
  return { state: 'build', sends };
}

function publication(result: Awaited<ReturnType<typeof publishGraph>>): {
  state: SyncOutcome['state'];
  warnings?: string[];
} {
  const state =
    result.skipped === 'same'
      ? 'current'
      : result.skipped === 'remote-newer'
        ? 'newer'
        : 'published';
  return { state, ...(result.warnings.length ? { warnings: result.warnings } : {}) };
}

function describe(error: unknown): string {
  const code = error instanceof SharedgraphError ? error.code : 'unexpected';
  const message = error instanceof Error ? error.message : String(error);
  return `${code}: ${redact(clean(message))}`;
}

/** A shallow copy of a project, made for one run. */
interface Checkout {
  root: string;
  remote: Remote;
  build(
    id: ProjectId,
    branch: string,
    settings: ReturnType<typeof buildSettings>,
    engine?: Engine,
  ): Promise<GraphBundle>;
  retarget(bundle: GraphBundle, branch: string): Promise<GraphBundle>;
  dates(branches: string[]): Promise<Map<string, number>>;
}

async function withCheckout<T>(
  entry: ProjectEntry,
  task: (checkout: Checkout) => Promise<T>,
): Promise<T> {
  const copy = join(home(), 'work', `${PREFIX}${randomBytes(4).toString('hex')}`);
  const root = join(copy, 'r');
  const built: string[] = [];
  try {
    await mkdir(copy, PRIVATE_FOLDER);
    const gitDir = join(copy, `${randomBytes(4).toString('hex')}.git`);
    await git(['init', '--quiet', `--separate-git-dir=${gitDir}`, root]);
    const remote = await Remote.open(entry.url, gitDir);
    return await task({
      root,
      remote,
      async build(id, branch, settings, engine) {
        const ref = `refs/remotes/store/${branch}`;
        const bundle = await buildGraph({ id, root, ref }, settings, engine);
        built.push(dirname(bundle.dir));
        return bundle;
      },
      async retarget(bundle, branch) {
        const dir = join(dirname(bundle.dir), randomBytes(4).toString('hex'));
        await mkdir(dir, { mode: 0o700 });
        for (const { path } of bundle.meta.files) {
          await copyFile(join(bundle.dir, path), join(dir, path));
        }
        const meta = { ...bundle.meta, branch };
        await writeFile(join(dir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
        return { meta, dir };
      },
      async dates(branches) {
        await fromProject(() => remote.heads(...branches));
        const found = new Map<string, number>();
        for (const branch of branches) {
          const time = await git(
            [
              'log',
              '-1',
              '--no-show-signature',
              '--format=%ct',
              `refs/remotes/store/${branch}`,
              '--',
            ],
            { cwd: root },
          );
          found.set(branch, Number(time));
        }
        return found;
      },
    });
  } finally {
    for (const folder of [copy, ...built]) {
      await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  }
}

/** Says that a failure to reach a remote is about the project and not about the store. */
async function fromProject<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch (error) {
    const message = error instanceof SharedgraphError ? UNREACHABLE[error.code] : undefined;
    if (message) throw new SharedgraphError('git.failed', message, { cause: error });
    throw error;
  }
}

/** Removes the copies a killed run left more than a day ago. */
async function removeOldCopies(): Promise<void> {
  const base = join(home(), 'work');
  for (const name of await readdir(base).catch(() => [])) {
    if (!name.startsWith(PREFIX)) continue;
    const path = join(base, name);
    const info = await stat(path).catch(() => null);
    if (info && Date.now() - info.mtimeMs > KEEP_MS) {
      await rm(path, { recursive: true, force: true }).catch(() => {});
    }
  }
}
