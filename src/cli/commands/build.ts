import { buildSettings } from '../../core/config.js';
import { SharedgraphError } from '../../core/errors.js';
import { git } from '../../core/exec.js';
import { clean, plural } from '../../core/text.js';
import type { Command, CommandContext, ModelPolicy, ProjectContext } from '../../types/index.js';
import { rememberBuild } from '../built.js';
import { findEntry, findStore, notFoundHint, requireProject, shortCommit } from '../shared.js';

/** Count and size of the committed files, before exclude patterns. */
async function committedFiles(project: ProjectContext): Promise<{ files: number; bytes: number }> {
  const output = await git(['ls-tree', '-r', '-l', '-z', project.head], { cwd: project.root });
  let files = 0;
  let bytes = 0;
  for (const line of output.split('\0')) {
    const size = /^\d+ blob \S+\s+(\d+)\t/.exec(line)?.[1];
    if (size === undefined) continue;
    files += 1;
    bytes += Number(size);
  }
  return { files, bytes };
}

async function allow(context: CommandContext, model: ModelPolicy): Promise<void> {
  if (model === 'none' || context.args.flags.has('yes')) return;
  const { terminal } = context;
  if (terminal.interactive && (await terminal.confirm(`Send this to the ${model} model?`))) return;
  throw new SharedgraphError('model.denied', `Nothing was sent to the ${model} model.`, {
    hint: 'Run it again with --yes to agree without being asked.',
  });
}

export const build: Command = {
  name: 'build',
  usage: 'build [path] [--yes] [--dry-run]',
  summary: 'Build the graph of the current commit on this computer',
  options: {
    yes: { type: 'boolean', help: 'Agree to send files to a model without being asked' },
    'dry-run': { type: 'boolean', help: 'Show what would be built and build nothing' },
  },
  positionals: [0, 1],
  example: 'sharedgraph build',
  async run(context) {
    const project = await requireProject(context, context.args.positionals[0]);
    const store = await findStore(project);
    if (!store) context.terminal.err(`note: no store was found. ${await notFoundHint()}`);
    const config = store ? await store.readConfig() : undefined;
    const entry = config ? findEntry(config, project.id)?.entry : undefined;
    const settings = buildSettings(config, entry);
    const dryRun = context.args.flags.has('dry-run');
    const size = await committedFiles(project);
    const plan = { commit: project.head, ...settings, ...size };

    if (settings.model !== 'none' || dryRun) {
      const excluded = settings.exclude.map(clean).join(', ') || 'none';
      context.terminal.err(
        [
          `project: ${project.id.key} at ${shortCommit(project.head)}`,
          `engine: ${settings.engine}, model: ${settings.model}`,
          `committed files: ${size.files} (${plural(size.bytes, 'byte')}), minus: ${excluded}`,
          settings.model === 'none'
            ? 'Nothing is sent to a model.'
            : `The content of these files may be sent to the ${settings.model} model.`,
        ].join('\n'),
      );
    }
    if (dryRun) {
      return { data: { dryRun, plan }, lines: ['Dry run: nothing was built.'] };
    }
    await allow(context, settings.model);
    const { buildGraph } = await import('../../sync/build.js');
    const bundle = await buildGraph(
      { id: project.id, root: project.root, ref: project.branch ?? project.head },
      settings,
    );
    await rememberBuild(project.id, bundle);
    const { installBuild } = await import('../../sync/local.js');
    const { meta, dir } = await installBuild(project.id, bundle, project.root);
    return {
      data: { dryRun, plan, meta, dir },
      lines: [
        `Built the graph of ${shortCommit(meta.commit)}: ${plural(meta.counts.nodes, 'node')}, ${plural(meta.counts.edges, 'edge')}`,
      ],
    };
  },
};
