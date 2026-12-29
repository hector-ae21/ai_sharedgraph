import type { GraphMeta } from './graph.js';
import type { CopyTrust } from './security.js';
import type { ModelPolicy } from './config.js';

/** What `sync` did with one project of a store. */
export interface SyncOutcome {
  /** Name of the project in the store. */
  project: string;
  /** Branch of the graph, in a store with folders. */
  branch?: string;
  /**
   * What happened. `current` had nothing to build, `available` is what a dry run
   * would publish, `newer` was left because the store moved meanwhile, `removed`
   * is the graph of a branch that is gone, not selected any more or `empty`, and
   * `removable` one a dry run would remove. `empty` is a branch, other than the
   * listed one, with nothing to analyze.
   */
  state:
    'published' | 'current' | 'available' | 'newer' | 'empty' | 'failed' | 'removed' | 'removable';
  /** Commit of the branch, when it could be read. */
  commit?: string;
  /** Commit of the graph the store had before. */
  previous?: string;
  /** What else the user should know. */
  warnings?: string[];
  /** Why it failed, as `code: message`. */
  error?: string;
  /** What a model outside this computer receives, or would. */
  sends?: ModelInput;
}

/** The files a model outside this computer may receive. */
export interface ModelInput {
  /** The model policy. */
  model: ModelPolicy;
  /** Committed files, before exclude patterns. */
  files: string[];
  /** Their size. */
  bytes: number;
}

/** How `sync` runs. */
export interface SyncOptions {
  /** Names of the projects to look at; all of them when empty. */
  only: string[];
  /** Build and publish also the projects whose branch did not move. */
  full: boolean;
  /** Only say what would be published. */
  dryRun: boolean;
  /** Largest number of projects handled at once. */
  parallel: number;
  /** Whether files may be sent to the model a project names. */
  allowModel: boolean;
  /** Leave the graphs of branches that are gone or not selected. */
  keepRemoved?: boolean;
}

/** A CI system `init` can write a scheduled job for. */
export type CiPlatform = 'github' | 'gitlab' | 'gitea';

/** A file of a store that holds a scheduled job. */
export interface CiJob {
  /** Path in the store repository. */
  path: string;
  /** Content of the file. */
  content: string;
}

/** The branches of a project `sync` keeps graphs of. */
export interface BranchPlan {
  /** Branches that exist and are selected, the main one first. */
  branches: string[];
  /** Whether the branches were read in full, so that graphs may be removed. */
  complete: boolean;
  /** What the user should know. */
  warnings: string[];
}

/** Where the copy of one graph is and how it got here. */
export interface LocalPointer extends CopyTrust {
  /** Name of the folder of the copy. */
  revision: string;
  /** When it was installed or checked, in ISO 8601. */
  fetchedAt: string;
  /** Working tree of a graph built on this computer. */
  builtIn?: string;
  /** Whether the store has a graph of this branch. */
  published?: boolean;
  /** Commit of the graph. */
  commit?: string;
}

/** The copies of a project of a store with folders, one for each branch. */
export interface LocalBranches {
  /** Main branch of the project. */
  main: string;
  /** Copy by branch name. */
  branches: Record<string, LocalPointer>;
}

/** What a pull brought. */
export interface PulledGraph {
  /** Metadata of the copy. */
  meta: GraphMeta;
  /** Its folder. */
  dir: string;
  /** Whether a copy changed. */
  updated: boolean;
  /** Set when a graph built here was kept instead of the published one. */
  keptBuild?: true;
  /** What else the user should know. */
  warning?: string;
  /** What became of each branch, in a store with folders. */
  branches?: { branch: string; commit: string; updated: boolean }[];
}
