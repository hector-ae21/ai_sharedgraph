import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { readUserConfig } from '../../core/config.js';
import { SharedgraphError } from '../../core/errors.js';
import { clean, redact } from '../../core/text.js';
import type {
  Command,
  CommandContext,
  GroupMember,
  OptionSpec,
  ProjectContext,
  ProjectEntry,
  QueryContext,
  Store,
} from '../../types/index.js';
import type { Selection } from '../../sync/select.js';
import type { Repository } from '../../query/repo.js';
import { usage } from '../args.js';
import { findEntry, findStore, notFoundHint, requireProject, requireStore } from '../shared.js';

/** Most results in a list when `--limit` is not given. */
export const DEFAULT_LIMIT = 30;
/** Furthest step `impact` follows when `--depth` is not given. */
export const DEFAULT_DEPTH = 5;

const WITHIN: OptionSpec = {
  type: 'string',
  value: '<folder>',
  help: 'Only follow calls to or from functions in this folder',
};

/** The folder of `--within` as the graph writes paths: from the project root, with `/`. */
async function withinFolder(context: CommandContext, root: string): Promise<string | undefined> {
  const given = context.args.values.get('within')?.[0];
  if (given === undefined) return undefined;
  const folder = await realpath(resolve(context.cwd, given)).catch(() => null);
  if (folder === null || !(await stat(folder)).isDirectory()) {
    throw usage(`--within: ${clean(given)} is not a folder.`);
  }
  const path = relative(await realpath(root), folder);
  if (path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) {
    throw usage(`--within: ${clean(given)} is outside the project.`);
  }
  return path === '' ? undefined : path.split(sep).join('/');
}

/**
 * The graph of a project: the copy held on this computer that `select` picks, or
 * the one pulled from its store, whose warnings are passed on. A held copy has to
 * meet the policy `require`. `hint` says what to do when there is none.
 */
async function heldGraph(
  context: CommandContext,
  id: ProjectContext['id'],
  from: () => Promise<Store | null>,
  select: () => Promise<Selection>,
): Promise<{
  found: (Pick<QueryContext, 'meta'> & { dir: string }) | null;
  hint: string;
  note?: string;
}> {
  const { assertTrusted } = await import('../../sync/local.js');
  let selected = await select();
  if (selected.graph) assertTrusted(selected.graph, id, await readUserConfig());
  let found: (Pick<QueryContext, 'meta'> & { dir: string }) | null = selected.graph;
  let hint = 'Build and publish one, or search the text of the project.';
  if (!found) {
    const store = await from();
    if (store) {
      const { pullGraph } = await import('../../sync/pull.js');
      const pulled = await pullGraph(id, { store });
      if (pulled?.warning) context.terminal.err(`warning: ${clean(pulled.warning)}`);
      if (pulled) selected = await select();
      found = selected.graph ?? pulled;
    } else {
      hint = await notFoundHint();
    }
  }
  return { found, hint, ...(selected.note ? { note: selected.note } : {}) };
}

/**
 * The graph of the project of a command, and its checkout, read at the same
 * time. The files that mention `name` are looked for meanwhile. The folder of
 * `--within` is checked first, so that a wrong one starts no work.
 */
async function queryContext(
  context: CommandContext,
  name?: string,
): Promise<{
  query: QueryContext;
  checkout: Promise<Repository>;
  within: string | undefined;
  note: string | undefined;
}> {
  const project = await requireProject(context);
  const within = await withinFolder(context, project.root);
  const { selectGraph } = await import('../../sync/select.js');
  const { found, hint, note } = await heldGraph(
    context,
    project.id,
    () => findStore(project),
    () => selectGraph(project),
  );
  if (!found) throw noGraph(project.id, hint);
  const [{ loadGraph }, { Repository }, { parseQuery }] = await Promise.all([
    import('../../query/graph.js'),
    import('../../query/repo.js'),
    import('../../query/symbols.js'),
  ]);
  const searched = name === undefined ? '' : parseQuery(name).name;
  const checkout = Repository.open(project.root, found.meta.commit, searched ? [searched] : []);
  checkout.catch(() => {});
  const graph = await loadGraph(found.dir);
  return { query: { graph, meta: found.meta, project }, checkout, within, note };
}

/** The branch of the graph, for the data of an answer that says which graph it is. */
function branchOf(meta: QueryContext['meta'], note?: string): { branch?: string } {
  return note ? { branch: meta.branch } : {};
}

/** The text of an answer, after the line that says which graph it comes from. */
function printed(text: string, note?: string): string[] {
  return [...(note ? [note] : []), ...text.split('\n')];
}

/** Counts a question that was answered. */
async function counted(command: string, query: QueryContext): Promise<void> {
  const { countUse } = await import('../../core/stats.js');
  await countUse(query.project.id, query.meta, command);
}

function noGraph(id: ProjectContext['id'], hint: string): SharedgraphError {
  return new SharedgraphError('graph.missing', `There is no graph for ${id.key}.`, { hint });
}

/** A whole number above zero given to an option, or its default. */
function whole(context: CommandContext, name: string, otherwise: number): number {
  const value = Number(context.args.values.get(name)?.[0] ?? otherwise);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw usage(`--${name} must be a whole number above zero.`);
  }
  return value;
}

/**
 * The graphs of the other projects of a group, fetched as that of the project
 * of the command is. One that is missing or refused says why.
 */
