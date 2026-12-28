import type { StoreConfig } from './config.js';
import type { ErrorCode } from './errors.js';
import type { GraphBundle, GraphMeta } from './graph.js';

/** A graph held by a store. */
export interface StoredGraph {
  /** Name of the project inside the store. */
  project: string;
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
  /** The graph of a project, or `null` when none is published. */
  find(project: string): Promise<StoredGraph | null>;
  /**
   * Downloads and verifies the graph of a project into `destination`.
   * `authenticate` sees the metadata before the graph is expanded and `accept`
   * the verified files before they are put there; when either throws, nothing is.
   */
  fetch(
    project: string,
    destination: string,
    accept?: (dir: string, meta: GraphMeta) => Promise<void>,
    authenticate?: (dir: string, meta: GraphMeta) => Promise<void>,
  ): Promise<GraphBundle>;
  /**
   * Publishes a graph, with the signature of its `meta.json` when there is one,
   * when the current revision is `expected`, and returns the new one.
   */
  publish(
    project: string,
    bundle: GraphBundle,
    expected: string | null,
    signature?: Buffer,
  ): Promise<string>;
  /** Deletes the graph of a project when its current revision is `expected`. */
  remove(project: string, expected: string): Promise<void>;
}
