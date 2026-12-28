import { resolve } from 'node:path';
import type { Command } from '../../types/index.js';
import { usage } from '../args.js';

/** The values `--mode` takes. */
export const MODES = ['none', 'engine', 'sharedgraph'] as const;
/** The values `--held-out` takes. */
export const HELD_OUT = ['only', 'exclude'] as const;

export const measure: Command = {
  name: 'measure',
  usage:
    'measure <questions.yml> --out <folder> --model <model> --max-usd <amount> ' +
    '[--repeat <n>] [--mode <mode>]... [--held-out only|exclude] [--yes] [--dry-run]',
  summary: 'Answer the same questions with and without the graph and compare',
  options: {
    out: { type: 'string', value: '<folder>', help: 'Where the results are written' },
    model: { type: 'string', value: '<model>', help: 'Claude model that answers the questions' },
    'max-usd': { type: 'string', value: '<amount>', help: 'Stop before spending more than this' },
    repeat: { type: 'string', value: '<n>', help: 'Times each question is asked (default: 1)' },
    mode: {
      type: 'string',
      multiple: true,
      value: '<mode>',
      help: 'none, engine or sharedgraph; may be repeated (default: all)',
    },
    'held-out': {
      type: 'string',
      value: 'only|exclude',
      help: 'Run only the held out questions, or leave them out',
    },
    yes: { type: 'boolean', help: 'Run without asking for confirmation' },
    'dry-run': { type: 'boolean', help: 'Show the plan and run nothing' },
  },
  positionals: [1, 1],
  example: 'sharedgraph measure questions.yml --out results --model haiku --max-usd 2',
  async run({ args, cwd, terminal }) {
    const value = (name: string): string | undefined => args.values.get(name)?.[0];
    const required = (name: string): string => {
      const found = value(name);
      if (found === undefined) throw usage(`--${name} is required.`);
      return found;
    };
    const out = resolve(cwd, required('out'));
    const model = required('model');
    const maxUsd = Number(required('max-usd'));
    if (!Number.isFinite(maxUsd) || maxUsd <= 0) throw usage('--max-usd must be above zero.');
    const repeat = Number(value('repeat') ?? 1);
    if (!Number.isSafeInteger(repeat) || repeat < 1) {
      throw usage('--repeat must be a whole number above zero.');
    }
    const modes = (args.values.get('mode') ?? [...MODES]).map((mode) => {
      const known = MODES.find((candidate) => candidate === mode);
      if (!known) throw usage(`--mode must be one of ${MODES.join(', ')}.`);
      return known;
    });
    const chosen = value('held-out');
    const heldOut = HELD_OUT.find((candidate) => candidate === chosen);
    if (chosen !== undefined && !heldOut) {
      throw usage(`--held-out must be one of ${HELD_OUT.join(', ')}.`);
    }
    const dryRun = args.flags.has('dry-run');
    const { runMeasure } = await import('../../measure/index.js');
    const summary = await runMeasure({
      questions: resolve(cwd, args.positionals[0] as string),
      out,
      model,
      repeat,
      maxUsd,
      modes,
      ...(heldOut ? { heldOut } : {}),
      async confirm(plan) {
        terminal.err(JSON.stringify(plan, null, 2));
        if (dryRun) return false;
        if (args.flags.has('yes')) return true;
        return terminal.interactive && (await terminal.confirm('Run it?'));
      },
    });
    if (!summary.confirmed && !dryRun) {
      throw usage('Nothing was run.', 'Run it again with --yes to agree without being asked.');
    }
    const lines = dryRun
      ? ['Dry run: nothing was run.']
      : JSON.stringify(summary, null, 2).split('\n');
    return { data: summary, lines };
  },
};
