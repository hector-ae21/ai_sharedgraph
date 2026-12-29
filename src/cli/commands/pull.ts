import { resolve } from 'node:path';
import { noteRefresh } from '../../core/backoff.js';
import { isProjectName } from '../../core/config.js';
import { SharedgraphError } from '../../core/errors.js';
import { clean, plural } from '../../core/text.js';
import type {
  Command,
  CommandContext,
  CommandResult,
  ProjectContext,
  PullOutcome,
} from '../../types/index.js';
import { usage } from '../args.js';
import { pullUnder } from '../under.js';
import {
  findEntry,
  findStore,
  notFoundHint,
  oldAddress,
  requireProject,
  shortCommit,
} from '../shared.js';

const WORDS = {
  updated: 'updated',
  current: 'current',
  available: 'would fetch',
  failed: 'failed',
} as const;

async function pullAll(
  { terminal }: CommandContext,
  under: string,
  dryRun: boolean,
): Promise<CommandResult> {
  const projects = await pullUnder(under, dryRun);
  if (projects.some((project) => project.noStore)) {
    terminal.err(`note: some projects have no store. ${await notFoundHint()}`);
  }
  const count = (state: PullOutcome['state']): number =>
    projects.filter((project) => project.state === state).length;
  const lines = [];
  for (const { project, state, commit, error, builtHere, warning } of projects) {
    if (state === 'no-graph') continue;
    if (warning) terminal.err(`warning: ${project}: ${clean(warning)}`);
    const note = builtHere ? ' (built here)' : '';
    lines.push(`${WORDS[state]} ${project} ${error ?? shortCommit(commit ?? '')}${note}`);
  }
  const fetched = dryRun
    ? `${count('available')} to fetch`
    : `${count('updated')} updated, ${count('current')} up to date`;
  lines.push(
    `${plural(projects.length, 'project')}: ${fetched}, ${count('no-graph')} without a graph, ${count('failed')} failed`,
  );
  return {
    data: { dryRun, under, projects },
    lines,
    ...(count('failed') > 0 ? { exitCode: 1 as const } : {}),
  };
}

function notPublished(project: ProjectContext): SharedgraphError {
  return new SharedgraphError('graph.missing', `No graph is published for ${project.id.key}.`, {
    hint: 'Build and publish one with sharedgraph build and sharedgraph publish.',
  });
}

async function noStore(project: ProjectContext): Promise<SharedgraphError> {
  const { message } = notPublished(project);
  return new SharedgraphError('graph.missing', message, { hint: await notFoundHint() });
}

/**
 * Fetches the graph of one project. For the background refresh it counts as
 * failed until it succeeds, so that a run that dies is not started again at once.
 */
async function pullOne(
  project: ProjectContext,
  { terminal }: CommandContext,
  branch?: string,
): Promise<CommandResult> {
  const { pullGraph } = await import('../../sync/pull.js');
  const missing = notPublished(project);
  await noteRefresh(project.id.key, false);
  const store = await findStore(project);
  if (!store) throw await noStore(project);
  const graph = await pullGraph(project.id, {
    store,
    ...(branch === undefined ? {} : { branch }),
  });
  if (!graph) {
    const entry = findEntry(await store.readConfig(), project.id);
    const key = entry && (await store.find(entry.name))?.meta?.project.key;
    throw key && key !== project.id.key ? oldAddress(key) : missing;
  }
  await noteRefresh(project.id.key, true);
  const { meta, updated, keptBuild = false, warning } = graph;
  if (warning) terminal.err(`warning: ${clean(warning)}`);
  const commit = shortCommit(meta.commit);
  const line = keptBuild
    ? `Already current: the graph built here of ${commit} is not older than the published one`
    : `${updated ? 'Fetched' : 'Already have'} the graph of ${commit}`;
  const noted = warning ? { warning } : {};
  const { branches } = graph;
  const each = (branches ?? []).map(
    (found) =>
      `  ${found.updated ? 'fetched' : 'current'} ${clean(found.branch)} ${shortCommit(found.commit)}`,
  );
  return {
    data: { dryRun: false, updated, keptBuild, meta, ...noted, ...(branches ? { branches } : {}) },
    lines: [line, ...(each.length > 1 ? each : [])],
  };
}

export const pull: Command = {
  name: 'pull',
  usage: 'pull [path | --under <folder>] [--branch <name>] [--dry-run]',
  summary: 'Fetch the published graph of one project, or of all below a folder',
  options: {
    under: {
      type: 'string',
      value: '<folder>',
      help: 'Fetch for every Git project below this folder',
    },
    branch: {
      type: 'string',
      value: '<name>',
      help: 'Fetch only the graph of this branch, in a store with folders',
    },
    'dry-run': { type: 'boolean', help: 'Show what would be fetched and change nothing' },
  },
  positionals: [0, 1],
  example: 'sharedgraph pull --under ~/code',
  async run(context) {
    const under = context.args.values.get('under')?.[0];
    const branch = context.args.values.get('branch')?.[0];
    if (under !== undefined) {
      if (context.args.positionals.length > 0) throw usage('Give a path or --under, not both.');
      if (branch !== undefined) throw usage('Give --branch or --under, not both.');
      return pullAll(context, resolve(context.cwd, under), context.args.flags.has('dry-run'));
    }
    const project = await requireProject(context, context.args.positionals[0]);
    if (context.args.flags.has('dry-run')) {
      const store = await findStore(project);
      if (!store) throw await noStore(project);
      const config = await store.readConfig();
      const entry = findEntry(config, project.id);
      const name = entry?.name ?? project.id.name;
      const all = isProjectName(name) ? await store.graphs(name) : [];
      const chosen = all.filter((found) => branch === undefined || found.branch === branch);
      const published = chosen[0];
      if (!published) throw notPublished(project);
      if (!published.meta) {
        throw new SharedgraphError(
          published.problem ?? 'graph.corrupt',
          `The published graph of ${name} cannot be read.`,
        );
      }
      const { key } = published.meta.project;
      if (key !== project.id.key) throw oldAddress(key);
      const { localGraph } = await import('../../sync/local.js');
      const { keepsBuild } = await import('../../sync/pull.js');
      const folders = config.layout === 'folders';
      const local = await localGraph(project.id, folders ? published.branch : undefined);
      const kept = local && (await keepsBuild(local, published.meta)) ? local : null;
      const others = folders
        ? chosen.slice(1).map((found) => `and the graph of branch ${clean(found.branch ?? '')}`)
        : [];
      return {
        data: {
          dryRun: true,
          store: store.url,
          published,
          keptBuild: kept !== null,
          ...(folders
            ? {
                branches: chosen.map((found) => ({
                  branch: found.branch,
                  commit: found.meta?.commit ?? null,
                })),
              }
            : {}),
        },
        lines: [
          kept
            ? `Already current: would keep the graph built here of ${shortCommit(kept.meta.commit)}`
            : `Would fetch ${name} at ${shortCommit(published.meta.commit)} from ${store.url}`,
          ...others,
        ],
      };
    }
    return pullOne(project, context, branch);
  },
};
