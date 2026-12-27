import { SharedgraphError } from '../../core/errors.js';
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
}

/** What the store holds for a project. A store that cannot be read is an answer, not a failure. */
async function published(project: ProjectContext): Promise<Published> {
  let url: string | null = null;
  try {
    const store = await findStore(project);
    if (!store) {
      return { url, commit: null, line: `store: none found. ${await notFoundHint()}` };
    }
    url = store.url;
    const entry = findEntry(await store.readConfig(), project.id);
    const graph = await store.find(entry?.name ?? project.id.name);
    if (!graph) return { url, commit: null, line: `store: ${url} has no graph yet` };
    if (!graph.meta) {
      const problem = graph.problem ?? 'graph.corrupt';
      return {
        url,
        commit: null,
        problem,
        line: `store: the published graph cannot be read (${problem})`,
      };
    }
    const { commit } = graph.meta;
    return { url, commit, line: `store: ${url} has ${shortCommit(commit)}` };
  } catch (error) {
    if (!(error instanceof SharedgraphError)) throw error;
    const { code } = error;
    return { url, commit: null, problem: code, line: `store: cannot be read (${code})` };
  }
}

export const status: Command = {
  name: 'status',
  usage: 'status',
  summary: 'Say which graph this project has and how old it is',
  options: {},
  positionals: [0, 0],
  async run(context) {
    const project = await requireProject(context);
    const { localGraph } = await import('../../sync/local.js');
    const local = await localGraph(project.id);
    const head = `project: ${project.id.key} at ${shortCommit(project.head)}`;
    const { line, ...store } = await published(project);
    if (!local) {
      return {
        data: { project: project.id, head: project.head, graph: null, store },
        lines: [head, 'graph: none here; run sharedgraph pull', line],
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
          : `${behind} commits behind`;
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
        `engine: ${meta.engine.id} ${meta.engine.version}, model ${meta.model}`,
        `size: ${meta.counts.nodes} nodes, ${meta.counts.edges} edges`,
        builtHere ? 'built here' : `fetched: ${fetchedAt}`,
        line,
      ],
      ...(outdated ? { exitCode: 3 as const } : {}),
    };
  },
};
