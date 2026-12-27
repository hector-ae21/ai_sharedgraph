import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { SharedgraphError } from './errors.js';
import { PRIVATE_FOLDER, lockFile } from './paths.js';
import { clean } from './text.js';

const WAIT_MS = 10_000;
const RETRY_MS = 50;
const ABANDONED_MS = 10_000;

/**
 * Runs a task while holding a lock shared by every Sharedgraph process of this
 * home folder. A lock left by a process that no longer runs is taken over.
 * Locks are not reentrant.
 *
 * @param name - Name of the lock.
 * @param task - What to run.
 * @param options - How long to wait for the lock, ten seconds by default.
 * @returns What the task returns.
 * @throws {@link SharedgraphError} `lock.busy` when the lock is not free in time.
 */
export async function withLock<T>(
  name: string,
  task: () => Promise<T>,
  options: { waitMs?: number } = {},
): Promise<T> {
  const path = lockFile(name);
  await mkdir(dirname(path), PRIVATE_FOLDER);
  const owner = JSON.stringify({ pid: process.pid, host: hostname(), token: randomUUID() });
  const deadline = Date.now() + (options.waitMs ?? WAIT_MS);
  while (!(await create(path, owner))) {
    if (await takeOver(path)) continue;
    if (Date.now() >= deadline) {
      throw new SharedgraphError('lock.busy', `Another process holds the lock ${clean(name)}.`, {
        hint: `Wait for it to finish, or delete ${path} if no Sharedgraph process is running.`,
      });
    }
    await delay(RETRY_MS);
  }
  try {
    return await task();
  } finally {
    if ((await read(path)) === owner) await rm(path, { force: true });
  }
}

async function create(path: string, content: string): Promise<boolean> {
  try {
    await writeFile(path, content, { flag: 'wx' });
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST' || code === 'EPERM') return false;
    throw error;
  }
}

async function read(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

async function age(path: string): Promise<number> {
  try {
    return Date.now() - (await stat(path)).mtimeMs;
  } catch {
    return 0;
  }
}

async function isStale(path: string): Promise<boolean> {
  const content = await read(path);
  if (content === null) return false;
  try {
    const owner = JSON.parse(content) as { pid?: unknown; host?: unknown };
    if (typeof owner.pid !== 'number' || owner.host !== hostname()) return false;
    process.kill(owner.pid, 0);
    return false;
  } catch (error) {
    if (error instanceof SyntaxError) return (await age(path)) > ABANDONED_MS;
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/** Removes a stale lock. Only one process at a time may decide that a lock is stale. */
async function takeOver(path: string): Promise<boolean> {
  if (!(await isStale(path))) return false;
  const guard = `${path}.takeover`;
  if (!(await create(guard, String(process.pid)))) {
    if ((await age(guard)) > ABANDONED_MS) await rm(guard, { force: true });
    return false;
  }
  try {
    if (!(await isStale(path))) return false;
    await rm(path, { force: true });
    return true;
  } finally {
    await rm(guard, { force: true });
  }
}
