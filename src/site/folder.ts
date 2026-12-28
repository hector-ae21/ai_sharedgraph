import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { SharedgraphError } from '../core/errors.js';
import { readBounded } from '../core/files.js';
import { clean } from '../core/text.js';
import { retry } from '../storage/bundle.js';
import { MARKER } from './page.js';

const WRITTEN = /^(?:assets\/[a-z-]+\.(?:css|js)|data\/\d+\.js)$/;
const LEFT_OVER = /^\.sharedgraph-(?:new|old)-[0-9a-f-]+$/;
const MAX_INDEX_BYTES = 1024 * 1024;

/** A folder a page may be written to. */
export interface Target {
  /** Its path. */
  path: string;
  /** Whether it is there already. */
  exists: boolean;
  /** The files of the page it holds, as relative paths. */
  written: string[];
}

function refused(path: string, why: string): SharedgraphError {
  return new SharedgraphError('usage.invalid', `${clean(path)} ${why}.`, {
    hint: 'Name a folder that is new, empty or holds a page of Sharedgraph with --out.',
  });
}

/** The files a former page says it wrote, or `null` when the folder holds none. */
async function formerFiles(path: string): Promise<string[] | null> {
  const content = await readBounded(join(path, 'index.html'), MAX_INDEX_BYTES, {
    followLinks: false,
  }).catch(() => null);
  const html = content?.toString('utf8');
  if (!html?.includes(MARKER)) return null;
  const listed = /<meta name="sharedgraph-files" content="([^"]*)">/.exec(html)?.[1] ?? '';
  return ['index.html', ...listed.split(' ').filter((file) => WRITTEN.test(file))];
}

/**
 * Looks at the folder a page is going to be written to. Nothing is changed.
 *
 * @param path - The folder.
 * @returns What it holds.
 * @throws {@link SharedgraphError} `usage.invalid` when it is not a folder, or
 * holds something else than a page of Sharedgraph.
 */
export async function inspectTarget(path: string): Promise<Target> {
  const info = await stat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw refused(path, 'cannot be read');
  });
  if (!info) return { path, exists: false, written: [] };
  if (!info.isDirectory()) throw refused(path, 'is not a folder');
  const names = (await readdir(path)).filter((name) => !LEFT_OVER.test(name));
  if (!names.length) return { path, exists: true, written: [] };
  const written = await formerFiles(path);
  if (!written) throw refused(path, 'is not empty and is not a page of Sharedgraph');
  for (const name of ['assets', 'data']) {
    const folder = await lstat(join(path, name)).catch(() => null);
    if (folder && !folder.isDirectory()) throw refused(path, `has a ${name} that is not a folder`);
  }
  return { path, exists: true, written };
}

/**
 * Makes an empty folder to prepare a page in, on the same disk as the target.
 *
 * @param target - The target.
 * @returns Its path. It holds the folders `assets` and `data`.
 */
export async function stagingFolder(target: Target): Promise<string> {
  const name = `.sharedgraph-new-${randomUUID()}`;
  const path = target.exists ? join(target.path, name) : `${target.path}${name}`;
  await mkdir(join(path, 'assets'), { recursive: true });
  await mkdir(join(path, 'data'));
  return path;
}

async function present(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}

async function move(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  await retry(() => rename(from, to));
}

/** Replaces the files of the former page, and puts them back when something fails. */
async function replace(staging: string, target: Target, files: string[]): Promise<void> {
  const own = new Set(target.written);
  for (const file of files) {
    if (!own.has(file) && (await present(join(target.path, file)))) {
      throw refused(target.path, `has a ${file} that Sharedgraph did not write`);
    }
  }
  const aside = join(target.path, `.sharedgraph-old-${randomUUID()}`);
  const moved: string[] = [];
  const added: string[] = [];
  try {
    for (const file of own) {
      if (!(await present(join(target.path, file)))) continue;
      await move(join(target.path, file), join(aside, file));
      moved.push(file);
    }
    for (const file of files) {
      await move(join(staging, file), join(target.path, file));
      added.push(file);
    }
  } catch (error) {
    for (const file of added) await rm(join(target.path, file), { force: true });
    for (const file of moved) await move(join(aside, file), join(target.path, file));
    await rm(aside, { recursive: true, force: true });
    throw error;
  }
  await rm(aside, { recursive: true, force: true }).catch(() => {});
}

/**
 * Puts a prepared page in place. A new folder appears at once. In an existing one
 * only the files of the former page are replaced or removed, the document last,
 * and a failure leaves the former page as it was.
 *
 * @param staging - Folder from {@link stagingFolder} with the new page.
 * @param target - The target, as inspected.
 * @param files - The files of the new page, `index.html` last.
 * @throws {@link SharedgraphError} `usage.invalid` when a file that was not
 * written by Sharedgraph is in the way.
 */
export async function installPage(staging: string, target: Target, files: string[]): Promise<void> {
  if (!target.exists) {
    await retry(() => rename(staging, target.path));
    return;
  }
  await replace(staging, target, files);
  await rm(staging, { recursive: true, force: true }).catch(() => {});
}
