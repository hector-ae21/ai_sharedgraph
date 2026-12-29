import type { Dirent } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { noteRefresh } from '../core/backoff.js';
import { SharedgraphError } from '../core/errors.js';
import { inParallel } from '../core/parallel.js';
import { currentProject } from '../core/project.js';
import { rememberRoot } from '../core/roots.js';
import { clean, redact } from '../core/text.js';
import type { ProjectContext, PullOutcome, Store } from '../types/index.js';
import { findEntry, findStore } from './shared.js';

const DEPTH = 6;
const PARALLEL = 4;
const SKIPPED = new Set(['.git', 'node_modules', 'vendor']);

/**
 * The Git working trees at or below a folder, at most six levels down. A tree
 * that is found is not entered, so nested repositories are left out. Links and
 * folders that cannot be read are skipped.
 *
 * @param under - The folder to search.
 * @returns Their roots, ordered.
 * @throws `usage.invalid` when the folder cannot be read.
 */
export async function findRepositories(under: string): Promise<string[]> {
  const found: string[] = [];
  const visit = async (folder: string, depth: number): Promise<void> => {
    let entries: Dirent[];
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch (error) {
      if (depth > 0) return;
      throw new SharedgraphError('usage.invalid', `Cannot read the folder ${clean(under)}.`, {
        cause: error,
      });
    }
    if (entries.some((entry) => entry.name === '.git')) {
      found.push(folder);
      return;
    }
    if (depth >= DEPTH) return;
    for (const entry of entries) {
      if (entry.isDirectory() && !SKIPPED.has(entry.name)) {
        await visit(join(folder, entry.name), depth + 1);
      }
    }
  };
  await visit(under, 0);
  return found.sort();
}

/**
 * Fetches the graph of every project checked out below a folder, four at a
 * time. The store is looked up once for each owner, and one project that fails
 * does not stop the others.
 *
 * @param under - The folder to search.
 * @param dryRun - Only say which graphs would be fetched.
 * @returns One outcome for each project, ordered by its key.
 */
export async function pullUnder(under: string, dryRun: boolean): Promise<PullOutcome[]> {
  const repositories = await findRepositories(under);
  const projects = new Map<string, { project: ProjectContext; roots: string[] }>();
  const found = await inParallel(repositories, PARALLEL, (root) => currentProject(root));
  for (const project of found) {
    if (!project) continue;
    await rememberRoot(project.id, project.root);
    const known = projects.get(project.id.key);
    if (known) known.roots.push(project.root);
    else projects.set(project.id.key, { project, roots: [project.root] });
  }

  const stores = new Map<string, Promise<Store | null>>();
  const storeOf = (project: ProjectContext): Promise<Store | null> => {
    const owner = `${project.id.host}/${project.id.owner}`.toLowerCase();
    const store = stores.get(owner) ?? findStore(project);
    stores.set(owner, store);
    return store;
  };
  const ordered = [...projects.values()].sort((left, right) =>
    left.project.id.key < right.project.id.key ? -1 : 1,
  );
  const pullOne = async ({ project, roots }: (typeof ordered)[number]): Promise<PullOutcome> => {
    const base = { project: project.id.key, roots };
    if (!dryRun) await noteRefresh(project.id.key, false);
    try {
      const store = await storeOf(project);
      if (!store) return { ...base, state: 'no-graph', noStore: true };
      if (dryRun) {
        const entry = findEntry(await store.readConfig(), project.id);
        const graph = await store.find(entry?.name ?? project.id.name);
        if (!graph) return { ...base, state: 'no-graph' };
        if (!graph.meta) {
          throw new SharedgraphError(
            graph.problem ?? 'graph.corrupt',
            'The published graph cannot be read.',
          );
        }
        if (graph.meta.project.key !== project.id.key) return { ...base, state: 'no-graph' };
        const { localGraph } = await import('../sync/local.js');
        const { keepsBuild } = await import('../sync/pull.js');
        const local = await localGraph(project.id);
        if (local && (await keepsBuild(local, graph.meta))) {
          return { ...base, state: 'current', commit: local.meta.commit, builtHere: true };
        }
        return { ...base, state: 'available', commit: graph.meta.commit };
      }
      const { pullGraph } = await import('../sync/pull.js');
      const graph = await pullGraph(project.id, { store });
      if (!graph) return { ...base, state: 'no-graph' };
      const state = graph.updated ? 'updated' : 'current';
      const built = graph.keptBuild ? { builtHere: true as const } : {};
      const warned = graph.warning ? { warning: graph.warning } : {};
      const each = graph.branches ? { branches: graph.branches.map((found) => found.branch) } : {};
      return { ...base, state, commit: graph.meta.commit, ...built, ...warned, ...each };
    } catch (error) {
      if (error instanceof SharedgraphError && error.code === 'graph.missing') {
        return { ...base, state: 'no-graph' };
      }
      const code = error instanceof SharedgraphError ? error.code : 'unexpected';
      const message = error instanceof Error ? error.message : String(error);
      return { ...base, state: 'failed', error: `${code}: ${redact(clean(message))}` };
    }
  };
  return inParallel(ordered, PARALLEL, async (item) => {
    const outcome = await pullOne(item);
    const ok = outcome.state !== 'failed' && outcome.state !== 'no-graph';
    if (!dryRun && ok) await noteRefresh(item.project.id.key, true);
    return outcome;
  });
}
