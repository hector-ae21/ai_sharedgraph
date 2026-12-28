import type { AgentTarget } from '../types/index.js';
import { claudeCode } from './claude.js';
import { MCP_AGENTS, mcpTarget } from './mcp-config.js';

/**
 * Every coding agent Sharedgraph can be installed into.
 *
 * @returns The targets.
 */
export function agents(): AgentTarget[] {
  return [claudeCode(), ...MCP_AGENTS.map(mcpTarget)];
}
