import type { ModelPolicy } from './config.js';
import type { ProjectId } from './project.js';

/** A published file of a graph, with its size and checksum. */
export interface GraphFile {
  /** File name. Only these names are accepted from a store. */
  path: 'graph.json.gz' | 'report.md';
  /** Size in bytes. */
  bytes: number;
  /** SHA-256 of the content, in lower case hexadecimal. */
  sha256: string;
}

/** The content of `meta.json`. */
export interface GraphMeta {
  /** Format version of the bundle. */
  formatVersion: 1;
  /** Project the graph describes. */
  project: ProjectId;
  /** Branch the graph was built from. */
  branch: string;
  /** Commit the graph was built from. */
  commit: string;
  /** Commit date of the source commit in ISO 8601. */
  committedAt: string;
  /** Build time in ISO 8601. */
  builtAt: string;
  /** Engine that produced the graph. */
  engine: { id: string; version: string };
  /** Model policy used for the build. */
  model: ModelPolicy;
  /** The files of the bundle, `meta.json` excluded. */
  files: GraphFile[];
  /** Size of the graph. */
  counts: { nodes: number; edges: number };
  /**
   * Package names the manifests of the project declare. A PSR-4 namespace prefix
   * ends in a backslash. Graphs built before 0.5.0 have none.
   */
  packages?: string[];
}

/** A graph on disk. `dir` holds the files listed in `meta` plus `meta.json`. */
export interface GraphBundle {
  /** Metadata of the graph. */
  meta: GraphMeta;
  /** Folder with the files. */
  dir: string;
}

/** A node of a graph. Engines may add their own properties. */
export interface GraphNode {
  /** Unique identifier. */
  id: string;
  /** Name shown to people. */
  label: string;
  /** Path of the source file, relative to the project root. */
  source_file?: string;
  /** Position inside the source file, as written by the engine. */
  source_location?: string;
  /** Engine-specific properties. */
  [key: string]: unknown;
}

/** An edge of a graph. Engines may add their own properties. */
export interface GraphEdge {
  /** Id of the node the edge starts at. */
  source: string;
  /** Id of the node the edge ends at. */
  target: string;
  /** Kind of relation, such as `calls`. */
  relation: string;
  /** Path of the file that holds the relation. */
  source_file?: string;
  /** Position of the relation inside the file. */
  source_location?: string;
  /** Engine-specific properties. */
  [key: string]: unknown;
}

/** A normalized graph. Loaders accept the engine name `links` for `edges`. */
export interface Graph {
  /** The nodes. */
  nodes: GraphNode[];
  /** The edges. */
  edges: GraphEdge[];
}
