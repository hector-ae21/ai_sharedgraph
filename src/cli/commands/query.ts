import { SharedgraphError } from '../../core/errors.js';
import type { Command, CommandContext, QueryContext } from '../../types/index.js';
import type { Repository } from '../../query/repo.js';
import { usage } from '../args.js';
import { findStore, notFoundHint, requireProject } from '../shared.js';

const DEFAULT_LIMIT = 30;

/**
 * The graph of the project of a command, and its checkout, read at the same
 * time. The files that mention `name` are looked for meanwhile.
 */
async function queryContext(
  context: CommandContext,
  name?: string,
): Promise<{ query: QueryContext; checkout: Promise<Repository> }> {
  const project = await requireProject(context);
  const { localGraph } = await import('../../sync/local.js');
  let found: (Pick<QueryContext, 'meta'> & { dir: string }) | null = await localGraph(project.id);
  let hint = 'Build and publish one, or search the text of the project.';
  if (!found) {
    const store = await findStore(project);
    if (store) {
      const { pullGraph } = await import('../../sync/pull.js');
      found = await pullGraph(project.id, { store });
    } else {
      hint = await notFoundHint();
    }
  }
  if (!found) {
    throw new SharedgraphError('graph.missing', `There is no graph for ${project.id.key}.`, {
      hint,
    });
  }
  const [{ loadGraph }, { Repository }, { parseQuery }] = await Promise.all([
    import('../../query/graph.js'),
    import('../../query/repo.js'),
    import('../../query/symbols.js'),
  ]);
  const searched = name === undefined ? '' : parseQuery(name).name;
  const checkout = Repository.open(project.root, found.meta.commit, searched ? [searched] : []);
  checkout.catch(() => {});
  const graph = await loadGraph(found.dir);
  return { query: { graph, meta: found.meta, project }, checkout };
}

function calls(name: 'callers' | 'calls', summary: string): Command {
  return {
    name,
    usage: `${name} <name[@file]> [--deep] [--tests] [--limit <n>]`,
    summary,
    options: {
      deep: { type: 'boolean', help: 'Follow the calls further than one step' },
      tests: { type: 'boolean', help: 'Count calls in tests too' },
      limit: { type: 'string', value: '<n>', help: 'Most results to print (default: 30)' },
    },
    positionals: [1, 1],
    example: `sharedgraph ${name} parseConfig --deep`,
    async run(context) {
      const { args } = context;
      const limit = Number(args.values.get('limit')?.[0] ?? DEFAULT_LIMIT);
      if (!Number.isSafeInteger(limit) || limit < 1) {
        throw usage('--limit must be a whole number above zero.');
      }
      const searched = name === 'callers' ? args.positionals[0] : undefined;
      const { query, checkout } = await queryContext(context, searched);
      const module = await import('../../query/calls.js');
      const options = { deep: args.flags.has('deep'), tests: args.flags.has('tests'), limit };
      const target = args.positionals[0] as string;
      const answer = await module[name](query, target, options, checkout);
      const { printAnswer } = await import('../../query/print.js');
      return { data: answer, lines: printAnswer(answer).split('\n') };
    },
  };
}

export const callers = calls('callers', 'List who calls a function');

export const callees = calls('calls', 'List what a function calls');

export const path: Command = {
  name: 'path',
  usage: 'path <from> <to>',
  summary: 'Show how one function reaches another',
  options: {},
  positionals: [2, 2],
  example: 'sharedgraph path main parseConfig',
  async run(context) {
    const [from, to] = context.args.positionals as [string, string];
    const { query, checkout } = await queryContext(context);
    const { callPath } = await import('../../query/path.js');
    const answer = await callPath(query, from, to, checkout);
    const { printAnswer } = await import('../../query/print.js');
    return { data: answer, lines: printAnswer(answer).split('\n') };
  },
};
