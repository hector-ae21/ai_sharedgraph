import { home } from '../../core/paths.js';
import type { Command } from '../../types/index.js';

export const uninstall: Command = {
  name: 'uninstall',
  usage: 'uninstall [--dry-run]',
  summary: 'Remove Sharedgraph from the coding agents of this computer',
  options: {
    'dry-run': { type: 'boolean', help: 'Show what would be removed and change nothing' },
  },
  positionals: [0, 0],
  example: 'sharedgraph uninstall --dry-run',
  async run({ args }) {
    const dryRun = args.flags.has('dry-run');
    const { agents } = await import('../../agents/index.js');
    const results = [];
    const lines = [];
    for (const agent of agents()) {
      const { changes, left } = await agent.uninstall({ dryRun });
      results.push({ id: agent.id, changes, left });
      lines.push(...[...changes, ...left].map((line) => `${agent.id}: ${line}`));
    }
    if (results.every(({ changes }) => changes.length === 0)) lines.push('Nothing to remove.');
    lines.push(`Settings and local copies stay in ${home()}; delete it to remove them.`);
    if (dryRun) lines.push('Dry run: nothing was changed.');
    return { data: { dryRun, agents: results, home: home() }, lines };
  },
};
