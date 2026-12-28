import type { CallResult, GraphState, SymbolRef, UnresolvedCall } from '../query/types.js';
import type { ErrorCode } from './errors.js';
import type { Graph, GraphMeta } from './graph.js';

/** A use, in another project, that may be affected by a change. */
export interface CrossLink {
  /** Name of the project in the store. */
  project: string;
  /** Function or type that holds the use, or the name of the file for a use outside them. */
  name: string;
  /** File, relative to the root of that project. */
  file: string;
  /** Line, starting at 1. */
  line: number;
  /** Relation the graph records, such as `inherits`. */
  relation: string;
  /** Name of the function or type that is used. */
  symbol: string;
  /** Steps from the function or type asked about. Only proven links have it. */
  depth?: number;
  /** Whether the use is in a test. */
  test: boolean;
}

/** What was read of one other project of a group. */
export interface GroupProject {
  /** Name of the project in the store. */
  project: string;
  /** Commit of its graph, when one was read. */
  commit?: string;
  /** Why there is no graph, when none was read. */
  problem?: { code: ErrorCode; message: string };
  /**
   * Files that import a package of this project. The graph does not say which
   * names they use.
   */
  imports: string[];
  /** How many more such files there are. */
  importsOmitted: number;
}

/** The part of an `impact` answer about the other projects of a group. */
export interface GroupImpact {
  /** Name of the group. */
  name: string;
  /** Every other project of the group. */
  projects: GroupProject[];
  /** Uses the graphs tie to a symbol of this project by its full name. */
  proven: CrossLink[];
  /** Uses that only share the name. Nothing is followed from them. */
  nameOnly: CrossLink[];
  /** How many links were left out of each list. */
  omitted: { proven: number; nameOnly: number };
  /** Whether the graph of this project names its packages. */
  packagesKnown: boolean;
}

/** Answer of `impact`. */
export interface ImpactAnswer {
  /** Kind of the answer. */
  kind: 'impact';
  /** The query as written, without control characters. */
  query: string;
  /** Folder the answer is limited to, when one was given. */
  within?: string;
  /** The graph behind the answer. */
  graph: GraphState;
  /** Whether a definition matched the query. */
  found: boolean;
  /** The definitions that matched. */
  targets: SymbolRef[];
  /** Levels of callers that were followed at most. */
  depth: number;
  /** Callers outside tests, nearest first. */
  callers: CallResult[];
  /** Callers in tests, nearest first. */
  tests: CallResult[];
  /** Calls that could not be assigned. */
  unresolved: UnresolvedCall[];
  /** How much was left out of the lists. */
  omitted: {
    targets: number;
    callers: number;
    tests: number;
    unresolved: number;
    files: number;
  };
  /** Whether the search stopped at its time or size bound. */
  truncated: boolean;
  /** The other projects, when a group was asked for. */
  group?: GroupImpact;
}

/** The graph of another project of a group. */
export interface GroupGraph {
  /** Name of the project in the store. */
  project: string;
  /** Metadata of the graph. */
  meta: GraphMeta;
  /** The graph. */
  graph: Graph;
}

/** Another project of a group: its graph, or why there is none. */
export type GroupMember = GroupGraph | Pick<Required<GroupProject>, 'project' | 'problem'>;
