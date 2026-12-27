/** A coding agent that Sharedgraph can be installed into. */
export interface AgentTarget {
  /** Identifier of the agent. */
  id: string;
  /** Whether the agent is installed on this computer. */
  detect(): Promise<boolean>;
  /** Installs the integration and returns one line for each change. */
  install(options: { dryRun: boolean }): Promise<string[]>;
  /** Removes the integration and returns one line for each change. */
  uninstall(options: { dryRun: boolean }): Promise<string[]>;
}
