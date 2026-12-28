import type { AgentTarget, Command } from '../../types/index.js';
import { usage } from '../args.js';
import { errorLines } from '../report.js';

export const setup: Command = {
  name: 'setup',
  usage: 'setup [--agent <name>]... [--dry-run]',
  summary: 'Install Sharedgraph into the coding agents of this computer',
  options: {
    agent: {
      type: 'string',
      multiple: true,
      value: '<name>',
      help: 'claude, codex, cursor, gemini or copilot (default: those found)',
    },
    'dry-run': { type: 'boolean', help: 'Show what would be installed and change nothing' },
  },
  positionals: [0, 0],
  example: 'sharedgraph setup --agent codex --dry-run',
  async run({ args }) {
    const dryRun = args.flags.has('dry-run');
    const { agents } = await import('../../agents/index.js');
    const all = agents();
    const asked = args.values.get('agent') ?? [];
    const unknown = asked.find((name) => !all.some((agent) => agent.name === name));
    if (unknown !== undefined) {
      const names = all.map(({ name }) => name).join(', ');
      throw usage(`--agent must be one of ${names}.`);
    }
    const selected: AgentTarget[] = asked.length
      ? all.filter(({ name }) => asked.includes(name))
      : all;
    const results = [];
    const lines = [];
    let failed = false;
    for (const agent of selected) {
      const detected = await agent.detect();
      try {
        const changes = detected || asked.length ? await agent.install({ dryRun }) : [];
        results.push({ id: agent.id, detected, changes });
        const state = changes.length ? '' : detected ? 'nothing to change' : 'not found';
        lines.push(`${agent.id}: ${state}`, ...changes.map((change) => `  ${change}`));
      } catch (error) {
        failed = true;
        const [message = '', hint = ''] = errorLines(error);
        results.push({ id: agent.id, detected, changes: [], error: message });
        lines.push(`${agent.id}: ${message}`, `  ${hint}`);
      }
    }
    if (dryRun) lines.push('Dry run: nothing was changed.');
    return {
      data: { dryRun, agents: results },
      lines: lines.map((line) => line.trimEnd()),
      ...(failed ? { exitCode: 1 as const } : {}),
    };
  },
};
