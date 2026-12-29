import type { ModelPolicy } from './config.js';

/** Whether the page holds the graph of a project, and why not. */
export type SiteState = 'published' | 'none' | 'unreadable';

/** One project as the index of a site lists it. */
export interface SiteProject {
  /** Branches with a published graph, in a store with folders. The page shows the first. */
  branches?: string[];
  /** Name inside the store. */
  project: string;
  /** Branch of the graph, or the one the store lists when there is none. */
  branch: string;
  /** Whether the page holds its graph. */
  state: SiteState;
  /** Web address of the repository, always `http` or `https`. */
  url?: string;
  /** Code of the error that kept the graph out of the page. */
  problem?: string;
  /** Number of the data file that holds the graph. */
  data?: number;
  /** Commit the graph was built from. */
  commit?: string;
  /** Commit date in ISO 8601. */
  committedAt?: string;
  /** Build time in ISO 8601. */
  builtAt?: string;
  /** Engine that produced the graph. */
  engine?: { id: string; version: string };
  /** Model policy of the build. */
  model?: ModelPolicy;
  /** Nodes of the published graph. */
  nodes?: number;
  /** Edges of the published graph. */
  edges?: number;
  /** Size of `graph.json.gz` in bytes. */
  bytes?: number;
}

/** A group of projects of the store. */
export interface SiteGroup {
  /** Name of the group. */
  name: string;
  /** Its projects that are in the page. */
  projects: string[];
}

/** What the first data file of a site holds. */
export interface SiteIndex {
  /** Name of the store, without credentials or local folders. */
  store: string;
  /** When the page was generated, in ISO 8601. */
  generatedAt: string;
  /** The projects, ordered by name. */
  projects: SiteProject[];
  /** The groups that hold one of them. */
  groups: SiteGroup[];
}

/** The graph of one project as its data file holds it. */
export interface SiteGraph {
  /** Names of symbols, each one once. */
  strings: string[];
  /** Paths of files, each one once. */
  files: string[];
  /** Kinds of symbols. */
  kinds: string[];
  /** Kinds of relations. */
  relations: string[];
  /** Four numbers for each node: name, file or `-1`, line or `0`, and kind or `-1`. */
  nodes: number[];
  /** Three numbers for each edge: source node, target node and relation. */
  edges: number[];
}

/** A graph in the browser, with the edges of each node in both directions. */
export interface SiteModel {
  /** The data it was built from. */
  graph: SiteGraph;
  /** Number of nodes. */
  count: number;
  /** Where the outgoing edges of each node start in {@link SiteModel.out}. */
  outStart: Int32Array;
  /** Edge numbers ordered by source node. */
  out: Int32Array;
  /** Where the incoming edges of each node start in {@link SiteModel.into}. */
  intoStart: Int32Array;
  /** Edge numbers ordered by target node. */
  into: Int32Array;
}

/** The names of a model folded for searching. */
export interface SiteSearchIndex {
  /** Folded name of each node. */
  names: string[];
  /** Folded path of each file. */
  files: string[];
}

/** The neighbors of a node that one kind of relation joins to it. */
export interface SiteNeighbors {
  /** Number of the relation. */
  relation: number;
  /** Node numbers, each one once, ordered by name. */
  nodes: number[];
}

/** Everything next to a node. */
export interface SiteNeighborhood {
  /** Nodes with an edge to it. */
  incoming: SiteNeighbors[];
  /** Nodes it has an edge to. */
  outgoing: SiteNeighbors[];
}

/** What a page is asked to hold and where. */
export interface SiteRequest {
  /** Folder to write. */
  out: string;
  /** Projects to include; every one of the store when empty. */
  only: string[];
  /** Read the store and write nothing. */
  dryRun: boolean;
}

/** What was, or would be, written. */
export interface SiteResult {
  /** The index of the page. */
  index: SiteIndex;
  /** Signature warnings under the policy `warn`. */
  warnings: { project: string; warning: string }[];
  /** The files of the page, relative to its folder. */
  files: string[];
}
