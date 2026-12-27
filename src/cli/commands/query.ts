import { SharedgraphError } from '../../core/errors.js';
import type { Command, CommandContext, QueryContext } from '../../types/index.js';
import { usage } from '../args.js';
import { findStore, notFoundHint, requireProject } from '../shared.js';

const DEFAULT_LIMIT = 30;

async function queryContext(context: CommandContext): Promise<QueryContext> {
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
  const { loadGraph } = await import('../../query/graph.js');
  return { graph: await loadGraph(found.dir), meta: found.meta, project };
}

function calls(name: 'callers' | 'calls', summary: string): Command {
  return {
    name,
    usage: `${name} <name[@file]> [--deep] [--tests] [--limit <n>]`,
    summary,
    options: { deep: { type: 'boolean' }, tests: { type: 'boolean' }, limit: { type: 'string' } },
    positionals: [1, 1],
    async run(context) {
      const { args } = context;
      const limit = Number(args.values.get('limit')?.[0] ?? DEFAULT_LIMIT);
      if (!Number.isSafeInteger(limit) || limit < 1) {
        throw usage('--limit must be a whole number above zero.');
      }
      const query = await queryContext(context);
      const module = await import('../../query/calls.js');
      const answer = await module[name](query, args.positionals[0] as string, {
        deep: args.flags.has('deep'),
        tests: args.flags.has('tests'),
        limit,
      });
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
  async run(context) {
    const [from, to] = context.args.positionals as [string, string];
    const query = await queryContext(context);
    const { callPath } = await import('../../query/path.js');
    const answer = await callPath(query, from, to);
    const { printAnswer } = await import('../../query/print.js');
    return { data: answer, lines: printAnswer(answer).split('\n') };
  },
};
