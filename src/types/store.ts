import type { StoreConfig } from './config.js';
import type { ErrorCode } from './errors.js';
import type { GraphBundle, GraphMeta } from './graph.js';

/** A graph held by a store. */
export interface StoredGraph {
  /** Name of the project inside the store. */
  project: string;
  /** Branch of the graph, when it can be told. */
  branch?: string;
  /** Revision of the published graph. */
  revision: string;
  /** Metadata of the graph, or `null` when it cannot be read. */
  meta: GraphMeta | null;
  /** Why the metadata cannot be read. */
  problem?: ErrorCode;
  /** Whether it has a signature, which may not be a trusted one. */
  signed?: boolean;
}

/** A repository that holds graphs and the list of their projects. */
export interface Store {
  /** URL of the store, without credentials. */
  url: string;
  /** Reads `sharedgraph.yml`. */
  readConfig(): Promise<StoreConfig>;
  /** Replaces `sharedgraph.yml`. */
  writeConfig(next: StoreConfig, message: string): Promise<void>;
  /** Every published graph, those that cannot be read included. */
  list(): Promise<StoredGraph[]>;
  /**
   * The graph of a project, or `null` when none is published. `branch` chooses
   * one in the folder layout, the main branch of the project when omitted; a
   * store with a branch for each project has one graph and ignores it.
   */
  find(project: string, branch?: string): Promise<StoredGraph | null>;
  /** Every published graph of one project, that of its main branch first. */
  graphs(project: string): Promise<StoredGraph[]>;
  /**
   * Downloads and verifies the graph of a project into `destination`.
   * `authenticate` sees the metadata before the graph is expanded and `accept`
   * the verified files before they are put there; when either throws, nothing is.
   * `branch` is as for {@link Store.find}.
   */
  fetch(
    project: string,
    destination: string,
    accept?: (dir: string, meta: GraphMeta) => Promise<void>,
    authenticate?: (dir: string, meta: GraphMeta) => Promise<void>,
    branch?: string,
  ): Promise<GraphBundle>;
  /**
   * Publishes a graph, with the signature of its `meta.json` when there is one,
   * when the current revision is `expected`, and returns the new one. In the folder
   * layout it goes to `branch`, the branch of the graph when omitted.
   */
  publish(
    project: string,
    bundle: GraphBundle,
    expected: string | null,
    signature?: Buffer,
    branch?: string,
  ): Promise<string>;
  /** Deletes the graph of a project when its current revision is `expected`. */
  remove(project: string, expected: string, branch?: string): Promise<void>;
}

/** A graph found in the branch `graphs` of a store with folders. */
export interface FolderGraph {
  /** Folder of the project, from the root of the tree. */
  folder: string;
  /** Branch the folder stands for. */
  branch: string;
  /** Id of the tree of the branch folder, which is the revision of the graph. */
  tree: string;
  /** The entries of the branch folder. */
  files: TreeEntry[];
}

/** One entry of a Git tree. */
export interface TreeEntry {
  /** File mode. */
  mode: string;
  /** Object type. */
  type: string;
  /** Object id. */
  sha: string;
  /** Name, or path when the tree was listed with what it holds. */
  name: string;
}

/** What `migrate` did, or would do. */
export interface MigrationResult {
  /** The graphs copied to `graphs`. */
  copied: { project: string; branch: string; folder: string }[];
  /** The graph branches deleted. */
  deleted: string[];
  /** Graph branches left alone, with why. */
  kept: { name: string; reason: string }[];
  /** Whether `sharedgraph.yml` was changed. */
  configured: boolean;
}

/** A change to the tree of `graphs`. */
export interface GraphsEdit {
  /** Segments of the path. */
  path: string[];
  /** The tree the path holds, or `null` to remove it. */
  tree: string | null;
}
