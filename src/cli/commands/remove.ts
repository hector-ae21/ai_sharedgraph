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
  usage: 'remove <project> [--keep-graph] [--dry-run]',
  summary: 'Take a project off its store and delete its graph',
  options: {
    'keep-graph': { type: 'boolean', help: 'Leave the published graph in the store' },
    'dry-run': { type: 'boolean', help: 'Show what would be removed and change nothing' },
  },
  positionals: [1, 1],
  example: 'sharedgraph remove app',
  async run(context) {
    const { args, terminal } = context;
    const name = args.positionals[0] as string;
    if (!isProjectName(name)) throw usage('The project name is not valid.');
    const store = await requireStore(await requireProject(context));
    const config = await store.readConfig();
    const listed = Object.hasOwn(config.projects, name);
    const graph = await store.find(name);
    const keep = args.flags.has('keep-graph');
    if (!listed && (keep || !graph)) {
      throw new SharedgraphError('project.unknown', `The store does not list ${name}.`, {
        hint: 'Name it as sharedgraph.yml does.',
      });
    }
    const dryRun = args.flags.has('dry-run');
    const deleted = graph !== null && !keep;
    if (!dryRun) {
      if (listed) {
        const projects = Object.fromEntries(
          Object.entries(config.projects).filter(([other]) => other !== name),
        );
        const next: StoreConfig = { ...config, projects };
        const groups = without(config.groups, name);
        if (groups) next.groups = groups;
        else delete next.groups;
        await store.writeConfig(next, `remove ${name}`);
      }
      if (deleted) await store.remove(name, graph.revision);
      const { takeWarnings } = await import('../../storage/git-store.js');
      for (const warning of takeWarnings(store, name)) terminal.err(`warning: ${clean(warning)}`);
    }
    const parts = [
      ...(listed ? [`${dryRun ? 'Would remove' : 'Removed'} ${name} from the list`] : []),
      ...(deleted ? [`${dryRun ? 'Would delete' : 'Deleted'} the graph of ${name}`] : []),
      ...(graph && keep ? [`The graph of ${name} stays in the store`] : []),
    ];
    return {
      data: { dryRun, store: store.url, project: name, unlisted: listed, graphDeleted: deleted },
      lines: parts,
    };
  },
};
