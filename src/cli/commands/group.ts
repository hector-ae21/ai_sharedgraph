import { isProjectName } from '../../core/config.js';
import { SharedgraphError } from '../../core/errors.js';
import { clean } from '../../core/text.js';
import type { Command, CommandContext, Store, StoreConfig } from '../../types/index.js';
import { usage } from '../args.js';
import { requireProject, requireStore } from '../shared.js';

const DRY_RUN = { type: 'boolean', help: 'Show what would change and change nothing' } as const;

async function opened(context: CommandContext): Promise<{ store: Store; config: StoreConfig }> {
  const store = await requireStore(await requireProject(context));
  return { store, config: await store.readConfig() };
}

/** The group of a name, which may be written in another case. */
function named(config: StoreConfig, name: string): [string, string[]] | undefined {
  return Object.entries(config.groups ?? {}).find(
    ([group]) => group.toLowerCase() === name.toLowerCase(),
  );
}

export const groupList: Command = {
  name: 'group list',
  usage: 'group list',
  summary: 'List the groups of projects of a store',
  options: {},
  positionals: [0, 0],
  example: 'sharedgraph group list',
  async run(context) {
    const { store, config } = await opened(context);
    const groups = config.groups ?? {};
    const lines = Object.entries(groups).map(([name, members]) => `${name}: ${members.join(', ')}`);
    return {
      data: { store: store.url, groups },
      lines: lines.length ? lines : [`No group in ${store.url}`],
    };
  },
};

export const groupAdd: Command = {
  name: 'group add',
  usage: 'group add <group> <project>... [--dry-run]',
  summary: 'Put projects in a group, which is made when it is new',
  options: { 'dry-run': DRY_RUN },
  positionals: [2, Number.MAX_SAFE_INTEGER],
  example: 'sharedgraph group add web app api',
  async run(context) {
    const { args } = context;
    const [given, ...projects] = args.positionals as [string, ...string[]];
    if (!isProjectName(given)) throw usage('The group name is not valid.');
    const { store, config } = await opened(context);
    const unknown = projects.find((project) => !Object.hasOwn(config.projects, project));
    if (unknown !== undefined) {
      throw new SharedgraphError('project.unknown', `The store does not list ${clean(unknown)}.`, {
        hint: 'Name projects as sharedgraph.yml does.',
      });
    }
    const [group, members] = named(config, given) ?? [given, []];
    const added = [...new Set(projects)].filter((project) => !members.includes(project));
    const next = [...members, ...added];
    const dryRun = args.flags.has('dry-run');
    if (!dryRun && added.length) {
      const groups = { ...config.groups, [group]: next };
      await store.writeConfig({ ...config, groups }, `group ${group}: add ${added.join(', ')}`);
    }
    return {
      data: { dryRun, store: store.url, group, projects: next, added },
      lines: [
        added.length
          ? `${dryRun ? 'Would add' : 'Added'} ${added.join(', ')} to the group ${group}`
          : `The group ${group} already has them`,
      ],
    };
  },
};

export const groupRemove: Command = {
  name: 'group remove',
  usage: 'group remove <group> [<project>...] [--dry-run]',
  summary: 'Take projects out of a group, or delete it when none is named',
  options: { 'dry-run': DRY_RUN },
  positionals: [1, Number.MAX_SAFE_INTEGER],
  example: 'sharedgraph group remove web api',
  async run(context) {
    const { args } = context;
    const [given, ...projects] = args.positionals as [string, ...string[]];
    const { store, config } = await opened(context);
    const found = named(config, given);
    if (!found) throw usage(`The store has no group ${clean(given)}.`, 'See group list.');
    const [group, members] = found;
    const outside = projects.find((project) => !members.includes(project));
    if (outside !== undefined) throw usage(`The group ${group} does not have ${clean(outside)}.`);
    const next = projects.length ? members.filter((member) => !projects.includes(member)) : [];
    const removed = members.filter((member) => !next.includes(member));
    const dryRun = args.flags.has('dry-run');
    if (!dryRun) {
      const groups = { ...config.groups };
      if (next.length) groups[group] = next;
      else delete groups[group];
      const changed: StoreConfig = { ...config, groups };
      if (!Object.keys(groups).length) delete changed.groups;
      await store.writeConfig(changed, `group ${group}: remove`);
    }
    const what = next.length
      ? `${removed.join(', ')} from the group ${group}`
      : `the group ${group}`;
    return {
      data: { dryRun, store: store.url, group, projects: next, removed, deleted: !next.length },
      lines: [`${dryRun ? 'Would remove' : 'Removed'} ${what}`],
    };
  },
};
