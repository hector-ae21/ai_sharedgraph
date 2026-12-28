import type { ModelPolicy } from './config.js';

/** What an engine needs to build a graph. */
export interface BuildRequest {
  /** Folder with the sources. */
  source: string;
  /** Folder the engine writes to. */
  output: string;
  /** Model policy of the build. */
  model: ModelPolicy;
  /** Exclude patterns. */
  exclude: string[];
}

/** The files an engine produced. */
export interface BuildResult {
  /** Path of the graph file. */
  graphFile: string;
  /** Path of the report, when the engine writes one. */
  reportFile?: string;
  /** Size of the graph. */
  counts: { nodes: number; edges: number };
}

/** A program that turns sources into a graph. */
export interface Engine {
  /** Identifier used in configuration. */
  id: string;
  /** The installed command and its version, or `null` when it is not installed. */
  detect(): Promise<{ command: string; version: string } | null>;
  /** Whether a version is in the supported range. */
  supported(version: string): boolean;
  /** Builds a graph. */
  build(request: BuildRequest): Promise<BuildResult>;
}

/** How a scheduled job installs an engine on a Linux runner and puts it on `PATH`. */
export interface EngineJob {
  /** Python version a workflow sets up first, when the engine needs Python. */
  python?: string;
  /** Lines of a GitHub or Gitea step. `PATH` reaches later steps through `GITHUB_PATH`. */
  workflow: string[];
  /** Lines of a GitLab script, run as root in the Node.js image. */
  pipeline: string[];
}
