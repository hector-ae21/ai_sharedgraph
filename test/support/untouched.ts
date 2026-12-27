import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gitIn } from './sandbox.js';

/**
 * Every file of a project with its checksum, the Git configuration, index and
 * hooks included, and what `git status --ignored` says.
 */
function snapshot(root: string): Record<string, string> {
  const result: Record<string, string> = {
    status: gitIn(root, 'status', '--porcelain', '--ignored', '--untracked-files=all'),
    refs: gitIn(root, 'for-each-ref'),
  };
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    const name = relative(root, path).replaceAll('\\', '/');
    if (name.startsWith('.git/objects')) continue;
    result[name] = entry.isFile()
      ? createHash('sha256').update(readFileSync(path)).digest('hex')
      : 'folder';
  }
  return result;
}

/**
 * Runs a command and fails when the project folder is not byte-identical afterwards.
 *
 * @param root - The project.
 * @param command - What to run.
 * @returns What the command returns.
 */
export async function untouched<T>(root: string, command: () => Promise<T>): Promise<T> {
  const before = snapshot(root);
  const result = await command();
  assert.deepEqual(snapshot(root), before);
  return result;
}
