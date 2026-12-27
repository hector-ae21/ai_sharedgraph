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
