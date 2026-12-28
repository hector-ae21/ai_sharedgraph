/** Name of a coding agent, as `setup --agent` takes it. */
export type AgentName = 'claude' | 'codex' | 'cursor' | 'gemini' | 'copilot';

/** A coding agent that Sharedgraph can be installed into. */
export interface AgentTarget {
  /** Identifier of the agent in answers. */
  id: string;
  /** Name that selects it. */
  name: AgentName;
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

/** Where an agent keeps the MCP servers of its user, and how they are written there. */
export interface McpAgent {
  /** Name of the agent. */
  name: AgentName;
  /** Program that shows the agent is installed. */
  program: string;
  /** Folder of its user configuration. */
  folder(): string;
  /** File in that folder. */
  file: string;
  /** Format of the file. `json` may hold comments and trailing commas. */
  format: 'json' | 'toml';
  /** The server entry for a command and its arguments. */
  entry(command: string, args: string[]): Record<string, unknown>;
}

/** What setup added to one file, as noted for `uninstall`. */
export interface McpRecord {
  /** Agent the file belongs to. */
  agent: AgentName;
  /** The file, with links resolved. */
  file: string;
  /** The text that was inserted. */
  added: string;
  /** The server entry that was written. */
  entry: Record<string, unknown>;
  /** Set when setup made the file. */
  createdFile: boolean;
  /** Set when setup made the folder. */
  createdFolder: boolean;
  /** Set when setup made the object that holds the servers. */
  createdContainer: boolean;
  /** Content of a file that was empty or only white space. */
  blank?: string;
}

/** A value of a JSON document and where it is written. */
export interface JsonNode {
  /** Position of its first character. */
  start: number;
  /** Position after its last character. */
  end: number;
  /** The value. */
  value: unknown;
  /** Members of an object, in order. */
  members: { key: string; start: number; node: JsonNode }[];
}
