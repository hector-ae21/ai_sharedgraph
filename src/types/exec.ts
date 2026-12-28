/** Options of a process run. */
export interface RunOptions {
  /** Working directory. */
  cwd?: string;
  /** Text or bytes written to standard input. */
  input?: string | Buffer;
  /** Variables set over the environment of this process. `undefined` removes one. */
  env?: Record<string, string | undefined>;
  /** Time limit in milliseconds. */
  timeoutMs?: number;
  /** Largest accepted size of each output stream in bytes. */
  maxBytes?: number;
  /** Ends the program when it aborts. */
  signal?: AbortSignal;
  /** Set for a Git command that has to reach a remote. */
  remote?: boolean;
}

/** Outcome of a process run. */
export interface RunResult {
  /** Exit code. */
  code: number;
  /** Standard output. */
  stdout: Buffer;
  /** Standard error. */
  stderr: string;
}
