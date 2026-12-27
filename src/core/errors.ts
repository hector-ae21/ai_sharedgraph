import type { ErrorCode } from '../types/index.js';

/** A failure with a stable code that commands report to the user. */
export class SharedgraphError extends Error {
  /** Stable code of the failure. */
  readonly code: ErrorCode;
  /** What the user can do about it, in one line. */
  readonly hint?: string;

  /**
   * @param code - Stable code of the failure.
   * @param message - What went wrong, without credentials.
   * @param options - A hint for the user and the underlying cause.
   */
  constructor(code: ErrorCode, message: string, options: { hint?: string; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'SharedgraphError';
    this.code = code;
    if (options.hint !== undefined) this.hint = options.hint;
  }
}

const PATH_TOO_LONG = /WinError 206|ENAMETOOLONG|File ?name too long/i;

/**
 * What to do when a program failed because a path was too long for it.
 *
 * @param detail - What the program said.
 * @returns The options of the error with the hint, or `undefined` for another failure.
 */
export function longPathHint(detail: string): { hint: string } | undefined {
  return PATH_TOO_LONG.test(detail)
    ? { hint: 'A path is too long. Set SHAREDGRAPH_HOME to a shorter folder.' }
    : undefined;
}

/**
 * The exit code of a command that failed with `error`.
 *
 * @param error - The failure.
 * @returns `2` for wrong usage, `3` for a missing graph and `1` otherwise.
 */
export function exitCodeFor(error: unknown): 1 | 2 | 3 {
  if (!(error instanceof SharedgraphError)) return 1;
  if (error.code === 'usage.invalid') return 2;
  return error.code === 'graph.missing' ? 3 : 1;
}
