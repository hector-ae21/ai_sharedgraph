import type { SignaturePolicy, SigningConfig } from './security.js';

/**
 * Which model may read the files of a project: none, a model on this computer
 * (`local`, served by Ollama) or one of a provider.
 */
export type ModelPolicy = 'none' | 'local' | 'gemini' | 'claude';

/**
 * The branches of a project whose graphs a store keeps besides the main one:
 * every branch its host protects, or those a name or a pattern with `*` matches.
 */
export type BranchSelection = 'protected' | string[];

/** One project listed in a store. */
export interface ProjectEntry {
  /** Git URL of the project. */
  url: string;
  /** Main branch of the project, whose graph the store always keeps. */
  branch: string;
  /** Other branches with a graph, when they differ from the store. Folder layout only. */
  branches?: BranchSelection;
  /** Most branches with a graph, when it differs from the store. Folder layout only. */
  maxBranches?: number;
  /** Engine id, when it differs from the store default. */
  engine?: string;
  /** Model policy, when it differs from the store default. */
  model?: ModelPolicy;
  /** Exclude patterns added for this project. */
  exclude?: string[];
}

/** The content of `sharedgraph.yml` in a store. */
export interface StoreConfig {
  /** Format version of the file. */
  version: 1;
  /** Values used by projects that do not set their own. */
  defaults: { engine: string; model: ModelPolicy; exclude: string[] };
  /** Projects by their name inside the store. */
  projects: Record<string, ProjectEntry>;
  /** Signature policy the store asks for. It can only raise the one of the user. */
  signatures?: SignaturePolicy;
  /** Fingerprints of secret findings that may be published. */
  allow?: string[];
  /** Named sets of projects, by group name. */
  groups?: Record<string, string[]>;
  /**
   * `folders` keeps every graph in the branch `graphs`, one folder for each project
   * and branch. Without it each project has a branch `graph/<project>`.
   */
  layout?: 'folders';
  /** `host/owner` of the store, which project folders are relative to. Folder layout only. */
  owner?: string;
  /** Branches with a graph besides the main one. Folder layout only. */
  branches?: BranchSelection;
  /** Most branches with a graph for each project, 20 by default. Folder layout only. */
  maxBranches?: number;
}

/** The content of `config.yml` in the Sharedgraph home folder. */
export interface UserConfig {
  /** Format version of the file. */
  version: 1;
  /** Store URL by `host/owner`. */
  stores: Record<string, string>;
  /** Executable by engine id, for engines that are not on `PATH`. */
  engines?: Record<string, string>;
  /** Signing key, trusted signers and signature policies. */
  signing?: SigningConfig;
  /** `false` turns off the local counts that `stats` shows. */
  stats?: boolean;
}
