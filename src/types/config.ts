import type { SignaturePolicy, SigningConfig } from './security.js';

/**
 * Which model may read the files of a project: none, a model on this computer
 * (`local`, served by Ollama) or one of a provider.
 */
export type ModelPolicy = 'none' | 'local' | 'gemini' | 'claude';

/** One project listed in a store. */
export interface ProjectEntry {
  /** Git URL of the project. */
  url: string;
  /** Branch the graph is built from. */
  branch: string;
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
