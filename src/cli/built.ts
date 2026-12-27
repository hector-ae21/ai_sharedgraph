import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PRIVATE_FOLDER, workDir } from '../core/paths.js';
import type { GraphBundle, ProjectId } from '../types/index.js';

const POINTER = 'built.json';

/**
 * Notes which bundle of a project was built last, for `publish` to find it.
 *
 * @param id - The project.
 * @param bundle - The bundle that was built.
 */
export async function rememberBuild(id: ProjectId, bundle: GraphBundle): Promise<void> {
  await mkdir(workDir(id), PRIVATE_FOLDER);
  await writeFile(join(workDir(id), POINTER), JSON.stringify({ dir: bundle.dir }));
}

/**
 * The bundle of a project built last on this computer.
 *
 * @param id - The project.
 * @returns The bundle, or `null` when there is none that can be read.
 */
export async function lastBuild(id: ProjectId): Promise<GraphBundle | null> {
  const { parseMeta } = await import('../storage/bundle.js');
  try {
    const pointer = JSON.parse(await readFile(join(workDir(id), POINTER), 'utf8')) as {
      dir?: unknown;
    };
    if (typeof pointer.dir !== 'string') return null;
    const meta = parseMeta(await readFile(join(pointer.dir, 'meta.json')));
    return meta.project.key === id.key ? { meta, dir: pointer.dir } : null;
  } catch {
    return null;
  }
}
