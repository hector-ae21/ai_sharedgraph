import type { Readable, Writable } from 'node:stream';

/** One argument of an MCP tool, as its input schema describes it. */
export interface ToolProperty {
  /** JSON type of the value. */
  type: 'string' | 'boolean' | 'integer';
  /** What the argument does. */
  description: string;
  /** Smallest accepted integer. */
  minimum?: number;
  /** Largest accepted integer. */
  maximum?: number;
}

/** A tool of the MCP server, which runs the command of the same name. */
export interface ToolDefinition {
  /** Name of the tool. */
  name: string;
  /** Name for people. */
  title: string;
  /** What the tool answers. */
  description: string;
  /** Accepted arguments by name. */
  properties: Record<string, ToolProperty>;
  /** Arguments that have to be given, which become the positionals of the command in order. */
  required: string[];
}

/** What a tool call answers. */
export interface ToolOutcome {
  /** The answer as text. */
  text: string;
  /** Whether the call failed. */
  isError: boolean;
}

/** Where the MCP server reads and writes, and where it starts. */
export interface ServerOptions {
  /** Messages of the client, one per line. Standard input by default. */
  input?: Readable;
  /** Messages of the server, one per line, with nothing else. Standard output by default. */
  output?: Writable;
  /** Folder used when a call names none and the client has no roots. */
  cwd: string;
}
