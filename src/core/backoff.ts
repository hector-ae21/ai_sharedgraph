import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PRIVATE_FOLDER, home } from './paths.js';

const FIRST_WAIT_MS = 60 * 60 * 1000;
const LATER_WAIT_MS = 24 * FIRST_WAIT_MS;

/**
 * Whether the graph of a project may be refreshed in the background: it has not
 * failed lately, or the wait after its last failure is over.
 *
 * @param key - Identity of the project.
 * @returns `false` while the wait lasts.
 */
export async function refreshDue(key: string): Promise<boolean> {
  const left = (await read(key)).until - Date.now();
  return !(left > 0 && left <= LATER_WAIT_MS);
}

/**
 * Notes how a refresh of a project ended. A failure, a missing graph included,
 * holds background refreshes for an hour, and for a day when it repeats after
 * that; a success ends the wait. A failure to write is ignored.
 *
 * @param key - Identity of the project.
 * @param ok - Whether a graph was fetched or is current.
 */
export async function noteRefresh(key: string, ok: boolean): Promise<void> {
  try {
    if (ok) {
      await rm(file(key), { force: true });
      return;
    }
    const last = await read(key);
    if (!(await refreshDue(key))) return;
    const wait = last.failures > 0 ? LATER_WAIT_MS : FIRST_WAIT_MS;
    await mkdir(join(home(), 'refreshed'), PRIVATE_FOLDER);
    const next = { failures: last.failures + 1, until: Date.now() + wait };
    await writeFile(file(key), JSON.stringify(next));
  } catch {
    return;
  }
}

function file(key: string): string {
  const digest = createHash('sha256').update(key).digest('hex').slice(0, 16);
  return join(home(), 'refreshed', `${digest}.backoff`);
}

async function read(key: string): Promise<{ failures: number; until: number }> {
  try {
    const value = JSON.parse(await readFile(file(key), 'utf8')) as {
      failures?: unknown;
      until?: unknown;
    };
    if (typeof value.failures === 'number' && typeof value.until === 'number') {
      return { failures: value.failures, until: value.until };
    }
  } catch {
    return { failures: 0, until: 0 };
  }
  return { failures: 0, until: 0 };
}
