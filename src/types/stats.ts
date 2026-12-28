/** The graph of a project as it was when a question was last asked of it. */
export interface GraphUse {
  /** Commit the graph was built from. */
  commit: string;
  /** Build time in ISO 8601. */
  builtAt: string;
  /** Nodes of the graph. */
  nodes: number;
  /** Edges of the graph. */
  edges: number;
  /** Size of its files. */
  bytes: number;
}

/** What is counted for one project. */
export interface ProjectStats {
  /** Questions by command. Empty for a graph only read for another project. */
  questions: Record<string, number>;
  /** When its graph was last used, in ISO 8601. */
  last: string;
  /** The graph used last. */
  graph: GraphUse;
}

/** The content of `stats.json` in the Sharedgraph home folder. */
export interface Stats {
  /** Format version of the file. */
  version: 1;
  /** When counting started, in ISO 8601. */
  since: string;
  /** Counts by project key, a bounded number of them. */
  projects: Record<string, ProjectStats>;
}
