import { urlProblem } from '../../core/config.js';
import { clean, plural } from '../../core/text.js';
import type { Command, CommandContext, Store, SyncOutcome } from '../../types/index.js';
import { usage } from '../args.js';
import { listed, requireProject, requireStore, shortCommit } from '../shared.js';

const PARALLEL = 2;

const WORDS = {
  published: 'published',
  current: 'current',
  available: 'would publish',
  newer: 'left newer',
  failed: 'failed',
} as const;

/** The store named by its URL, or the one of the project of the current folder. */
async function storeOf(context: CommandContext): Promise<Store> {
  const url = context.args.positionals[0];
  if (url === undefined) return requireStore(await requireProject(context));
  const problem = urlProblem(url);
  if (problem) throw usage(`The store URL ${problem}.`);
  const { openGitStore } = await import('../../storage/git-store.js');
  return openGitStore(url);
}

export const sync: Command = {
  name: 'sync',
  usage: 'sync [store-url] [--only <project>] [--full] [--max <n>] [--yes] [--dry-run]',
  summary: 'Publish the graph of every listed project whose branch moved',
  options: {
    only: {
      type: 'string',
      multiple: true,
      value: '<project>',
      help: 'Look only at this project of the store; may be repeated',
    },
    full: { type: 'boolean', help: 'Publish again also the projects whose branch did not move' },
    max: { type: 'string', value: '<n>', help: 'Most projects built at once (default: 2)' },
    yes: { type: 'boolean', help: 'Agree to send files to the model a project names' },
    'dry-run': { type: 'boolean', help: 'Show what would be published and build nothing' },
  },
  positionals: [0, 1],
  example: 'sharedgraph sync git@github.com:acme/graphs.git',
  async run(context) {
    const { args, terminal } = context;
    const parallel = Number(args.values.get('max')?.[0] ?? PARALLEL);
    if (!Number.isSafeInteger(parallel) || parallel < 1) {
      throw usage('--max must be a whole number above zero.');
    }
    const dryRun = args.flags.has('dry-run');
    const store = await storeOf(context);
    const { syncStore } = await import('../../sync/store.js');
    const projects = await syncStore(store, {
      only: args.values.get('only') ?? [],
      full: args.flags.has('full'),
      dryRun,
      parallel,
      allowModel: args.flags.has('yes'),
    });
    const lines = projects.map(({ project, state, commit, error }) =>
      `${WORDS[state]} ${project} ${error ?? shortCommit(commit ?? '')}`.trimEnd(),
    );
    for (const { project, sends } of projects) {
      if (!sends) continue;
      const size = `${plural(sends.files.length, 'file')} (${plural(sends.bytes, 'byte')}), before exclude patterns`;
      terminal.err(
        `${project}: the ${sends.model} model may receive ${size}: ${listed(sends.files)}`,
      );
    }
    for (const { project, warnings } of projects) {
      for (const warning of warnings ?? []) {
        terminal.err(`warning: ${project}: ${clean(warning)}`);
      }
    }
    const count = (state: SyncOutcome['state']): number =>
      projects.filter((project) => project.state === state).length;
    const done = dryRun ? `${count('available')} to publish` : `${count('published')} published`;
    const newer = count('newer') ? `, ${count('newer')} left newer` : '';
    lines.push(
      `${plural(projects.length, 'project')}: ${done}, ${count('current')} up to date${newer}, ${count('failed')} failed`,
    );
    return {
      data: { dryRun, store: store.url, projects },
      lines,
      ...(count('failed') > 0 ? { exitCode: 1 as const } : {}),
    };
  },
};
