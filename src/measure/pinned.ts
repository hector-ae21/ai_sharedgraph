import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_EXCLUDE } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { git, runGit } from '../core/exec.js';
import { PRIVATE_FOLDER, graphDir, home, safeSegment } from '../core/paths.js';
import { currentProject } from '../core/project.js';
import { buildGraph } from '../sync/build.js';
import { localGraph, setCurrent } from '../sync/local.js';
import type { Engine, GraphMeta, ProjectContext } from '../types/index.js';
import type { GraphRecord, PinnedProject } from './types.js';

/** A pinned project on this computer. */
export interface Checkout {
  /** Folder of the clone. */
  root: string;
  /** Sharedgraph folder used for this project only. */
  home: string;
}

/**
 * Clones a project at its commit into the cache of measurements, or reuses the
 * clone when it is clean and at that commit.
 *
 * @param name - Name of the project in the questions.
 * @param pinned - Repository and commit.
 * @returns Where it is.
 * @throws {@link SharedgraphError} `git.failed` when the commit cannot be checked out.
 */
export async function checkout(name: string, pinned: PinnedProject): Promise<Checkout> {
  const base = join(
    home(),
    'measure',
    `${safeSegment(name) || 'project'}-${pinned.commit.slice(0, 12)}`,
  );
  const found = { root: join(base, 'repo'), home: join(base, 'home') };
  if (await at(found.root, pinned)) return found;
  await rm(found.root, { recursive: true, force: true });
  await mkdir(found.root, PRIVATE_FOLDER);
  const cwd = found.root;
  await git(['init', '--quiet'], { cwd });
  await git(['config', 'core.autocrlf', 'false'], { cwd });
  await git(['remote', 'add', '--', 'origin', pinned.url], { cwd });
  const shallow = await runGit(['fetch', '--quiet', '--depth', '1', 'origin', pinned.commit], {
    remote: true,
    cwd,
  });
  if (shallow.code !== 0)
    await git(['fetch', '--quiet', '--tags', 'origin'], { cwd, remote: true });
  await git(['checkout', '--quiet', '--detach', pinned.commit], { cwd });
  if (!(await at(found.root, pinned))) {
    throw new SharedgraphError('git.failed', `The clone of ${name} is not at its commit.`);
  }
  return found;
}

/**
 * The graph of a pinned project, built with the engine the first time.
 *
 * @param name - Name of the project in the questions.
 * @param where - Its clone.
 * @param commit - Commit of the clone.
 * @param engine - Engine that builds it.
 * @returns The project, the graph and what building it took.
 */
export async function pinnedGraph(
  name: string,
  where: Checkout,
  commit: string,
  engine: Engine,
): Promise<{ project: ProjectContext; meta: GraphMeta; dir: string; record: GraphRecord }> {
  const project = await currentProject(where.root);
  if (!project) {
    throw new SharedgraphError('project.unknown', `The URL of ${name} does not name a repository.`);
  }
  return inHome(where.home, async () => {
    const file = join(where.home, 'build.json');
    let local = await localGraph(project.id);
    let record = await readRecord(file);
    if (!local || !record || local.meta.commit !== commit) {
      const started = Date.now();
      const bundle = await buildGraph(
        { id: project.id, root: where.root, ref: commit },
        { engine: engine.id, model: 'none', exclude: [...DEFAULT_EXCLUDE] },
        engine,
      );
      const ms = Date.now() - started;
      const target = join(graphDir(project.id), commit);
      await mkdir(target, PRIVATE_FOLDER);
      for (const entry of await readdir(bundle.dir)) {
        await copyFile(join(bundle.dir, entry), join(target, entry));
      }
      await setCurrent(project.id, commit);
      const { size } = await stat(join(target, 'graph.json.gz'));
      record = { project: name, commit, ms, bytes: size, ...bundle.meta.counts };
      await writeFile(file, JSON.stringify(record));
      local = await localGraph(project.id);
    }
    if (!local) {
      throw new SharedgraphError('graph.corrupt', `The graph built for ${name} cannot be read.`);
    }
    return { project, meta: local.meta, dir: local.dir, record };
  });
}

/** What was noted about a build, or `null` when there is no note that can be used. */
async function readRecord(file: string): Promise<GraphRecord | null> {
  try {
    const value = JSON.parse(await readFile(file, 'utf8')) as Partial<GraphRecord> | null;
    const numbers = [value?.ms, value?.bytes, value?.nodes, value?.edges];
    return numbers.every((number) => typeof number === 'number') ? (value as GraphRecord) : null;
  } catch {
    return null;
  }
}

async function at(root: string, pinned: PinnedProject): Promise<boolean> {
  const read = async (args: string[]): Promise<string | null> => {
    try {
      const result = await runGit(args, { cwd: root });
      return result.code === 0 ? result.stdout.toString('utf8').trim() : null;
    } catch {
      return null;
    }
  };
  if (!(await stat(join(root, '.git')).catch(() => null))) return false;
  return (
    (await read(['rev-parse', 'HEAD'])) === pinned.commit &&
    (await read(['status', '--porcelain'])) === ''
  );
}

async function inHome<T>(folder: string, task: () => Promise<T>): Promise<T> {
  const before = process.env.SHAREDGRAPH_HOME;
  process.env.SHAREDGRAPH_HOME = folder;
  try {
    return await task();
  } finally {
    if (before === undefined) delete process.env.SHAREDGRAPH_HOME;
    else process.env.SHAREDGRAPH_HOME = before;
  }
}
