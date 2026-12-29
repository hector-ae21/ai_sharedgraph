import { runGit } from '../core/exec.js';
import { clean } from '../core/text.js';
import type { LocalBranches, ProjectId } from '../types/index.js';
import { localBranches, localGraph } from './local.js';

/** A copy of a graph held on this computer. */
type Held = NonNullable<Awaited<ReturnType<typeof localGraph>>>;

/** The copy a query of a checkout reads. */
export interface Selection {
  /** The copy, or `null` when there is none. */
  graph: Held | null;
  /** In a store with folders, one line that says which branch and commit it is of. */
  note?: string;
}

/**
 * The copy of a graph a checkout is answered with, without the network. In a
 * store with folders it is the graph built here of `HEAD`, the graph of the
 * current branch, or the published one the current branch comes from: the one
 * whose commit leaves the fewest commits of `HEAD` out, which is the one with the
 * nearest merge base, the main branch on a tie. Otherwise it is the only copy there is.
 *
 * @param project - Identity, working tree, commit and branch of the checkout.
 * @returns The copy and what to say about it.
 */
export async function selectGraph(project: {
  id: ProjectId;
  root: string;
  head: string;
  branch: string | null;
}): Promise<Selection> {
  const [known, current] = await Promise.all([localBranches(project.id), localGraph(project.id)]);
  if (!known) return { graph: current };
  if (current?.builtIn && current.meta.commit === project.head) return noted(current);
  const own = project.branch === null ? null : await localGraph(project.id, project.branch);
  if (own) return noted(own);
  const nearest = await nearestPublished(project, known);
  const graph = nearest === null ? current : await localGraph(project.id, nearest);
  if (!graph) return { graph: current };
  return noted(graph, nearest !== null && project.branch !== null);
}

/**
 * The copy of another project that goes with a branch: its graph of the same
 * branch when that is published, otherwise that of its main branch.
 *
 * @param id - The other project.
 * @param branch - The branch, or `null` on a detached `HEAD`.
 * @returns The copy and what to say about it.
 */
export async function graphOfBranch(id: ProjectId, branch: string | null): Promise<Selection> {
  const known = await localBranches(id);
  if (!known) return { graph: await localGraph(id) };
  const same = branch !== null && known.branches[branch]?.published ? branch : known.main;
  const graph = (await localGraph(id, same)) ?? (await localGraph(id));
  return graph ? noted(graph) : { graph };
}

function noted(graph: Held, inherited = false): Selection {
  const { branch, commit } = graph.meta;
  const name = branch === commit ? 'a detached HEAD' : `branch ${clean(branch)}`;
  const why = inherited ? ', the nearest to the current branch' : '';
  return { graph, note: `graph: ${name} at ${commit.slice(0, 10)}${why}` };
}

async function nearestPublished(
  project: { root: string },
  known: LocalBranches,
): Promise<string | null> {
  const published = Object.entries(known.branches)
    .filter(([, pointer]) => pointer.published)
    .map(([branch]) => branch)
    .sort((a, b) => Number(b === known.main) - Number(a === known.main) || (a < b ? -1 : 1));
  if (published.length < 2) return published[0] ?? null;
  const [first, ...rest] = published as [string, ...string[]];
  const distances = await Promise.all(
    [first, ...rest].map(async (branch) => ({
      branch,
      distance: await distanceTo(project.root, known.branches[branch]?.commit),
    })),
  );
  const near = distances
    .filter((found): found is { branch: string; distance: number } => found.distance !== null)
    .sort((a, b) => a.distance - b.distance);
  return near[0]?.branch ?? first;
}

/** Commits of `HEAD` since its merge base with the commit of a graph, or `null`. */
async function distanceTo(root: string, commit?: string): Promise<number | null> {
  if (!commit || !/^[0-9a-f]{40,64}$/.test(commit)) return null;
  try {
    const count = await runGit(['rev-list', '--count', `${commit}..HEAD`, '--'], { cwd: root });
    return count.code === 0 ? Number(count.stdout.toString('utf8').trim()) : null;
  } catch {
    return null;
  }
}
