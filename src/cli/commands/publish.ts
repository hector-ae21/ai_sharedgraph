import { SharedgraphError } from '../../core/errors.js';
import { runGit } from '../../core/exec.js';
import { clean } from '../../core/text.js';
import type { Command, GraphMeta } from '../../types/index.js';
import { lastBuild } from '../built.js';
import { requireEntry, requireProject, requireStore, shortCommit } from '../shared.js';

/** Whether a graph built on a detached `HEAD` is of a commit of `origin/<branch>`. */
async function detachedOn(root: string, meta: GraphMeta, branch: string): Promise<boolean> {
  if (meta.branch !== meta.commit) return false;
  const { code } = await runGit(
    ['merge-base', '--is-ancestor', meta.commit, `refs/remotes/origin/${branch}`],
    { cwd: root },
  );
  return code === 0;
}

export const publish: Command = {
  name: 'publish',
  usage: 'publish [path] [--force] [--dry-run]',
  summary: 'Publish the graph built on this computer to the store',
  options: {
    force: { type: 'boolean', help: 'Publish over a newer graph or from another branch' },
    'dry-run': { type: 'boolean', help: 'Show what would be published and change nothing' },
  },
  positionals: [0, 1],
  example: 'sharedgraph publish',
  async run(context) {
    const project = await requireProject(context, context.args.positionals[0]);
    const bundle = await lastBuild(project.id);
    if (!bundle) {
      throw new SharedgraphError('graph.missing', `No graph was built for ${project.id.key}.`, {
        hint: 'Run sharedgraph build first.',
      });
    }
    const store = await requireStore(project);
    const { name, entry } = await requireEntry(store, project.id);
    const force = context.args.flags.has('force');
    const listed =
      bundle.meta.branch === entry.branch ||
      (await detachedOn(project.root, bundle.meta, entry.branch));
    if (!listed) {
      const difference = `the graph is from ${clean(bundle.meta.branch)}, and the store lists ${clean(entry.branch)}`;
      if (!force) {
        throw new SharedgraphError('store.conflict', `Not published: ${difference}.`, {
          hint: `Build ${clean(entry.branch)} and publish that, or use --force.`,
        });
      }
      context.terminal.err(`warning: ${difference}`);
    }
    const commit = shortCommit(bundle.meta.commit);
    if (context.args.flags.has('dry-run')) {
      const current = await store.find(name);
      const { allow } = await store.readConfig();
      const { assertNoSecrets } = await import('../../security/secrets.js');
      await assertNoSecrets(bundle.dir, name, allow);
      return {
        data: { dryRun: true, store: store.url, project: name, meta: bundle.meta, current },
        lines: [
          `Would publish ${name} at ${commit} to ${store.url}`,
          !current
            ? 'It has no graph yet'
            : current.meta
              ? `It has ${shortCommit(current.meta.commit)} now`
              : `Its graph cannot be read (${current.problem ?? 'graph.corrupt'})`,
        ],
      };
    }
    const { publishGraph } = await import('../../sync/publish.js');
    const result = await publishGraph(store, name, bundle, { force });
    for (const warning of result.warnings) context.terminal.err(`warning: ${clean(warning)}`);
    const line =
      result.skipped === 'same'
        ? `The store already has this graph of ${name}`
        : result.skipped === 'remote-newer'
          ? `Not published: the store has a newer graph of ${name}`
          : `Published ${name} at ${commit}`;
    return { data: { dryRun: false, store: store.url, project: name, ...result }, lines: [line] };
  },
};
