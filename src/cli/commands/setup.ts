import type { Command } from '../../types/index.js';

export const setup: Command = {
  name: 'setup',
  usage: 'setup [--dry-run]',
  summary: 'Install Sharedgraph into the coding agents of this computer',
  options: {
    'dry-run': { type: 'boolean', help: 'Show what would be installed and change nothing' },
  },
  positionals: [0, 0],
  example: 'sharedgraph setup --dry-run',
  async run({ args }) {
    const dryRun = args.flags.has('dry-run');
    const { agents } = await import('../../agents/index.js');
    const results = [];
    const lines = [];
    for (const agent of agents()) {
      const detected = await agent.detect();
      const changes = detected ? await agent.install({ dryRun }) : [];
      results.push({ id: agent.id, detected, changes });
      lines.push(
        `${agent.id}: ${detected ? (changes.length ? '' : 'nothing to change') : 'not found'}`,
      );
      lines.push(...changes.map((change) => `  ${change}`));
    }
    if (dryRun) lines.push('Dry run: nothing was changed.');
    return { data: { dryRun, agents: results }, lines: lines.map((line) => line.trimEnd()) };
  },
};
