/** A coding agent that Sharedgraph can be installed into. */
export interface AgentTarget {
  /** Identifier of the agent. */
  id: string;
  /** Whether the agent is installed on this computer. */
  detect(): Promise<boolean>;
  /** Installs the integration and returns one line for each change. */
  install(options: { dryRun: boolean }): Promise<string[]>;
  /**
   * Removes what {@link AgentTarget.install} installed. Returns one line for each
   * change, and one for each part that was left and how to remove it by hand.
   */
  uninstall(options: { dryRun: boolean }): Promise<{ changes: string[]; left: string[] }>;
}
