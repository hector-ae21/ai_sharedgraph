import { createHash } from 'node:crypto';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { refreshDue } from '../core/backoff.js';
import { PRIVATE_FOLDER, home } from '../core/paths.js';
import { currentProject } from '../core/project.js';
import { knownRoots, rememberRoot } from '../core/roots.js';
import { plural } from '../core/text.js';
import { localGraph } from '../sync/local.js';
import { selectGraph } from '../sync/select.js';
import type { GraphMeta } from '../types/index.js';
import { refreshBelowInBackground, refreshInBackground } from './refresh.js';

const STALE_MS = 60 * 60 * 1000;
const STALE_BELOW_MS = 24 * STALE_MS;

/**
 * What a coding agent is told when a session starts in a folder: which graph
 * exists and how to query it. A missing copy, or one checked more than an hour
 * ago, is fetched in the background, unless a recent attempt failed or found no
 * graph. In a folder that is not a project but has
 * known projects with a graph below, it says how many and how to pick one, and
 * copies older than a day are updated, at most once a day for that folder.
 * Nothing read from the graph or the store is free text, but the branch named in
 * a store with folders, which is cleaned.
 *
 * @param cwd - Folder of the session.
 * @param refresh - Starts the update of a project given by its root.
 * @param refreshBelow - Starts the update of every project below a folder.
 * @returns At most seven lines, or `''` when there is no copy of a graph to offer.
 */
export async function sessionStart(
  cwd: string,
  refresh: (root: string) => void = refreshInBackground,
  refreshBelow: (folder: string) => void = refreshBelowInBackground,
): Promise<string> {
  try {
    const project = await currentProject(cwd);
    if (!project) return await below(cwd, refreshBelow);
    await rememberRoot(project.id, project.root);
    const { graph: local, note } = await selectGraph(project);
    const age = local ? Date.now() - Date.parse(local.fetchedAt) : Number.NaN;
    const text = local ? sessionText(local.meta, note) : '';
    if (!(age >= 0 && age < STALE_MS) && (await refreshDue(project.id.key))) {
      try {
        refresh(project.root);
      } catch {
        return text;
      }
    }
    return text;
  } catch {
    return '';
  }
}

/**
 * The lines that tell an agent about a graph.
 *
 * @param meta - Metadata of the graph.
 * @param note - In a store with folders, the line that names the branch used.
 * @returns Five lines without free text from the graph, and the note.
 */
export function sessionText(meta: GraphMeta, note?: string): string {
  const commit = /^[0-9a-f]{7,64}$/i.test(meta.commit) ? meta.commit.slice(0, 10) : 'unknown';
  return [
    `Sharedgraph has a code graph of this project (commit ${commit}${builtAgo(meta.builtAt)}).`,
    'Who calls a function: sharedgraph callers <name[@file]> [--deep]',
    'What a function calls: sharedgraph calls <name[@file]> [--deep]',
    'How one function reaches another: sharedgraph path <from> <to>',
    'For anything else, search the files.',
    ...(note ? [note] : []),
  ].join('\n');
}

async function below(folder: string, refresh: (folder: string) => void): Promise<string> {
  const roots = await knownRoots(folder);
  const projects = new Map(roots.map((entry) => [entry.id.key, entry.id]));
  const copies = (await Promise.all([...projects.values()].map((id) => localGraph(id)))).filter(
    (copy) => copy !== null,
  );
  if (!copies.length) return '';
  const stale = copies.some((copy) => !(Date.now() - Date.parse(copy.fetchedAt) < STALE_BELOW_MS));
  if (stale) {
    try {
      if (await dueBelow(folder)) refresh(resolve(folder));
    } catch {
      return belowText(copies.length);
    }
  }
  return belowText(copies.length);
}

async function dueBelow(folder: string): Promise<boolean> {
  const path = resolve(folder);
  const key = process.platform === 'win32' ? path.toLowerCase() : path;
  const marks = join(home(), 'refreshed');
  const mark = join(marks, createHash('sha256').update(key).digest('hex').slice(0, 16));
  await mkdir(marks, PRIVATE_FOLDER);
  try {
    await writeFile(mark, '', { flag: 'wx' });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const handle = await open(mark, 'r+');
  try {
    if (Date.now() - (await handle.stat()).mtimeMs < STALE_BELOW_MS) return false;
    const now = new Date();
    await handle.utimes(now, now);
    return true;
  } finally {
    await handle.close();
  }
}

function belowText(count: number): string {
  const graphs = `${count === 1 ? 'a code graph' : 'code graphs'} for ${plural(count, 'project')}`;
  return [
    `Sharedgraph has ${graphs} below this folder; pick one with -C <project folder>.`,
    'Who calls a function: sharedgraph -C <project folder> callers <name[@file]> [--deep]',
    'What a function calls: sharedgraph -C <project folder> calls <name[@file]> [--deep]',
    'How one function reaches another: sharedgraph -C <project folder> path <from> <to>',
    'For anything else, search the files.',
  ].join('\n');
}

function builtAgo(builtAt: string): string {
  const hours = Math.floor((Date.now() - Date.parse(builtAt)) / 3_600_000);
  if (!(hours >= 0)) return '';
  if (hours < 1) return ', built less than an hour ago';
  const [amount, unit] = hours < 48 ? [hours, 'hour'] : [Math.floor(hours / 24), 'day'];
  return `, built ${amount} ${unit}${amount === 1 ? '' : 's'} ago`;
}
