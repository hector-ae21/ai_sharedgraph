import { isAbsolute, relative, resolve, sep } from 'node:path';
import { longPathHint, SharedgraphError } from '../core/errors.js';
import { clean, redact } from '../core/text.js';
import type { BuildRequest, Engine } from '../types/index.js';

/**
 * What every engine checks before it builds: the output is not inside the
 * sources, and the installed version is one it supports.
 *
 * @param engine - The engine, by its id, `detect` and `supported`.
 * @param request - The build.
 * @param hint - How to install the engine.
 * @returns The sources and the output folder as absolute paths, and what is installed.
 * @throws {@link SharedgraphError} `engine.failed`, `engine.missing` or `engine.unsupported`.
 */
export async function prepareBuild(
  engine: Pick<Engine, 'id' | 'detect' | 'supported'>,
  request: BuildRequest,
  hint: string,
): Promise<{ source: string; output: string; command: string; version: string }> {
  const source = resolve(request.source);
  const output = resolve(request.output);
  const inside = relative(source, output);
  if (inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside)) {
    throw new SharedgraphError('engine.failed', 'The output folder is inside the sources.');
  }
  const found = await engine.detect();
  if (!found) {
    throw new SharedgraphError('engine.missing', `${engine.id} was not found.`, { hint });
  }
  if (!engine.supported(found.version)) {
    throw new SharedgraphError(
      'engine.unsupported',
      `${engine.id} ${found.version} is not supported.`,
      { hint },
    );
  }
  return { source, output, ...found };
}

/**
 * The failure of an engine that found nothing to analyze in the sources: no file
 * it reads, or none that gives a node. Its code is `engine.failed`.
 */
export class NothingToAnalyze extends SharedgraphError {
  /**
   * @param id - Engine id.
   * @param detail - Output or message of the engine.
   */
  constructor(id: string, detail: string) {
    super('engine.failed', engineFailed(id, detail).message);
  }
}

/**
 * The error of an engine that could not build, with what it said.
 *
 * @param id - Engine id.
 * @param detail - Output or message of the engine.
 * @param hint - What to do, when the path was not too long.
 * @returns An `engine.failed` error without control characters or credentials.
 */
export function engineFailed(id: string, detail: string, hint?: string): SharedgraphError {
  return new SharedgraphError(
    'engine.failed',
    `${id} failed: ${redact(clean(detail.trim())).slice(-1500)}`,
    longPathHint(detail) ?? (hint === undefined ? {} : { hint }),
  );
}
