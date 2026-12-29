import { readUserConfig } from '../../core/config.js';
import { SharedgraphError } from '../../core/errors.js';
import { clean, plural } from '../../core/text.js';
import type { Command, VerifiedGraph } from '../../types/index.js';
import { usage } from '../args.js';
import { findEntry, requireProject, requireStore, shortCommit } from '../shared.js';

export const verify: Command = {
  name: 'verify',
  usage: 'verify [path | --all]',
  summary: 'Check the published graph of a project, or every graph of its store',
  options: {
    all: { type: 'boolean', help: 'Check every graph of the store' },
  },
  positionals: [0, 1],
  example: 'sharedgraph verify --all',
  async run({ args, cwd, terminal }) {
    const all = args.flags.has('all');
    const path = args.positionals[0];
    if (all && path !== undefined) throw usage('Give a path or --all, not both.');
    const project = await requireProject({ args, cwd, terminal }, path);
    const store = await requireStore(project);
    const config = await store.readConfig();
    const user = await readUserConfig();
    const { verifyGraph } = await import('../../sync/verify.js');
    const name = findEntry(config, project.id)?.name ?? project.id.name;
    const folders = config.layout === 'folders';
    const wanted = all
      ? await store.list()
      : folders
        ? await store.graphs(name)
        : [{ project: name }];
    const graphs: VerifiedGraph[] = [];
    for (const graph of wanted) {
      const branch = folders && 'branch' in graph ? graph.branch : undefined;
      const verified = await verifyGraph(store, config, user, graph.project, branch);
      if (verified) graphs.push(verified);
    }
    if (!all && !graphs.length) {
      throw new SharedgraphError('graph.missing', `No graph is published for ${project.id.key}.`);
    }
    const failed = graphs.filter(({ problems }) => problems.length).length;
    const lines = graphs.flatMap(({ project: listed, branch, commit, signer, problems }) => {
      const name = branch === undefined ? listed : `${listed} ${clean(branch)}`;
      const at = commit ? ` ${shortCommit(commit)}` : '';
      const by = signer === 'unchecked' || signer === 'none' ? '' : `, signed by ${clean(signer)}`;
      return problems.length
        ? [
            `failed ${name}${at}`,
            ...problems.map(({ code, detail }) => `  ${code}: ${clean(detail)}`),
          ]
        : [`ok ${name}${at}${by}`];
    });
    lines.push(`${plural(graphs.length, 'graph')}: ${failed} with problems`);
    return {
      data: { store: store.url, graphs },
      lines,
      ...(failed ? { exitCode: 1 as const } : {}),
    };
  },
};
