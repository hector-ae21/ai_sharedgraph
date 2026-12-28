import { randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { retry } from '../storage/bundle.js';
import type { GraphMeta, ProjectId, ProjectStats, Stats } from '../types/index.js';
import { readUserConfig } from './config.js';
import { readBounded } from './files.js';
import { withLock } from './locks.js';
import { home } from './paths.js';

const LOCK = 'stats';
const LOCK_WAIT_MS = 5_000;
const MAX_PROJECTS = 200;
const MAX_KEY = 300;
const MAX_FILE = 1024 * 1024;
const COMMANDS = new Set(['callers', 'calls', 'path', 'impact']);

/**
 * Where the counts are kept.
 *
 * @returns An absolute path under the Sharedgraph home folder.
 */
export function statsFile(): string {
  return join(home(), 'stats.json');
}

/**
 * The counts held on this computer.
 *
 * @returns The counts, or `null` when there is no file that can be read.
 */
export async function readStats(): Promise<Stats | null> {
  try {
    const content = await retry(() => readBounded(statsFile(), MAX_FILE));
    const value = JSON.parse(content?.toString('utf8') ?? '') as Partial<Stats>;
    const projects = value.projects;
    const valid =
      value.version === 1 &&
      typeof value.since === 'string' &&
      typeof projects === 'object' &&
      projects !== null &&
      Object.values(projects).every(
        (project) =>
          typeof project?.questions === 'object' &&
          typeof project.last === 'string' &&
          typeof project.graph?.commit === 'string',
      );
    return valid ? (value as Stats) : null;
  } catch {
    return null;
  }
}

/**
 * Counts the use of a graph, and a question about it when `command` is given,
 * unless `stats` is `false` in the user configuration. Nothing of the question is
 * kept. It never fails.
 *
 * @param id - The project.
 * @param meta - Metadata of the graph used.
 * @param command - The command that was asked.
 */
export async function countUse(id: ProjectId, meta: GraphMeta, command?: string): Promise<void> {
  try {
    if (id.key.length > MAX_KEY || (await readUserConfig()).stats === false) return;
    await withLock(
      LOCK,
      async () => {
        const now = new Date().toISOString();
        const stats = (await readStats()) ?? { version: 1, since: now, projects: {} };
        const known = Object.hasOwn(stats.projects, id.key) ? stats.projects[id.key] : undefined;
        const questions = { ...known?.questions };
        if (command && COMMANDS.has(command)) questions[command] = (questions[command] ?? 0) + 1;
        const project: ProjectStats = {
          questions,
          last: now,
          graph: {
            commit: meta.commit,
            builtAt: meta.builtAt,
            nodes: meta.counts.nodes,
            edges: meta.counts.edges,
            bytes: meta.files.reduce((sum, file) => sum + file.bytes, 0),
          },
        };
        const others = Object.entries(stats.projects)
          .filter(([key]) => key !== id.key)
          .sort(([, a], [, b]) => b.last.localeCompare(a.last))
          .slice(0, MAX_PROJECTS - 1);
        const projects = Object.fromEntries([[id.key, project], ...others]);
        await write({ ...stats, projects });
      },
      { waitMs: LOCK_WAIT_MS },
    );
  } catch {
    return;
  }
}

/** Deletes the counts. */
export async function resetStats(): Promise<void> {
  await withLock(LOCK, () => rm(statsFile(), { force: true }), { waitMs: LOCK_WAIT_MS });
}

async function write(stats: Stats): Promise<void> {
  const temporary = `${statsFile()}.${randomUUID()}`;
  try {
    await writeFile(temporary, JSON.stringify(stats), { mode: 0o600 });
    await retry(() => rename(temporary, statsFile()));
  } finally {
    await rm(temporary, { force: true });
  }
}
