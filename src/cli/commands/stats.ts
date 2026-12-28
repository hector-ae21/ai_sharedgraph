import { readUserConfig } from '../../core/config.js';
import { readStats, resetStats, statsFile } from '../../core/stats.js';
import { clean, plural } from '../../core/text.js';
import type { Command } from '../../types/index.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export const stats: Command = {
  name: 'stats',
  usage: 'stats [--reset] [--dry-run]',
  summary: 'Show the questions asked on this computer; the counts never leave it',
  options: {
    reset: { type: 'boolean', help: 'Delete the counts' },
    'dry-run': { type: 'boolean', help: 'With --reset, change nothing' },
  },
  positionals: [0, 0],
  example: 'sharedgraph stats',
  async run({ args }) {
    const file = statsFile();
    if (args.flags.has('reset')) {
      const dryRun = args.flags.has('dry-run');
      if (!dryRun) await resetStats();
      return {
        data: { dryRun, file, reset: !dryRun },
        lines: [`${dryRun ? 'Would delete' : 'Deleted'} the counts in ${file}`],
      };
    }
    const enabled = (await readUserConfig()).stats !== false;
    const held = await readStats();
    const commands: Record<string, number> = {};
    const projects = Object.entries(held?.projects ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, { questions, last, graph }]) => {
        for (const [command, count] of Object.entries(questions)) {
          commands[command] = (commands[command] ?? 0) + count;
        }
        const ageDays = Math.max(
          Math.floor((Date.now() - Date.parse(graph.builtAt)) / DAY_MS) || 0,
          0,
        );
        return { key, questions, last, graph: { ...graph, ageDays } };
      });
    const total = (counts: Record<string, number>): string => {
      const sum = Object.values(counts).reduce((left, right) => left + right, 0);
      const parts = Object.entries(counts).map(([command, count]) => `${command} ${count}`);
      return `${plural(sum, 'question')}${parts.length ? ` (${parts.join(', ')})` : ''}`;
    };
    return {
      data: { enabled, file, since: held?.since ?? null, commands, projects },
      lines: [
        ...(enabled ? [] : ['Counting is off: stats is false in config.yml.']),
        held ? `${total(commands)} since ${clean(held.since)}` : 'Nothing has been counted.',
        ...projects.map(
          ({ key, questions, graph }) =>
            `${clean(key)}: ${total(questions)}; graph ${clean(graph.commit.slice(0, 10))}, ${plural(graph.nodes, 'node')}, ${plural(graph.edges, 'edge')}, ${plural(graph.bytes, 'byte')}, built ${plural(graph.ageDays, 'day')} ago`,
        ),
        `Kept in ${file}`,
      ],
    };
  },
};
