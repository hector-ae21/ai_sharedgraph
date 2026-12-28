import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { urlProblem } from '../../core/config.js';
import { clean, plural } from '../../core/text.js';
import type { Command, CommandContext, SiteProject, Store } from '../../types/index.js';
import { usage } from '../args.js';
import { requireProject, requireStore, shortCommit } from '../shared.js';

const FOLDER = 'sharedgraph-site';

const NOTICE = [
  'note: the page holds the names of projects, branches, files and symbols, how they relate,',
  'the repository addresses and commits. It holds no source code. Anyone who can open the page',
  'can read all of it. Sharedgraph cannot tell whether the store is private: check who can open',
  'the page before you share or publish it.',
].join(' ');

/** The folder to write. Without `--out` it is never inside a Git working tree. */
function folderOf(context: CommandContext): string {
  const named = context.args.values.get('out')?.[0];
  if (named !== undefined) return resolve(context.cwd, named);
  for (let dir = resolve(context.cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) {
      throw usage(
        'The page would be written inside a Git working tree.',
        'Name a folder with --out <folder>.',
      );
    }
    if (dir === dirname(dir)) return resolve(context.cwd, FOLDER);
  }
}

/** The store named with `--store`, or the one of the project of the current folder. */
async function storeOf(context: CommandContext): Promise<Store> {
  const url = context.args.values.get('store')?.[0];
  if (url === undefined) return requireStore(await requireProject(context));
  const problem = urlProblem(url);
  if (problem) throw usage(`The store URL ${problem}.`);
  const { openGitStore } = await import('../../storage/git-store.js');
  return openGitStore(url);
}

function projectLine(listed: SiteProject): string {
  const { project: name, state, problem, commit, nodes, edges } = listed;
  if (state === 'published') {
    return `published ${name} ${shortCommit(commit ?? '')}: ${plural(nodes ?? 0, 'node')}, ${plural(edges ?? 0, 'edge')}`;
  }
  return `${state === 'none' ? 'no graph' : 'unreadable'} ${name}${problem ? ` (${problem})` : ''}`;
}

export const site: Command = {
  name: 'site',
  usage: 'site [--out <folder>] [--project <name>]... [--store <url>] [--dry-run]',
  summary: 'Write a static web page of a store and its graphs',
  options: {
    out: {
      type: 'string',
      value: '<folder>',
      help: `Folder to write (default: ${FOLDER}, outside Git working trees)`,
    },
    project: {
      type: 'string',
      multiple: true,
      value: '<name>',
      help: 'Include only this project of the store; may be repeated',
    },
    store: { type: 'string', value: '<url>', help: 'Store to read, instead of the project one' },
    'dry-run': { type: 'boolean', help: 'Show what the page would hold and write nothing' },
  },
  positionals: [0, 0],
  example: 'sharedgraph site --store git@github.com:acme/graphs.git --out public',
  async run(context) {
    const { args, terminal } = context;
    const out = folderOf(context);
    const only = args.values.get('project') ?? [];
    const dryRun = args.flags.has('dry-run');
    const store = await storeOf(context);
    const { generateSite } = await import('../../site/generate.js');
    const { index, warnings, files } = await generateSite(store, { out, only, dryRun }, () =>
      terminal.err(NOTICE),
    );
    for (const { project, warning } of warnings) {
      terminal.err(`warning: ${project}: ${clean(warning)}`);
    }
    const count = (state: SiteProject['state']): number =>
      index.projects.filter((project) => project.state === state).length;
    const lines = [
      ...index.projects.map(projectLine),
      `${plural(index.projects.length, 'project')}: ${count('published')} published, ${count('none')} without a graph, ${count('unreadable')} unreadable`,
      `${dryRun ? 'Would write' : 'Wrote'} ${out}`,
      ...(dryRun ? [] : [`Open ${join(out, 'index.html')} in a browser`]),
    ];
    return {
      data: { dryRun, store: store.url, out, projects: index.projects, files },
      lines,
      ...(count('unreadable') > 0 ? { exitCode: 1 as const } : {}),
    };
  },
};
