import { CI_PLATFORMS, JOB_MARKER, ciJob } from '../ci/jobs.js';
import { isProjectName } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { backOff } from '../core/retry.js';
import { clean } from '../core/text.js';
import { packageVersion } from '../core/version.js';
import type {
  CiPlatform,
  FolderGraph,
  GraphMeta,
  MigrationResult,
  StoreConfig,
  TreeEntry,
} from '../types/index.js';
import { MAX_FILE_BYTES, parseMeta } from './bundle.js';
import { located, pushGraphs, readTree } from './folders.js';
import { openGitStore, readStoreFile } from './git-store.js';
import { graphEntries } from './graph-files.js';
import {
  GRAPHS_BRANCH,
  encodeBranch,
  listedFolder,
  ownerOfStore,
  projectFolder,
} from './layout.js';
import { Remote } from './remote.js';

const ROUNDS = 5;

/** One `graph/<project>` branch and where its graph goes. */
interface Source {
  name: string;
  revision: string;
  tree: string;
  branch: string;
  path: string[];
  /** The graph in `graphs` is another and newer one, which stays. */
  superseded: boolean;
  /** Whether `graphs` lacks it. */
  missing: boolean;
}

/**
 * Moves a store to the folder layout: copies the tree of every `graph/<project>`
 * branch into `graphs`, as it is, checks that it is there, changes
 * `sharedgraph.yml` and deletes the branches. It can be stopped and repeated at
 * any point, and a graph published meanwhile is not lost: a branch is deleted
 * only while it is at the revision that was copied.
 *
 * Until the layout is changed the branch is the graph of its project; afterwards
 * the newer of the branch and the folder is kept.
 *
 * @param url - Git URL or path of the store.
 * @param options - `dryRun` changes nothing, `keepBranches` deletes no branch and
 * `protectedBranches` also sets `branches: protected`.
 * @returns What was done, or would be.
 * @throws {@link SharedgraphError} `store.*` and `config.invalid`, and
 * `store.conflict` when the store keeps changing.
 */
export async function migrateStore(
  url: string,
  options: { dryRun: boolean; keepBranches: boolean; protectedBranches: boolean },
): Promise<MigrationResult> {
  const store = await openGitStore(url);
  const remote = await Remote.open(url);
  const result: MigrationResult = { copied: [], deleted: [], kept: [], configured: false };
  for (let round = 1; round <= ROUNDS; round += 1) {
    remote.forget();
    const config = await store.readConfig();
    const next = migrated(config, url, options.protectedBranches);
    const tip = (await remote.heads(GRAPHS_BRANCH)).get(GRAPHS_BRANCH) ?? null;
    const all = tip ? await readTree(remote, tip) : [];
    const { sources, kept } = await read(remote, config, next, all);
    result.kept = kept;
    const copies = sources.filter((source) => source.missing);
    const change = JSON.stringify(config) !== JSON.stringify(next);
    if (options.dryRun) {
      return {
        copied: copies.map(copied),
        deleted: options.keepBranches ? [] : sources.map(({ name }) => `graph/${name}`),
        kept,
        configured: change,
      };
    }
    try {
      if (copies.length) {
        const edits = copies.flatMap((source) => [
          ...stale(all, source),
          { path: source.path, tree: source.tree },
        ]);
        await pushGraphs(remote, tip, edits, 'Move graphs to folders');
        await verify(remote, next, copies);
        result.copied.push(...copies.map(copied));
      }
      if (change) {
        await store.writeConfig(next, 'Keep every graph in the branch graphs');
        result.configured = true;
      }
    } catch (error) {
      if (!moved(error) || round === ROUNDS) throw error;
      await backOff(round);
      continue;
    }
    if (options.keepBranches) return result;
    let again = false;
    for (const source of sources) {
      try {
        await remote.push(null, `graph/${source.name}`, source.revision);
        result.deleted.push(`graph/${source.name}`);
      } catch (error) {
        if (!moved(error) || round === ROUNDS) throw error;
        again = true;
      }
    }
    if (!again) return result;
    await backOff(round);
  }
  throw new SharedgraphError('store.conflict', 'The store kept changing while it was moved.', {
    hint: 'Run the command again.',
  });
}

/**
 * The CI platforms whose job, written by `init --ci`, is in a store.
 *
 * @param url - Git URL or path of the store.
 * @returns The platforms.
 */
export async function scheduledJobs(url: string): Promise<CiPlatform[]> {
  const found: CiPlatform[] = [];
  for (const platform of CI_PLATFORMS) {
    const content = await readStoreFile(url, ciJob(platform, packageVersion()).path);
    if (content?.startsWith(`${JOB_MARKER}\n`)) found.push(platform);
  }
  return found;
}

