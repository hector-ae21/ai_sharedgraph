import { randomBytes } from 'node:crypto';
import { cp, lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { SharedgraphError } from '../core/errors.js';
import { run, withoutSecrets } from '../core/exec.js';
import { PRIVATE_FOLDER, home } from '../core/paths.js';
import { clean } from '../core/text.js';
import type {
  BuildRequest,
  BuildResult,
  Engine,
  EngineJob,
  GraphEdge,
  GraphNode,
  RunResult,
} from '../types/index.js';
import { engineFailed, prepareBuild } from './common.js';

const ID = 'codebase-memory-mcp';
const VERSION = '0.13.0';
const BUILD_TIMEOUT_MS = 30 * 60 * 1000;
const SHORT_TIMEOUT_MS = 60_000;
const INSTALL_HINT = `Install ${ID} ${VERSION}, or set engines.${ID} in config.yml.`;
const BUSY_HINT = `Close the sessions that run ${ID}, such as those of a coding agent, and try again.`;
const RELATIONS: Readonly<Record<string, string>> = {
  CALLS: 'calls',
  DEFINES_METHOD: 'method',
  INHERITS: 'inherits',
  IMPLEMENTS: 'implements',
  IMPORTS: 'imports',
};
const LISTED = new Set([
  'File',
  'Function',
  'Method',
  'Class',
  'Struct',
  'Interface',
  'Type',
  'Enum',
  'Trait',
]);
const ARCHIVE = 'codebase-memory-mcp-linux-amd64-portable.tar.gz';
const SHA256 = '1d5faa15a19db9237fc5ccba5820f9c8c097b9e5001e28e99df7af98614c7681';
const DOWNLOAD = [
  'archive="$(mktemp)"',
  `curl -fsSL -o "$archive" https://github.com/DeusData/${ID}/releases/download/v${VERSION}/${ARCHIVE}`,
  `echo "${SHA256}  $archive" | sha256sum -c -`,
  `mkdir -p "$HOME/${ID}"`,
  `tar -xzf "$archive" -C "$HOME/${ID}"`,
];

/** How a scheduled job installs codebase-memory-mcp: a release archive with its checksum. */
export const CODEBASE_MEMORY_JOB: EngineJob = {
  workflow: [...DOWNLOAD, `echo "$HOME/${ID}" >> "$GITHUB_PATH"`],
  pipeline: [...DOWNLOAD, `export PATH="$HOME/${ID}:$PATH"`],
};

/** A row of the table `nodes` of an index. */
interface NodeRow {
  id: number;
  label: string;
  name: string;
  qualified_name: string;
  file_path: string;
  start_line: number;
}

/** A row of the table `edges` of an index. */
interface EdgeRow {
  source_id: number;
  target_id: number;
  type: string;
  properties: string;
}

/**
 * The codebase-memory-mcp engine. It indexes a copy of the sources and reads the
 * index from a cache in the Sharedgraph home folder, so the cache and settings of
 * other sessions are not used. It uses no model.
 *
 * The index is read as the SQLite file of the supported version: the query
 * command of the engine stops at 100,000 rows.
 *
 * @param options - `command` replaces the `codebase-memory-mcp` found on `PATH`;
 * `exec` replaces the process runner.
 * @returns The engine.
 */
export function createCodebaseMemoryEngine(
  options: { command?: string; exec?: typeof run } = {},
): Engine {
  const exec = options.exec ?? run;
  const configured = options.command;
  const command =
    configured === undefined ? ID : /[\\/]/.test(configured) ? resolve(configured) : configured;

  const detect = async (): Promise<{ command: string; version: string } | null> => {
    try {
      const result = await exec(command, ['--version'], {
        env: environment(),
        timeoutMs: SHORT_TIMEOUT_MS,
      });
      const version = /\b(\d+\.\d+\.\d+(?:-[\w.]+)?)/.exec(result.stdout.toString('utf8'))?.[1];
      return result.code === 0 && version ? { command, version } : null;
    } catch {
      return null;
    }
  };

  const supported = (version: string): boolean => version === VERSION;

  const invoke = async (args: string[], timeoutMs: number): Promise<RunResult> => {
    let result: RunResult;
    try {
      result = await exec(command, args, { env: environment(), timeoutMs });
    } catch (error) {
      throw engineFailed(ID, error instanceof Error ? error.message : String(error));
    }
    if (result.code === 0) return result;
    const detail = `${result.stdout.toString('utf8')}\n${result.stderr}`;
    const busy = /different cache directory|active account daemon/i.test(detail);
    throw engineFailed(ID, detail, busy ? BUSY_HINT : undefined);
  };

  const build = async (request: BuildRequest): Promise<BuildResult> => {
    if (request.model !== 'none') {
      throw new SharedgraphError(
        'model.denied',
        `The model policy "${clean(String(request.model))}" is not supported by ${ID}.`,
        { hint: 'Set the model of this project to none.' },
      );
    }
    const { source, output } = await prepareBuild(
      { id: ID, detect, supported },
      request,
      INSTALL_HINT,
    );
    const cache = cacheFolder();
    await mkdir(cache, PRIVATE_FOLDER);
    const staged = join(output, 'src');
    let project = `sharedgraph-${randomBytes(6).toString('hex')}`;
    try {
      await stage(source, staged, request.exclude);
      await invoke(['config', 'set', 'ui_enabled', 'false'], SHORT_TIMEOUT_MS);
      const indexed = await invoke(
        [
          'cli',
          '--quiet',
          'index_repository',
          '--repo-path',
          staged,
          '--mode',
          'full',
          '--name',
          project,
        ],
        BUILD_TIMEOUT_MS,
      );
      project = indexedProject(indexed.stdout.toString('utf8'));
      const graph = await readIndex(join(cache, `${project}.db`), project);
      const graphFile = join(output, 'graph.json');
      await writeFile(graphFile, JSON.stringify(graph));
      return { graphFile, counts: { nodes: graph.nodes.length, edges: graph.links.length } };
    } finally {
      await discard(project);
      await rm(staged, { recursive: true, force: true });
    }
  };

  /** Removes an index and its logs from the cache. What cannot be removed stays. */
  const discard = async (project: string): Promise<void> => {
    await invoke(
      ['cli', '--quiet', 'delete_project', '--project', project],
      SHORT_TIMEOUT_MS,
    ).catch(() => {});
    const logs = join(cacheFolder(), 'logs');
    for (const name of await readdir(logs).catch(() => [])) {
      if (name.startsWith(`${project}-`)) await rm(join(logs, name), { force: true });
    }
  };

  return { id: ID, detect, supported, build };
}

function cacheFolder(): string {
  return join(home(), 'codebase-memory');
}

/**
 * Variables for the engine: the secrets of a job are removed, and its own are
 * replaced, so that only the private cache is used.
 */
function environment(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = withoutSecrets();
  for (const name of Object.keys(process.env)) {
    if (/^CBM_/i.test(name)) env[name] = undefined;
  }
  env.CBM_CACHE_DIR = cacheFolder();
  return env;
}

/**
 * Copies the sources without what would change which committed files are read:
 * the engine always honors `.gitignore`, and imports an index committed under
 * `.codebase-memory`. Exclude patterns are added to the `.cbmignore` of the copy.
 */
async function stage(source: string, target: string, exclude: string[]): Promise<void> {
  const artifact = join(source, '.codebase-memory');
  await cp(source, target, {
    recursive: true,
    filter: async (path) =>
      basename(path) !== '.gitignore' && path !== artifact && !(await lstat(path)).isSymbolicLink(),
  });
  const file = join(target, '.cbmignore');
  const own = await readFile(file, 'utf8').catch(() => '');
  if (exclude.length) await writeFile(file, `${own}\n${exclude.join('\n')}\n`);
}

/** The name the engine gave the index it made. */
function indexedProject(output: string): string {
  let answer: { project?: unknown; status?: unknown } = {};
  try {
    answer = JSON.parse(output) as typeof answer;
  } catch {
    throw engineFailed(ID, output || 'it printed no result');
  }
  const { project, status } = answer;
  if (status !== 'indexed' || typeof project !== 'string' || !/^[\w-][\w.-]*$/.test(project)) {
    throw engineFailed(ID, output);
  }
  return project;
}

/**
 * The index as a graph, in an order that does not depend on how it was built.
 * A module stands for its file, and names starting with `<` are not files.
 */
async function readIndex(
  file: string,
  project: string,
): Promise<{ nodes: GraphNode[]; links: GraphEdge[] }> {
  const { DatabaseSync } = await import('node:sqlite');
  let rows: NodeRow[];
  let relations: EdgeRow[];
  try {
    const database = new DatabaseSync(file, { readOnly: true });
    try {
      rows = database
        .prepare(
          'SELECT id, label, name, qualified_name, file_path, start_line FROM nodes WHERE project = ?',
        )
        .all(project) as unknown as NodeRow[];
      relations = database
        .prepare('SELECT source_id, target_id, type, properties FROM edges WHERE project = ?')
        .all(project) as unknown as EdgeRow[];
    } finally {
      database.close();
    }
  } catch (error) {
    throw engineFailed(ID, `its index cannot be read: ${String(error)}`);
  }
  return toGraph(project, rows, relations);
}

function toGraph(
  project: string,
  rows: NodeRow[],
  relations: EdgeRow[],
): { nodes: GraphNode[]; links: GraphEdge[] } {
  const idOf = (row: NodeRow): string =>
    row.qualified_name.startsWith(`${project}.`)
      ? row.qualified_name.slice(project.length + 1)
      : row.qualified_name;
  const files = new Map(rows.filter((row) => row.label === 'File').map((r) => [r.file_path, r]));
  const byRow = new Map(
    rows.map((row) => [
      row.id,
      (row.label === 'Module' ? files.get(row.file_path) : undefined) ?? row,
    ]),
  );
  const links = new Map<string, GraphEdge & { line: number }>();
  const used = new Set<NodeRow>(
    rows.filter((row) => LISTED.has(row.label) && isFile(row.file_path)),
  );
  for (const edge of relations) {
    const relation = RELATIONS[edge.type];
    const from = byRow.get(edge.source_id);
    const to = byRow.get(edge.target_id);
    if (!relation || !from || !to) continue;
    used.add(from).add(to);
    const source = idOf(from);
    const target = idOf(to);
    const written = (JSON.parse(edge.properties) as { line?: unknown }).line;
    const line = typeof written === 'number' && written > 0 ? written : 0;
    const key = `${source}\0${relation}\0${target}`;
    const known = links.get(key);
    if (known && known.line <= line) continue;
    links.set(key, {
      source,
      target,
      relation,
      line,
      ...(isFile(from.file_path) ? { source_file: from.file_path } : {}),
      ...(line ? { source_location: `L${line}` } : {}),
    });
  }
  const nodes = [...used].map((row): GraphNode => {
    const { label, name } = row;
    return {
      id: idOf(row),
      label:
        label === 'Function'
          ? `${name}()`
          : label === 'Method'
            ? `.${name}()`
            : label === 'File'
              ? basename(row.file_path)
              : name,
      ...(isFile(row.file_path) ? { source_file: row.file_path } : {}),
      ...(row.start_line > 0 ? { source_location: `L${row.start_line}` } : {}),
      ...(label === 'Class' || label === 'Struct' ? { _callable_class: true } : {}),
    };
  });
  return {
    nodes: nodes.sort((a, b) => compare(a.id, b.id)),
    links: [...links.entries()]
      .sort(([a], [b]) => compare(a, b))
      .map(([, { line: _line, ...edge }]) => edge as GraphEdge),
  };
}

function isFile(path: string): boolean {
  return path !== '' && !path.startsWith('<') && path !== '{}';
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
