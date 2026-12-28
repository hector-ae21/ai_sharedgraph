import type { AgentTarget } from '../types/index.js';
import { claudeCode } from './claude.js';

/**
 * Every coding agent Sharedgraph can be installed into.
 *
 * @returns The targets.
 */
export function agents(): AgentTarget[] {
  return [claudeCode()];
}
