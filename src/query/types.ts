/** Languages the text reader tells apart. `other` covers the remaining C-like languages. */
export type Language = 'js' | 'php' | 'py' | 'rs' | 'other';

/** A function or class of the project, taken from the graph or from the text. */
export interface Definition {
  /** Node id of the graph, or `file#line` when it was read from the text. */
  key: string;
  /** Bare name. */
  name: string;
  /** Class, trait or struct that holds it, or `null`. */
  owner: string | null;
  /** File, relative to the project root. */
  file: string;
  /** Line of the definition, starting at 1. */
  line: number;
  /** Whether it is a function or a type that can be constructed. */
  kind: 'function' | 'class';
}

/** A definition that matches a query. */
export type SymbolMatch = Definition;

/** A query split into its parts. */
export interface ParsedQuery {
  /** Bare name of the symbol. */
  name: string;
  /** Class or module written before the name. */
  qualifier: string | null;
  /** Part of the file path written after `@`. */
  file: string | null;
  /** Whether the query asks for constructions. */
  construct: boolean;
}

/** One function as answers show it. */
export interface SymbolRef {
  /** Bare name, or `(top level)` for code outside every function. */
  name: string;
  /** Class that holds it, or `null`. */
  owner: string | null;
  /** File, relative to the project root. */
  file: string;
  /** Line of the definition, or of the call for code outside every function. */
  line: number;
}

/** A place in a file. */
export interface Location {
  /** File, relative to the project root. */
  file: string;
  /** Line, starting at 1. */
  line: number;
}

/** A caller or a callee found by a query. */
export interface CallResult extends SymbolRef {
  /** Index in `targets` of the function the query started from. */
  target: number;
  /** Where the call is written. */
  at: Location;
  /** Number of calls from the target, starting at 1. */
  depth: number;
  /** Function in between, when `depth` is above 1. */
  via: string | null;
  /** Whether the graph, the text search or both found the call. */
  source: 'graph' | 'text' | 'both';
}

/** A call that could belong to more than one definition, or to none of the known ones. */
export interface UnresolvedCall extends Location {
  /** Name that is called. */
  callee: string;
  /** Function that holds the call. */
  name: string;
}

/** Which graph an answer comes from. */
export interface GraphState {
  /** Commit the graph was built from. */
  commit: string;
  /** Commits between the graph and `HEAD`, or `null` when the commit is not in the checkout. */
  behind: number | null;
  /** Source files changed since the graph, which were read from the text only. */
  changedFiles: number;
}

/** Answer of `callers` and `calls`. */
export interface CallAnswer {
  /** Which direction was asked. */
  kind: 'callers' | 'calls';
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
  /** Calls assigned to a definition. */
  results: CallResult[];
  /** Calls that could not be assigned. */
  unresolved: UnresolvedCall[];
  /** How much was left out of the lists. */
  omitted: { targets: number; results: number; unresolved: number; files: number };
  /** Whether the search stopped at its time or size bound. */
  truncated: boolean;
  /** Whether tests were left out. */
  testsLeftOut: boolean;
}

/** One function of a call path. */
export interface PathStep extends SymbolRef {
  /** Where the previous step calls this one, or `null` for the first. */
  at: Location | null;
}

/** Answer of `path`. */
export interface PathAnswer {
  /** Kind of the answer. */
  kind: 'path';
  /** Start as written. */
  from: string;
  /** End as written. */
  to: string;
  /** Folder the answer is limited to, when one was given. */
  within?: string;
  /** The graph behind the answer. */
  graph: GraphState;
  /** Whether a path was found. */
  found: boolean;
  /** Ends of the query that match no definition. */
  missing: string[];
  /** The path, from start to end. */
  steps: PathStep[];
  /** Whether the search stopped at its time or size bound. */
  truncated: boolean;
}
