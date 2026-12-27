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
  | 'engine.missing'
  | 'engine.unsupported'
  | 'engine.failed'
  | 'model.denied'
  | 'agent.failed'
  | 'lock.busy'
  | 'git.failed';
