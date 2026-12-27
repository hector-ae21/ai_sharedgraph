import { home } from '../../core/paths.js';
import type { Command } from '../../types/index.js';

export const uninstall: Command = {
  name: 'uninstall',
  usage: 'uninstall [--dry-run]',
  summary: 'Remove Sharedgraph from the coding agents of this computer',
  options: { 'dry-run': { type: 'boolean' } },
  positionals: [0, 0],
  async run({ args }) {
    const dryRun = args.flags.has('dry-run');
    const { agents } = await import('../../agents/index.js');
    const results = [];
    const lines = [];
    for (const agent of agents()) {
      const changes = await agent.uninstall({ dryRun });
      results.push({ id: agent.id, changes });
      lines.push(...changes.map((change) => `${agent.id}: ${change}`));
    }
    if (lines.length === 0) lines.push('Nothing to remove.');
    lines.push(`Settings and local copies stay in ${home()}; delete it to remove them.`);
    if (dryRun) lines.push('Dry run: nothing was changed.');
    return { data: { dryRun, agents: results, home: home() }, lines };
  },
};
