import type { Graph, GraphMeta } from './graph.js';
import type { ProjectContext } from './project.js';

/** What a query reads. */
export interface QueryContext {
  /** The loaded graph. */
  graph: Graph;
  /** Metadata of the graph. */
  meta: GraphMeta;
  /** The project the graph is read against. */
  project: ProjectContext;
}

/** Options of `callers` and `calls`. */
export interface CallOptions {
  /** Follow calls beyond the direct ones. */
  deep: boolean;
  /** Include tests. */
  tests: boolean;
  /** Largest number of results. */
  limit: number;
  /** Levels of calls to follow. It replaces the number `deep` follows. */
  depth?: number;
  /** Folder of the project, relative to its root, the other ends of the calls have to be in. */
  within?: string;
}
