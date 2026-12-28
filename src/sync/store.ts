import { randomBytes } from 'node:crypto';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { buildSettings, sendsOutside } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { git } from '../core/exec.js';
import { inParallel } from '../core/parallel.js';
import { PRIVATE_FOLDER, home } from '../core/paths.js';
import { parseRemote } from '../core/project.js';
import { clean, redact } from '../core/text.js';
import { Remote } from '../storage/remote.js';
import type {
  Engine,
  ModelInput,
  ProjectEntry,
  Store,
  StoreConfig,
  SyncOptions,
  SyncOutcome,
} from '../types/index.js';
import { buildGraph } from './build.js';
import { committedFiles } from './committed.js';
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
 * of its published graph, or of every one with `full`. Each one is built from a shallow copy under the work
 * folder, which is removed afterwards. One project that fails does not stop the
 * others.
 *
 * @param store - The store.
 * @param options - Which projects, how many at once, and what is allowed.
 * @param engine - The engine to use instead of the configured ones.
 * @returns One outcome for each project, ordered by name.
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
  return inParallel(names, options.parallel, async (name) => {
    try {
      const entry = config.projects[name] as ProjectEntry;
      return await syncProject(store, config, name, entry, options, engine);
    } catch (error) {
      const code = error instanceof SharedgraphError ? error.code : 'unexpected';
      const message = error instanceof Error ? error.message : String(error);
      return { project: name, state: 'failed', error: `${code}: ${redact(clean(message))}` };
    }
  });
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
  const copy = join(home(), 'work', `${PREFIX}${randomBytes(4).toString('hex')}`);
  const root = join(copy, 'r');
  let built: string | undefined;
  try {
    await mkdir(copy, PRIVATE_FOLDER);
    const gitDir = join(copy, `${randomBytes(4).toString('hex')}.git`);
    await git(['init', '--quiet', `--separate-git-dir=${gitDir}`, root]);
    const remote = await Remote.open(entry.url, gitDir);
    const head = (await fromProject(() => remote.branches())).get(entry.branch);
    if (!head) {
      throw new SharedgraphError(
        'git.failed',
        `The repository has no branch ${clean(entry.branch)}.`,
      );
    }
    const meta = published?.meta;
    const before = meta ? { previous: meta.commit } : {};
    const unsigned = config.signatures === 'require' && !published?.signed;
    const unchanged = meta && meta.commit === head && meta.project.key === id.key && !unsigned;
    if (!options.full && unchanged) {
      return { project: name, state: 'current', commit: head, ...before };
    }
    const settings = buildSettings(config, entry);
    const outside = sendsOutside(settings.model);
    if (options.dryRun && !outside) {
      return { project: name, state: 'available', commit: head, ...before };
    }
    await fromProject(() => remote.heads(entry.branch));
    const ref = `refs/remotes/store/${entry.branch}`;
    let sends: { sends?: ModelInput } = {};
    if (outside) {
      sends = { sends: { model: settings.model, ...(await committedFiles(root, ref)) } };
      if (options.dryRun) {
        return { project: name, state: 'available', commit: head, ...before, ...sends };
      }
      if (!options.allowModel) {
        const error = `model.denied: Nothing was sent to the ${settings.model} model; run it again with --yes to agree.`;
        return { project: name, state: 'failed', commit: head, ...before, ...sends, error };
      }
    }
    const bundle = await buildGraph({ id, root, ref }, settings, engine);
    built = dirname(bundle.dir);
    const result = await publishGraph(
      store,
      name,
      bundle,
      published ? { replaces: published.revision } : {},
    );
    const state =
      result.skipped === 'same'
        ? 'current'
        : result.skipped === 'remote-newer'
          ? 'newer'
          : 'published';
    const warnings = result.warnings.length ? { warnings: result.warnings } : {};
    return { project: name, state, commit: bundle.meta.commit, ...before, ...warnings, ...sends };
  } finally {
    for (const folder of [copy, ...(built ? [built] : [])]) {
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
