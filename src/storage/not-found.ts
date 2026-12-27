import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PRIVATE_FOLDER, home, storeDir } from '../core/paths.js';
import { retry } from './bundle.js';

const LONGEST_MS = 24 * 60 * 60 * 1000;
const REMEMBER_MS = { 'store.missing': LONGEST_MS, 'store.denied': 60 * 60 * 1000 } as const;

/**
 * Whether a store was looked for lately and could not be used: not found during
 * the last day, or denied during the last hour.
 *
 * @param url - The store URL.
 * @returns Whether to skip looking for it.
 */
export async function isRememberedNotFound(url: string): Promise<boolean> {
  const left = ((await read())[storeDir(url)] ?? 0) - Date.now();
  return left > 0 && left <= LONGEST_MS;
}

/**
 * Remembers that a store could not be used.
 *
 * @param url - The store URL.
 * @param reason - How it failed, which sets for how long it is remembered.
 */
export async function rememberNotFound(
  url: string,
  reason: keyof typeof REMEMBER_MS,
): Promise<void> {
  await write({ ...(await read()), [storeDir(url)]: Date.now() + REMEMBER_MS[reason] });
}

/**
 * Drops what is remembered about a store.
 *
 * @param url - The store URL.
 */
export async function forgetNotFound(url: string): Promise<void> {
  const entries = await read();
  if (!(storeDir(url) in entries)) return;
  delete entries[storeDir(url)];
  await write(entries);
}

function file(): string {
  return join(home(), 'stores', 'not-found.json');
}

async function read(): Promise<Record<string, number>> {
  try {
    const value: unknown = JSON.parse(await readFile(file(), 'utf8'));
    return value !== null && typeof value === 'object' ? (value as Record<string, number>) : {};
  } catch {
    return {};
  }
}

async function write(entries: Record<string, number>): Promise<void> {
  const temporary = `${file()}.${randomUUID()}`;
  await mkdir(join(home(), 'stores'), PRIVATE_FOLDER);
  try {
    await writeFile(temporary, JSON.stringify(entries));
    await retry(() => rename(temporary, file()));
  } finally {
    await rm(temporary, { force: true });
  }
}
