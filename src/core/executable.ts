import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { isSea } from 'node:sea';

/** How to start a program without a shell. */
export interface Executable {
  /** The program. */
  command: string;
  /** Arguments that go before the caller's. */
  prefix: string[];
}

const SHIM_TARGET = /"%(?:~dp0|dp0%)\\?([^"%]+\.(?:exe|c?js|mjs))"/gi;

/**
 * Finds a program on `PATH` in a form that runs without a shell. On Windows the
 * `.cmd` shim that npm writes is followed to the file it starts. A JavaScript
 * file runs with the Node.js of this process, or with the `node` on `PATH` in an
 * executable of Sharedgraph. Empty and relative entries of `PATH` are ignored,
 * so the current folder is never searched.
 *
 * @param name - Name of the program.
 * @returns How to start it, or `null` when it is not found.
 */
export function findExecutable(name: string): Executable | null {
  for (const entry of (process.env.PATH ?? process.env.Path ?? '').split(delimiter)) {
    const folder = process.platform === 'win32' ? entry.replace(/^"(.*)"$/, '$1') : entry;
    if (!isFull(folder)) continue;
    const found =
      process.platform === 'win32' ? onWindows(folder, name) : script(join(folder, name));
    if (found) return found;
  }
  return null;
}

/** A folder that does not depend on the current folder or drive. */
function isFull(folder: string): boolean {
  if (process.platform === 'win32') return /^(?:[a-z]:[\\/]|\\\\)/i.test(folder);
  return isAbsolute(folder);
}

function onWindows(folder: string, name: string): Executable | null {
  const native = join(folder, `${name}.exe`);
  if (isFile(native)) return { command: native, prefix: [] };
  const shim = join(folder, `${name}.cmd`);
  return isFile(shim) ? fromShim(shim) : null;
}

/**
 * The file a `.cmd` shim of npm starts: the first one named on a line that
 * passes the arguments on, other than the `node.exe` the shim may look for.
 *
 * @param content - Text of the shim.
 * @returns The path relative to the folder of the shim, or `null`.
 */
export function shimTarget(content: string): string | null {
  for (const line of content.split(/\r?\n/)) {
    if (!line.trimEnd().endsWith('%*')) continue;
    for (const [, target] of line.matchAll(SHIM_TARGET)) {
      if (target && !/(^|[\\/])node\.exe$/i.test(target)) return target;
    }
  }
  return null;
}

/**
 * How to start what a `.cmd` shim starts, without the shell it needs.
 *
 * @param shim - Path of the shim.
 * @returns The executable, or `null` when the shim names no file that exists.
 */
export function fromShim(shim: string): Executable | null {
  const target = shimTarget(readFileSync(shim, 'utf8'));
  if (!target) return null;
  const file = join(dirname(shim), ...target.split(/[\\/]/));
  if (!existsSync(file)) return null;
  return file.toLowerCase().endsWith('.exe') ? { command: file, prefix: [] } : node(file);
}

function script(path: string): Executable | null {
  if (!isFile(path) || !isRunnable(path)) return null;
  const real = realpathSync(path);
  return /\.(c|m)?js$/.test(real) ? node(real) : { command: path, prefix: [] };
}

function isRunnable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function node(file: string): Executable | null {
  if (!isSea()) return { command: process.execPath, prefix: [file] };
  const found = findExecutable('node');
  return found && { command: found.command, prefix: [...found.prefix, file] };
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
