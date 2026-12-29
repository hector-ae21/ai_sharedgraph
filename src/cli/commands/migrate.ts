import { urlProblem } from '../../core/config.js';
import { clean, plural, redact } from '../../core/text.js';
import type { Command, CommandContext } from '../../types/index.js';
import { usage } from '../args.js';
import { requireProject, requireStore } from '../shared.js';

/** The URL of the store to move: the argument, or that of the store of this project. */
async function urlOf(context: CommandContext): Promise<string> {
  const given = context.args.positionals[0];
  if (given === undefined) return (await requireStore(await requireProject(context))).url;
  const problem = urlProblem(given);
  if (problem) throw usage(`The store URL ${problem}.`);
  return given;
}

export const migrate: Command = {
  name: 'migrate',
  usage: 'migrate [<store-url>] [--branches protected] [--keep-branches] [--dry-run]',
  summary: 'Move a store to one branch with a folder for each graph',
  options: {
    branches: {
      type: 'string',
      value: 'protected',
      help: 'Also keep a graph of every protected branch',
    },
    'keep-branches': { type: 'boolean', help: 'Do not delete the graph/<project> branches' },
    'dry-run': { type: 'boolean', help: 'Show what would change and change nothing' },
  },
  positionals: [0, 1],
  example: 'sharedgraph migrate git@github.com:acme/graphs.git --dry-run',
  async run(context) {
    const { args } = context;
    const branches = args.values.get('branches')?.[0];
    if (branches !== undefined && branches !== 'protected') {
      throw usage('--branches takes protected.', 'List names under branches in sharedgraph.yml.');
    }
    const url = await urlOf(context);
    const dryRun = args.flags.has('dry-run');
    const { migrateStore, scheduledJobs } = await import('../../storage/migrate.js');
    const result = await migrateStore(url, {
      dryRun,
      keepBranches: args.flags.has('keep-branches'),
      protectedBranches: branches !== undefined,
    });
    const jobs = await scheduledJobs(url);
    const shown = redact(url);
    const commands = (jobs.length ? jobs : ['<platform>']).map(
      (platform) => `sharedgraph init ${shown} --ci ${platform}`,
    );
    const lines = [
      ...result.copied.map(
        ({ project, branch, folder }) =>
          `${dryRun ? 'would copy' : 'copied'} ${project} ${clean(branch)} to ${folder}`,
      ),
      ...(result.configured
        ? [`${dryRun ? 'would set' : 'set'} layout: folders in sharedgraph.yml`]
        : []),
      ...result.deleted.map((name) => `${dryRun ? 'would delete' : 'deleted'} ${name}`),
      ...result.kept.map(({ name, reason }) => `kept ${clean(name)}: ${reason}`),
      `${plural(result.copied.length, 'graph')} ${dryRun ? 'to copy' : 'copied'}, ${plural(result.deleted.length, 'branch', 'branches')} ${dryRun ? 'to delete' : 'deleted'}`,
      'A scheduled job written by an older version has to be written again:',
      ...commands.map((command) => `  ${command}`),
    ];
    return { data: { dryRun, store: shown, ...result, jobs }, lines };
  },
};