function migrated(config: StoreConfig, url: string, protect: boolean): StoreConfig {
  const owner = config.layout ? undefined : ownerOfStore(url);
  return {
    ...config,
    layout: 'folders',
    ...(owner ? { owner } : {}),
    ...(protect ? { branches: 'protected' as const } : {}),
  };
}

async function read(
  remote: Remote,
  config: StoreConfig,
  next: StoreConfig,
  all: FolderGraph[],
): Promise<{ sources: Source[]; kept: MigrationResult['kept'] }> {
  const heads = await remote.heads('graph/*');
  const sources: Source[] = [];
  const kept: MigrationResult['kept'] = [];
  for (const [ref, revision] of [...heads].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const name = ref.slice('graph/'.length);
    const keep = (reason: string): void => void kept.push({ name: ref, reason });
    if (!isProjectName(name)) {
      keep('it does not name a project');
      continue;
    }
    let meta: GraphMeta;
    let tree: string;
    try {
      const entries = await remote.entries(revision);
      meta = await metaOf(remote, entries);
      tree = await remote.writeTree(entries);
    } catch (error) {
      if (!(error instanceof SharedgraphError)) throw error;
      if (error.code !== 'graph.corrupt' && error.code !== 'graph.version') throw error;
      keep(clean(error.message));
      continue;
    }
    const main = config.projects[name]?.branch ?? meta.branch;
    const branch = meta.branch === meta.commit ? main : meta.branch;
    const folder = encodeBranch(branch);
    if (!folder) {
      keep('its branch name is too long');
      continue;
    }
    const path = [
      ...(listedFolder(next, name) ?? projectFolder(next.owner, meta.project, name)),
      folder,
    ];
    const there = located(next, all, name).find((graph) => graph.branch === branch);
    const superseded = Boolean(
      config.layout && there && there.tree !== tree && !(await isNewer(remote, meta, there)),
    );
    sources.push({
      name,
      revision,
      tree,
      branch,
      path,
      superseded,
      missing:
        !superseded && (there?.tree !== tree || there.folder !== path.slice(0, -1).join('/')),
    });
  }
  return { sources, kept };
}

async function metaOf(remote: Remote, entries: TreeEntry[]): Promise<GraphMeta> {
  const files = graphEntries(entries);
  const entry = files.get('meta.json');
  if (!entry) throw new SharedgraphError('graph.corrupt', 'The graph has no meta.json.');
  return parseMeta(await remote.blob(entry.sha, MAX_FILE_BYTES['meta.json']));
}

async function isNewer(remote: Remote, meta: GraphMeta, there: FolderGraph): Promise<boolean> {
  let other: GraphMeta;
  try {
    other = await metaOf(remote, there.files);
  } catch (error) {
    if (!(error instanceof SharedgraphError) || error.code !== 'graph.corrupt') throw error;
    return true;
  }
  const commits = Date.parse(meta.committedAt) - Date.parse(other.committedAt);
  return commits > 0 || (commits === 0 && Date.parse(meta.builtAt) > Date.parse(other.builtAt));
}

/** The folders of the same graph in other places, to remove. */
function stale(all: FolderGraph[], source: Source): { path: string[]; tree: null }[] {
  const target = source.path.slice(0, -1).join('/');
  const leaf = source.path.at(-2);
  return all
    .filter(
      (graph) =>
        graph.branch === source.branch &&
        graph.folder !== target &&
        graph.folder.split('/').at(-1) === leaf,
    )
    .map((graph) => ({
      path: [...graph.folder.split('/'), source.path.at(-1) as string],
      tree: null,
    }));
}

/** Reads `graphs` again and compares the tree of every copy with that of its branch. */
async function verify(remote: Remote, config: StoreConfig, copies: Source[]): Promise<void> {
  remote.forget();
  const tip = (await remote.heads(GRAPHS_BRANCH)).get(GRAPHS_BRANCH);
  const all = tip ? await readTree(remote, tip) : [];
  for (const { name, branch, tree } of copies) {
    const found = located(config, all, name).find((graph) => graph.branch === branch);
    if (found?.tree !== tree) {
      throw new SharedgraphError('store.conflict', 'The store changed while it was moved.');
    }
  }
}

function copied(source: Source): MigrationResult['copied'][number] {
  return { project: source.name, branch: source.branch, folder: source.path.join('/') };
}

function moved(error: unknown): boolean {
  return error instanceof SharedgraphError && error.code === 'store.conflict';
}
