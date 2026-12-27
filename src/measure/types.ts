/** How the agent is equipped in a run. */
export type MeasureMode = 'none' | 'engine' | 'sharedgraph';

/** A repository at one commit, which anyone can clone. */
export interface PinnedProject {
  /** Git URL. */
  url: string;
  /** Full commit id. */
  commit: string;
}

/** One question of a measurement. */
export interface Question {
  /** Unique name of the question. */
  id: string;
  /** Project as the file writes it: a name under `projects`, or a folder. */
  project: string;
  /** Absolute folder of the project, when it is one of this computer. */
  folder?: string;
  /** Repository to clone, when the project is one of `projects`. */
  pinned?: PinnedProject;
  /** Kind of question. */
  type?: string;
  /** Whether the question is kept back from tuning. */
  heldOut: boolean;
  /** What the agent is asked. */
  prompt: string;
  /** Names or file paths the answer must hold. */
  expected: string[];
}

/** A graph built for a pinned project. */
export interface GraphRecord {
  /** Name of the project. */
  project: string;
  /** Commit it was built from. */
  commit: string;
  /** Time the build took in milliseconds. */
  ms: number;
  /** Size of the compressed graph. */
  bytes: number;
  /** Number of nodes. */
  nodes: number;
  /** Number of edges. */
  edges: number;
}

/** What is about to run, shown before anything is spent. */
export interface MeasurePlan {
  /** Number of runs. */
  runs: number;
  /** Number of questions. */
  questions: number;
  /** Ways of equipping the agent. */
  modes: MeasureMode[];
  /** Repetitions of each question and mode. */
  repeat: number;
  /** Model that answers. */
  model: string;
  /** Spending limit of the whole measurement in dollars. */
  maxUsd: number;
  /** Spending limit given to each run in dollars. */
  maxUsdPerRun: number;
}

/** What one run used and how good its answer was. */
export interface RunRecord {
  /** Question. */
  id: string;
  /** Project as the questions file writes it. */
  project: string;
  /** Kind of question. */
  type?: string;
  /** Whether the question is kept back from tuning. */
  heldOut: boolean;
  /** How the agent was equipped. */
  mode: MeasureMode;
  /** Repetition, starting at 1. */
  repetition: number;
  /** Whether the agent finished. */
  ok: boolean;
  /** Why it did not. */
  error?: string;
  /** Share of the given entries that are expected. */
  precision?: number;
  /** Share of the expected entries that were given. */
  recall?: number;
  /** Harmonic mean of precision and recall. */
  f1?: number;
  /** Entries given. */
  answer?: string[];
  /** Input tokens, cached ones excluded. */
  inputTokens?: number;
  /** Input tokens read from the cache. */
  cacheReadTokens?: number;
  /** Input tokens written to the cache. */
  cacheCreationTokens?: number;
  /** Output tokens. */
  outputTokens?: number;
  /** Turns of the agent. */
  turns?: number;
  /** Tool calls made. */
  toolCalls?: number;
  /** Tool calls by tool name. */
  tools?: Record<string, number>;
  /** Tool calls the agent was not allowed to make. */
  denied?: number;
  /** Cost in dollars, also of failed runs that report one. */
  costUsd?: number;
  /** Wall time in milliseconds. */
  ms: number;
}

/** Median and spread of one quantity. */
export interface Spread {
  /** Middle value. */
  median: number;
  /** Smallest value. */
  min: number;
  /** First quartile. */
  q1: number;
  /** Third quartile. */
  q3: number;
  /** Largest value. */
  max: number;
}

/** The quantities summarized for each mode. */
export type Metric =
  | 'f1'
  | 'precision'
  | 'recall'
  | 'inputTokens'
  | 'cacheReadTokens'
  | 'cacheCreationTokens'
  | 'outputTokens'
  | 'costUsd'
  | 'turns'
  | 'toolCalls'
  | 'ms';

/** The runs of one mode. */
export interface ModeSummary {
  /** Runs that finished. */
  runs: number;
  /** Runs that did not. */
  failed: number;
  /** Median and spread over the runs that finished. */
  metrics: Partial<Record<Metric, Spread>>;
}

/** Results of some runs by mode. */
export type ModeSummaries = Partial<Record<MeasureMode, ModeSummary>>;

/** Outcome of a measurement. */
export interface MeasureSummary {
  /** Whether it was allowed to run. */
  confirmed: boolean;
  /** What was planned. */
  plan: MeasurePlan;
  /** Runs that finished. */
  runs: number;
  /** Runs that did not. */
  failed: number;
  /** Runs left out because the spending limit was reached. */
  skipped: number;
  /** Dollars spent, as reported by the agent. */
  spentUsd: number;
  /** Results by mode, over every run. */
  modes: ModeSummaries;
  /** Results by kind of question. */
  byType: Record<string, ModeSummaries>;
  /** Results by project. */
  byProject: Record<string, ModeSummaries>;
  /** Held-out questions apart from the rest. */
  byHeldOut: { heldOut?: ModeSummaries; other?: ModeSummaries };
  /** Graphs of the pinned projects, with the cost of building them. */
  graphs: GraphRecord[];
  /** Files written, or `null` when nothing ran. */
  files: { runs: string; summary: string } | null;
}
