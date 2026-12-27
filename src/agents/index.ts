import { SharedgraphError } from '../core/errors.js';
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

/**
 * One coding agent.
 *
 * @param id - Its identifier.
 * @returns The target.
 * @throws {@link SharedgraphError} `usage.invalid` when the id is not known.
 */
export function getAgent(id: string): AgentTarget {
  const found = agents().find((agent) => agent.id === id);
  if (found) return found;
  throw new SharedgraphError('usage.invalid', 'This coding agent is not supported.', {
    hint: `Supported: ${agents()
      .map((agent) => agent.id)
      .join(', ')}.`,
  });
}
