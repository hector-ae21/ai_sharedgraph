import { isProjectName } from '../../core/config.js';
import { SharedgraphError } from '../../core/errors.js';
import { clean } from '../../core/text.js';
import type { Command, StoreConfig } from '../../types/index.js';
import { usage } from '../args.js';
import { requireProject, requireStore } from '../shared.js';

/** The groups without a project, those it leaves empty dropped. */
function without(groups: StoreConfig['groups'], project: string): StoreConfig['groups'] {
  const left = Object.entries(groups ?? {}).flatMap(([group, members]) => {
    if (!members.includes(project)) return [[group, members] as const];
    const others = members.filter((member) => member !== project);
    return others.length ? [[group, others] as const] : [];
  });
  return left.length ? Object.fromEntries(left) : undefined;
}

export const remove: Command = {
  name: 'remove',
  usage: 'remove <project> [--branch <name>] [--keep-graph] [--dry-run]',
  summary: 'Take a project off its store and delete its graph',
  options: {
    'keep-graph': { type: 'boolean', help: 'Leave the published graph in the store' },
    branch: {
      type: 'string',
      value: '<name>',
      help: 'Delete only the graph of this branch and keep the project listed',
    },
    'dry-run': { type: 'boolean', help: 'Show what would be removed and change nothing' },
  },
  positionals: [1, 1],
  example: 'sharedgraph remove app',
  async run(context) {
    const { args, terminal } = context;
    const name = args.positionals[0] as string;
    if (!isProjectName(name)) throw usage('The project name is not valid.');
    const only = args.values.get('branch')?.[0];
    const keep = args.flags.has('keep-graph');
    if (only !== undefined && keep) throw usage('Give --branch or --keep-graph, not both.');
    const store = await requireStore(await requireProject(context));
    const config = await store.readConfig();
    const folders = config.layout === 'folders';
    const listed = Object.hasOwn(config.projects, name);
    const all = await store.graphs(name);
    const graphs = only === undefined ? all : all.filter((graph) => graph.branch === only);
    if (only !== undefined && !graphs.length) {
      throw new SharedgraphError(
        'graph.missing',
        `No graph of ${name} is published for the branch ${clean(only)}.`,
      );
    }
    if (!listed && (keep || !graphs.length)) {
      throw new SharedgraphError('project.unknown', `The store does not list ${name}.`, {
        hint: 'Name it as sharedgraph.yml does.',
      });
    }
    const dryRun = args.flags.has('dry-run');
    const unlisted = listed && only === undefined;
    const deleted = graphs.length > 0 && !keep;
    if (!dryRun) {
      if (unlisted) {
        const projects = Object.fromEntries(
          Object.entries(config.projects).filter(([other]) => other !== name),
        );
        const next: StoreConfig = { ...config, projects };
        const groups = without(config.groups, name);
        if (groups) next.groups = groups;
        else delete next.groups;
        await store.writeConfig(next, `remove ${name}`);
      }
      if (deleted) {
        for (const graph of graphs) await store.remove(name, graph.revision, graph.branch);
      }
      const { takeWarnings } = await import('../../storage/git-store.js');
      for (const warning of takeWarnings(store, name)) terminal.err(`warning: ${clean(warning)}`);
    }
    const branches = folders ? graphs.map((graph) => graph.branch as string) : null;
    const of = branches?.length ? ` (${branches.map(clean).join(', ')})` : '';
    const graphsOf = branches && branches.length > 1 ? 'graphs' : 'graph';
    const parts = [
      ...(unlisted ? [`${dryRun ? 'Would remove' : 'Removed'} ${name} from the list`] : []),
      ...(deleted
        ? [`${dryRun ? 'Would delete' : 'Deleted'} the ${graphsOf} of ${name}${of}`]
        : []),
      ...(graphs.length && keep ? [`The graph of ${name} stays in the store`] : []),
    ];
    return {
      data: {
        dryRun,
        store: store.url,
        project: name,
        unlisted,
        graphDeleted: deleted,
        ...(branches ? { branches } : {}),
      },
      lines: parts,
    };
  },
};
