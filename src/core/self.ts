import { fileURLToPath } from 'node:url';
import { isSea } from 'node:sea';
import type { Executable } from './executable.js';

/**
 * How to start this installation of Sharedgraph without a shell and without
 * `PATH`: the executable itself, or Node.js with the command of the package.
 *
 * @returns The program and the arguments that go before those of the caller.
 */
export function selfCommand(): Executable {
  if (isSea()) return { command: process.execPath, prefix: [] };
  const script = fileURLToPath(new URL('../../bin/sharedgraph.js', import.meta.url));
  return { command: process.execPath, prefix: [script] };
}
