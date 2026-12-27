import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { KnownRoot, ProjectId } from '../types/index.js';
import { withLock } from './locks.js';
import { PRIVATE_FOLDER, home } from './paths.js';

const FILE = 'roots.json';
const LOCK_WAIT_MS = 2000;

/**
 * Notes where a project is checked out on this computer. Nothing is written when
 * it is already noted, and a failure to write is ignored.
 *
 * @param id - The project.
 * @param root - Root of its working tree.
 */
export async function rememberRoot(id: ProjectId, root: string): Promise<void> {
  try {
    const path = resolve(root);
    const key = comparable(path);
    const noted = (entries: KnownRoot[]): boolean =>
      entries.some((entry) => comparable(entry.root) === key && entry.id.key === id.key);
    if (noted(await read())) return;
    await update((entries) => [
      ...entries.filter((entry) => comparable(entry.root) !== key),
      { id, root: path },
    ]);
  } catch {
    return;
  }
}

/**
 * The checkouts noted below a folder, the folder itself included. Those that no
 * longer exist are forgotten.
 *
 * @param under - A folder.
 * @returns The checkouts, ordered by folder.
 */
export async function knownRoots(under: string): Promise<KnownRoot[]> {
  const entries = await read();
  const present = await Promise.all(entries.map((entry) => exists(entry.root)));
  const gone = new Set(
    entries.filter((_, index) => !present[index]).map((entry) => comparable(entry.root)),
  );
  if (gone.size > 0) {
    await update((current) => current.filter((entry) => !gone.has(comparable(entry.root)))).catch(
      () => {},
    );
  }
  const base = comparable(await real(under));
  const prefix = base.endsWith(sep) ? base : `${base}${sep}`;
  const found = [];
  for (const entry of entries) {
    if (gone.has(comparable(entry.root))) continue;
    const path = comparable(await real(entry.root));
    if (path === base || path.startsWith(prefix)) found.push(entry);
  }
  return found.sort((left, right) => (left.root < right.root ? -1 : 1));
}

function comparable(path: string): string {
  const absolute = resolve(path);
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

async function real(path: string): Promise<string> {
  return realpath(path).catch(() => resolve(path));
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    (info) => info.isDirectory(),
    () => false,
  );
}

async function read(): Promise<KnownRoot[]> {
  try {
    const value = JSON.parse(await readFile(join(home(), FILE), 'utf8')) as { roots?: unknown };
    return Array.isArray(value.roots) ? value.roots.filter(isKnownRoot) : [];
  } catch {
    return [];
  }
}

function isKnownRoot(value: unknown): value is KnownRoot {
  const entry = value as Partial<KnownRoot> | null;
  return (
    typeof entry?.root === 'string' &&
    typeof entry.id?.key === 'string' &&
    typeof entry.id.host === 'string' &&
    typeof entry.id.owner === 'string' &&
    typeof entry.id.name === 'string'
  );
}

async function update(change: (entries: KnownRoot[]) => KnownRoot[]): Promise<void> {
  await mkdir(home(), PRIVATE_FOLDER);
  await withLock(
    'roots',
    async () => {
      const file = join(home(), FILE);
      const temporary = `${file}.${randomUUID()}`;
      try {
        await writeFile(temporary, JSON.stringify({ version: 1, roots: change(await read()) }));
        await rename(temporary, file);
      } finally {
        await rm(temporary, { force: true });
      }
    },
    { waitMs: LOCK_WAIT_MS },
  );
}
