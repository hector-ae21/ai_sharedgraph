/** Stable codes of the errors Sharedgraph reports. */
export type ErrorCode =
  | 'usage.invalid'
  | 'config.invalid'
  | 'project.unknown'
  | 'store.missing'
  | 'store.denied'
  | 'store.conflict'
  | 'store.offline'
  | 'graph.missing'
  | 'graph.corrupt'
  | 'graph.version'
  | 'secrets.found'
  | 'signature.missing'
  | 'signature.invalid'
  | 'signature.untrusted'
  | 'signature.replayed'
  | 'signature.unavailable'
  | 'engine.missing'
  | 'engine.unsupported'
  | 'engine.failed'
  | 'model.denied'
  | 'agent.failed'
  | 'lock.busy'
  | 'git.failed';

/** What a command that failed answers with `--json`. */
export interface ErrorAnswer {
  /** The failure. */
  error: {
    /** Stable code, or `unexpected` for a failure Sharedgraph did not foresee. */
    code: ErrorCode | 'unexpected';
    /** What went wrong, without control characters or credentials. */
    message: string;
    /** What to do about it, in one line. */
    hint: string;
  };
}