async function groupMembers(
  context: CommandContext,
  project: ProjectContext,
  group: string,
): Promise<GroupMember[]> {
  const store = await requireStore(project);
  const config = await store.readConfig();
  const listed = Object.hasOwn(config.groups ?? {}, group) ? config.groups?.[group] : undefined;
  if (!listed) {
    throw usage(`The store has no group ${clean(group)}.`, 'See sharedgraph group list.');
  }
  const own = findEntry(config, project.id)?.name;
  const [{ parseRemote }, { loadGraph }, { countUse }] = await Promise.all([
    import('../../core/project.js'),
    import('../../query/graph.js'),
    import('../../core/stats.js'),
  ]);
  const members: GroupMember[] = [];
  for (const name of listed.filter((member) => member !== own)) {
    try {
      const id = parseRemote((config.projects[name] as ProjectEntry).url);
      const { graphOfBranch } = await import('../../sync/select.js');
      const { found, note } = await heldGraph(
        context,
        id,
        async () => store,
        () => graphOfBranch(id, project.branch),
      );
      if (!found) throw noGraph(id, '');
      if (note) context.terminal.err(`${clean(name)}: ${note}`);
      members.push({ project: name, meta: found.meta, graph: await loadGraph(found.dir) });
      await countUse(id, found.meta);
    } catch (error) {
      if (!(error instanceof SharedgraphError)) throw error;
      const problem = { code: error.code, message: redact(clean(error.message)) };
      members.push({ project: name, problem });
    }
  }
  return members;
}

function calls(name: 'callers' | 'calls', summary: string): Command {
  return {
    name,
    usage: `${name} <name[@file]> [--deep] [--tests] [--limit <n>] [--within <folder>]`,
    summary,
    options: {
      deep: { type: 'boolean', help: 'Follow the calls further than one step' },
      tests: { type: 'boolean', help: 'Count calls in tests too' },
      limit: { type: 'string', value: '<n>', help: 'Most results to print (default: 30)' },
      within: WITHIN,
    },
    positionals: [1, 1],
    example: `sharedgraph ${name} parseConfig --deep`,
    async run(context) {
      const { args } = context;
      const limit = whole(context, 'limit', DEFAULT_LIMIT);
      const searched = name === 'callers' ? args.positionals[0] : undefined;
      const { query, checkout, within, note } = await queryContext(context, searched);
      const module = await import('../../query/calls.js');
      const options = {
        deep: args.flags.has('deep'),
        tests: args.flags.has('tests'),
        limit,
        ...(within ? { within } : {}),
      };
      const target = args.positionals[0] as string;
      const answer = await module[name](query, target, options, checkout);
      await counted(name, query);
      const { printAnswer } = await import('../../query/print.js');
      const graph = { ...answer.graph, ...branchOf(query.meta, note) };
      return { data: { ...answer, graph }, lines: printed(printAnswer(answer), note) };
    },
  };
}

export const callers = calls('callers', 'List who calls a function');

export const callees = calls('calls', 'List what a function calls');

export const impact: Command = {
  name: 'impact',
  usage: 'impact <name[@file]> [--group <name>] [--depth <n>] [--limit <n>] [--within <folder>]',
  summary: 'Show who is affected by changing a function or a type',
  options: {
    group: {
      type: 'string',
      value: '<name>',
      help: 'Also read the graphs of the other projects of a group',
    },
    depth: { type: 'string', value: '<n>', help: 'Furthest step to follow (default: 5)' },
    limit: { type: 'string', value: '<n>', help: 'Most results in each list (default: 30)' },
    within: WITHIN,
  },
  positionals: [1, 1],
  example: 'sharedgraph impact parseConfig --group web',
  async run(context) {
    const limit = whole(context, 'limit', DEFAULT_LIMIT);
    const depth = whole(context, 'depth', DEFAULT_DEPTH);
    const target = context.args.positionals[0] as string;
    const { query, checkout, within, note } = await queryContext(context, target);
    const name = context.args.values.get('group')?.[0];
    const group =
      name === undefined
        ? undefined
        : { name, members: await groupMembers(context, query.project, name) };
    const module = await import('../../query/impact.js');
    const options = { depth, limit, ...(within ? { within } : {}), ...(group ? { group } : {}) };
    const answer = await module.impact(query, target, options, checkout);
    await counted('impact', query);
    const { printAnswer } = await import('../../query/print.js');
    const graph = { ...answer.graph, ...branchOf(query.meta, note) };
    return { data: { ...answer, graph }, lines: printed(printAnswer(answer), note) };
  },
};

export const path: Command = {
  name: 'path',
  usage: 'path <from> <to> [--within <folder>]',
  summary: 'Show how one function reaches another',
  options: { within: WITHIN },
  positionals: [2, 2],
  example: 'sharedgraph path main parseConfig',
  async run(context) {
    const [from, to] = context.args.positionals as [string, string];
    const { query, checkout, within, note } = await queryContext(context);
    const { callPath } = await import('../../query/path.js');
    const answer = await callPath(query, from, to, checkout, within);
    await counted('path', query);
    const { printAnswer } = await import('../../query/print.js');
    const graph = { ...answer.graph, ...branchOf(query.meta, note) };
    return { data: { ...answer, graph }, lines: printed(printAnswer(answer), note) };
  },
};
