import { SharedgraphError } from '../../core/errors.js';
import { clean, plural } from '../../core/text.js';
import type { Command, ErrorCode, ProjectContext } from '../../types/index.js';
import {
  commitsBehind,
  findEntry,
  findStore,
  notFoundHint,
  requireProject,
  shortCommit,
} from '../shared.js';

interface Published {
  url: string | null;
  commit: string | null;
  problem?: ErrorCode;
  line: string;
  /** The published branches, in a store with folders. */
  branches?: { branch: string; commit: string | null }[];
  /** The command that gets a graph for a project that has none here. */
  next: string;
}

const INIT = 'sharedgraph init <store-url>';
const ADD = 'sharedgraph add <repo-url>';
const BUILD = 'sharedgraph build';
const PULL = 'sharedgraph pull';
const DOCTOR = 'sharedgraph doctor';

/** What the store holds for a project. A store that cannot be read is an answer, not a failure. */
async function published(project: ProjectContext, branch?: string): Promise<Published> {
  let url: string | null = null;
  try {
    const store = await findStore(project);
    if (!store) {
      return { url, commit: null, line: 'store: none found', next: INIT };
    }
    url = store.url;
    const config = await store.readConfig();
    const entry = findEntry(config, project.id);
    const name = entry?.name ?? project.id.name;
    const all = config.layout === 'folders' ? await store.graphs(name) : [];
    const branches = all.map((found) => ({
      branch: found.branch as string,
      commit: found.meta?.commit ?? null,
    }));
    const graph =
      config.layout === 'folders'
        ? (all.find((found) => found.branch === branch) ?? all[0] ?? null)
        : await store.find(name);
    const extra = config.layout === 'folders' ? { branches } : {};
    const of =
      config.layout === 'folders' && graph ? ` of branch ${clean(graph.branch ?? '')}` : '';
    const missing = entry ? BUILD : ADD;
    if (!graph) return { url, commit: null, line: `store: ${url} has no graph yet`, next: missing };
    if (!graph.meta) {
      const problem = graph.problem ?? 'graph.corrupt';
      return {
        url,
        commit: null,
        problem,
        line: `store: the published graph cannot be read (${problem})`,
        next: missing,
        ...extra,
      };
    }
    const { commit, project: owner } = graph.meta;
    if (owner.key !== project.id.key) {
      const line = entry
        ? `store: ${url} has a graph of the old address ${clean(owner.key)}; build and publish it again`
        : `store: ${url} has no graph of this project`;
      return { url, commit: null, problem: 'graph.missing', line, next: missing, ...extra };
    }
    const next = entry ? PULL : ADD;
    return { url, commit, line: `store: ${url} has ${shortCommit(commit)}${of}`, next, ...extra };
  } catch (error) {
    if (!(error instanceof SharedgraphError)) throw error;
    const { code } = error;
    const line = `store: cannot be read (${code})`;
    return { url, commit: null, problem: code, line, next: DOCTOR };
  }
}

export const status: Command = {
  name: 'status',
  usage: 'status',
  summary: 'Say which graph this project has and how old it is',
  options: {},
  positionals: [0, 0],
  example: 'sharedgraph status',
  async run(context) {
    const project = await requireProject(context);
    const { selectGraph } = await import('../../sync/select.js');
    const { graph: local, note } = await selectGraph(project);
    const head = `project: ${project.id.key} at ${shortCommit(project.head)}`;
    const { line, next, ...store } = await published(project, local?.meta.branch);
    if (!local) {
      return {
        data: { project: project.id, head: project.head, graph: null, store },
        lines: [head, `graph: none here; run ${next}`, line],
        exitCode: 3,
      };
    }
    const { meta, fetchedAt, builtIn } = local;
    const builtHere = builtIn !== undefined;
    const behind = await commitsBehind(project.root, meta.commit);
    const outdated = behind === null ? meta.commit !== project.head : behind > 0;
    const age =
      behind === null
        ? 'not in this clone'
        : behind === 0
          ? 'up to date'
          : `${plural(behind, 'commit')} behind`;
    return {
      data: {
        project: project.id,
        head: project.head,
        graph: { ...meta, builtHere, ...(builtHere ? {} : { fetchedAt }), behind, outdated },
        store,
      },
      lines: [
        head,
        `graph: ${shortCommit(meta.commit)} (${age}), built ${meta.builtAt}`,
        ...(note ? [note] : []),
        `engine: ${meta.engine.id} ${meta.engine.version}, model ${meta.model}`,
        `size: ${plural(meta.counts.nodes, 'node')}, ${plural(meta.counts.edges, 'edge')}`,
        builtHere ? 'built here' : `fetched: ${fetchedAt}`,
        line === 'store: none found' ? `${line}. ${await notFoundHint()}` : line,
      ],
      ...(outdated ? { exitCode: 3 as const } : {}),
    };
  },
};
