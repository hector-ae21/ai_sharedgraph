import type { ModelPolicy } from './config.js';

/** What `sync` did with one project of a store. */
export interface SyncOutcome {
  /** Name of the project in the store. */
  project: string;
  /**
   * What happened. `current` had nothing to build, `available` is what a dry run
   * would publish and `newer` was left because the store moved meanwhile.
   */
  state: 'published' | 'current' | 'available' | 'newer' | 'failed';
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
