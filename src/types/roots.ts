import type { ProjectId } from './project.js';

/** A project checked out on this computer, as noted for later. */
export interface KnownRoot {
  /** Identity of the project. */
  id: ProjectId;
  /** Absolute path of the working tree root. */
  root: string;
}

/** What `pull --under` did with one project. */
export interface PullOutcome {
  /** Key of the project. */
  project: string;
  /** Folders where it is checked out. */
  roots: string[];
  /** What happened. `available` is a graph that a dry run would fetch. */
  state: 'updated' | 'current' | 'available' | 'no-graph' | 'failed';
  /** Commit of the graph, when there is one. */
  commit?: string;
  /** The branches fetched, in a store with folders. */
  branches?: string[];
  /** Set when a graph built here was kept instead of the published one. */
  builtHere?: true;
  /** What the signature policy `warn` found. */
  warning?: string;
  /** Set when its owner has no store. */
  noStore?: true;
  /** Why it failed, as `code: message`. */
  error?: string;
}
