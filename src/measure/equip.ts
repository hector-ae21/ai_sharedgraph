import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { findExecutable } from '../agents/executable.js';
import { sessionStart, sessionText } from '../agents/session.js';
import { SharedgraphError } from '../core/errors.js';
import { safeSegment } from '../core/paths.js';
import { currentProject } from '../core/project.js';
import { getEngine } from '../engines/index.js';
import type { Engine, ProjectContext } from '../types/index.js';
import { checkout, pinnedGraph } from './pinned.js';
import type { GraphRecord, MeasureMode, Question } from './types.js';

const BASE_TOOLS = 'Read,Grep,Glob';

/** What an agent gets for a question besides its text. */
export interface Equipment {
  /** Folder the agent works in. */
  cwd: string;
  /** Text added to the system prompt. */
  system: string | null;
  /** Tools it may use. */
  tools: string;
  /** Variables set for the agent. */
  env: Record<string, string>;
}

/** Equipment, and the graph that had to be built for it. */
export interface Prepared {
  /** What the agent gets. */
  equipment: Equipment;
  /** Cost of the graph of a pinned project. */
  graph: GraphRecord | null;
}

/**
 * Prepares what a mode gives the agent for the project of a question.
 * `sharedgraph` is what a session is told by the plugin; `engine` points at the
 * commands of graphify. A pinned project is cloned, and its graph built, in the
 * cache of measurements; a folder is only read.
 *
 * @param mode - The mode.
 * @param question - A question about the project.
 * @param out - Folder of the measurement, where the graph is unpacked for the engine.
 * @param engine - Engine to use instead of the configured graphify.
 * @returns The equipment.
 * @throws {@link SharedgraphError} `graph.missing`, `engine.missing` or `usage.invalid`.
 */
export async function equip(
  mode: MeasureMode,
  question: Question,
  out: string,
  engine?: Engine,
): Promise<Prepared> {
  const where = question.pinned ? await checkout(question.project, question.pinned) : null;
  const cwd = where?.root ?? (question.folder as string);
  const env: Record<string, string> = where ? { SHAREDGRAPH_HOME: where.home } : {};
  const equipment: Equipment = { cwd, env, system: null, tools: BASE_TOOLS };
  if (mode === 'none') return { equipment, graph: null };
  if (mode === 'sharedgraph' && !findExecutable('sharedgraph')) {
    throw new SharedgraphError('usage.invalid', 'The sharedgraph command is not on PATH.', {
      hint: 'Install it, or leave the sharedgraph mode out.',
    });
  }

  let graph: GraphRecord | null = null;
  let found: { project: ProjectContext; dir: string; text: string } | null = null;
  if (where && question.pinned) {
    const chosen = engine ?? (await getEngine('graphify'));
    const built = await pinnedGraph(question.project, where, question.pinned.commit, chosen);
    graph = built.record;
    found = { project: built.project, dir: built.dir, text: sessionText(built.meta) };
  } else {
    const project = await currentProject(cwd);
    const { localGraph } = await import('../sync/local.js');
    const local = project && (await localGraph(project.id));
    if (project && local) {
      found = { project, dir: local.dir, text: await sessionStart(cwd, () => {}) };
    }
  }
  if (!found) {
    throw new SharedgraphError('graph.missing', `There is no graph for ${question.project}.`, {
      hint: 'Run sharedgraph pull in that project first.',
    });
  }
  if (mode === 'sharedgraph') {
    equipment.system = found.text;
    equipment.tools = `${BASE_TOOLS},Bash(sharedgraph:*)`;
    return { equipment, graph };
  }

  const installed = await (engine ?? (await getEngine('graphify'))).detect();
  if (!installed) throw new SharedgraphError('engine.missing', 'graphify was not found.');
  const graphs = join(out, 'graphs');
  await mkdir(graphs, { recursive: true });
  const file = join(graphs, `${safeSegment(found.project.id.key)}.json`);
  await writeFile(file, gunzipSync(await readFile(join(found.dir, 'graph.json.gz'))));
  const command = installed.command.replace(/\\/g, '/');
  const target = file.replace(/\\/g, '/');
  equipment.system =
    `A knowledge graph of this code is available. Query it with Bash before searching files: ` +
    `"${command}" explain "<name>" --graph "${target}" (a symbol and its neighbors), ` +
    `affected "<name>" --depth <n> --graph "${target}" (callers), ` +
    `path "<A>" "<B>" --graph "${target}", query "<question>" --graph "${target}". ` +
    `Read files only to check what the graph does not settle.`;
  equipment.tools = `${BASE_TOOLS},Bash("${command}":*),Bash(${command}:*)`;
  return { equipment, graph };
}
