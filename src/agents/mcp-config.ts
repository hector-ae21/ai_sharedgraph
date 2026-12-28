import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { SharedgraphError } from '../core/errors.js';
import { findExecutable } from '../core/executable.js';
import { PRIVATE_FOLDER, home } from '../core/paths.js';
import { keepPrivate } from '../core/private.js';
import { clean } from '../core/text.js';
import type { AgentTarget, McpAgent, McpRecord } from '../types/index.js';
import { addMember, parseJsonc, removeMember } from './jsonc.js';
import { definitions } from './toml.js';

const RECORDS = 'agents-setup.json';
const BACKUPS = 'backups';
const SERVER = 'sharedgraph';
const SERVERS = 'mcpServers';
const TABLE = 'mcp_servers';

/** A folder named by a variable, or one in the home folder of the user. */
function configured(variable: string, folder: string): () => string {
  return () => process.env[variable] || join(homedir(), folder);
}

/** The agents that take an MCP server in their user configuration. */
export const MCP_AGENTS: readonly McpAgent[] = [
  {
    name: 'codex',
    program: 'codex',
    folder: configured('CODEX_HOME', '.codex'),
    file: 'config.toml',
    format: 'toml',
    entry: (command, args) => ({ command, args }),
  },
  {
    name: 'cursor',
    program: 'cursor',
    folder: () => join(homedir(), '.cursor'),
    file: 'mcp.json',
    format: 'json',
    entry: (command, args) => ({ type: 'stdio', command, args }),
  },
  {
    name: 'gemini',
    program: 'gemini',
    folder: () => join(process.env.GEMINI_CLI_HOME || homedir(), '.gemini'),
    file: 'settings.json',
    format: 'json',
    entry: (command, args) => ({ command, args }),
  },
  {
    name: 'copilot',
    program: 'copilot',
    folder: configured('COPILOT_HOME', '.copilot'),
    file: 'mcp-config.json',
    format: 'json',
    entry: (command, args) => ({ type: 'local', command, args, tools: ['*'] }),
  },
];

/** A change of one file, worked out before anything is written. */
interface Change {
  /** New content, or `null` to remove the file. */
  content: string | null;
  /** What the change does. */
  line: string;
}

/**
 * The entry that starts this installation of Sharedgraph, with the absolute paths
 * of Node.js and of the command, so that it does not depend on `PATH`.
 *
 * @param agent - The agent.
 * @returns The entry.
 */
export function serverEntry(agent: McpAgent): Record<string, unknown> {
  const script = fileURLToPath(new URL('../../bin/sharedgraph.js', import.meta.url));
  return agent.entry(process.execPath, [script, 'mcp']);
}

/**
 * An agent that reaches Sharedgraph through its MCP server. Only its user
 * configuration is changed: what is added is noted, the rest of the file stays
 * as it is, and a copy of the file is kept in the Sharedgraph home folder.
 *
 * @param agent - Where the agent keeps its servers.
 * @returns The target.
 */
export function mcpTarget(agent: McpAgent): AgentTarget {
  return {
    id: agent.name,
    name: agent.name,
    async detect() {
      const folder = await stat(agent.folder()).catch(() => null);
      return Boolean(folder?.isDirectory()) || findExecutable(agent.program) !== null;
    },
    async install({ dryRun }) {
      const path = join(agent.folder(), agent.file);
      const file = await realpath(path).catch(async () => {
        const folder = await realpath(agent.folder()).catch(() => agent.folder());
        return join(folder, agent.file);
      });
      const before = await content(file);
      const records = await readRecords();
      const noted = records.find((record) => record.agent === agent.name && record.file === file);
      const entry = serverEntry(agent);
      const planned = readable(file, () =>
        agent.format === 'json'
          ? addJson(file, before, entry, noted)
          : addToml(file, before, entry, noted),
      );
      if (!planned) return [];
      const made = !(await stat(dirname(file)).catch(() => null));
      const record: McpRecord = {
        ...planned.record,
        agent: agent.name,
        file,
        entry,
        createdFile: noted?.createdFile ?? before === null,
        createdFolder: noted?.createdFolder ?? made,
      };
      if (!dryRun) {
        await writeRecords([...records.filter((other) => other !== noted), record]);
        await write(agent, file, before, planned.content);
      }
      return [`${noted ? 'Update' : 'Add'} the MCP server ${SERVER} in ${clean(file)}`];
    },
    async uninstall({ dryRun }) {
      const changes: string[] = [];
      const left: string[] = [];
      let records = await readRecords();
      for (const record of records.filter(({ agent: name }) => name === agent.name)) {
        const before = await content(record.file);
        const planned = before === null ? null : removal(agent, before, record);
        if (planned === 'edited') {
          left.push(
            `Left the MCP server ${SERVER} in ${clean(record.file)}: it was changed after setup. Remove it by hand.`,
          );
          continue;
        }
        if (planned) changes.push(planned.line);
        if (dryRun) continue;
        if (planned) await write(agent, record.file, before, planned.content);
        if (planned?.content === null && record.createdFolder) {
          await rmdir(dirname(record.file)).catch(() => {});
        }
        records = records.filter((other) => other !== record);
        await writeRecords(records);
      }
      return { changes, left };
    },
  };
}

function conflict(file: string, reason: string): SharedgraphError {
  return new SharedgraphError('agent.failed', `${clean(file)} ${reason}; it was not changed.`, {
    hint: 'Change the file by hand and run sharedgraph setup again.',
  });
}

/** What a task reads from a configuration, or the failure for one that cannot be read. */
function readable<T>(file: string, task: () => T): T {
  try {
    return task();
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw conflict(file, 'cannot be read');
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The document and its server object. A BOM is left out of the text. */
function servers(text: string) {
  const root = parseJsonc(text);
  const container = root.members.find(({ key }) => key === SERVERS)?.node;
  const server = container?.members.find(({ key }) => key === SERVER)?.node;
  return { root, container, server };
}

type Planned = { content: string; record: Pick<McpRecord, 'added' | 'createdContainer' | 'blank'> };

function addJson(
  file: string,
  before: string | null,
  entry: Record<string, unknown>,
  noted: McpRecord | undefined,
): Planned | null {
  const mark = before?.startsWith('\ufeff') ? '\ufeff' : '';
  const written = before?.slice(mark.length) ?? '';
  const blank = before !== null && !written.trim() ? { blank: written } : {};
  let text = written.trim() ? written : '{}\n';
  let { root, container, server } = servers(text);
  if (!isObject(root.value) || (container && !isObject(container.value))) {
    throw conflict(file, `has no place for ${SERVERS}`);
  }
  if (server) {
    if (isDeepStrictEqual(server.value, entry)) return null;
    if (!noted) throw conflict(file, `already has another MCP server named ${SERVER}`);
    if (!isDeepStrictEqual(server.value, noted.entry)) return null;
    text = removeJson(text, noted) ?? '{}\n';
    ({ root, container } = servers(text));
  }
  const edit = container
    ? addMember(text, container, SERVER, entry)
    : addMember(text, root, SERVERS, { [SERVER]: entry });
  return {
    content: mark + edit.text,
    record: { added: edit.added, createdContainer: !container, ...blank },
  };
}

/** A document without the entry that setup wrote, as close to the one before it as possible. */
function removeJson(text: string, record: McpRecord): string | null {
  const { root, container } = servers(text);
  if (!container) return text;
  const expected = structuredClone(root.value) as Record<string, Record<string, unknown>>;
  delete expected[SERVERS]?.[SERVER];
  const emptied = record.createdContainer && container.members.length === 1;
  if (emptied) delete expected[SERVERS];
  const exact = text.replace(record.added, () => '');
  if (exact !== text && holds(exact, expected)) return exact;
  return emptied ? removeMember(text, root, SERVERS) : removeMember(text, container, SERVER);
}

/** Whether a text is still a document, with this value. */
function holds(text: string, value: unknown): boolean {
  try {
    return isDeepStrictEqual(parseJsonc(text).value, value);
  } catch {
    return false;
  }
}

/** Whether a document defines the server, or something that keeps it from being appended. */
function tomlState(text: string): 'absent' | 'present' | 'closed' {
  let state: 'absent' | 'closed' = 'absent';
  for (const { path, header } of definitions(text)) {
    if (path[0] !== TABLE) continue;
    if (path[1] === SERVER) return 'present';
    if (path.length === 1 && (!header || text.includes(`[[${TABLE}]]`))) state = 'closed';
  }
  return state;
}

/**
 * A document without the block that setup appended, or `null` when the block or
 * what follows it was changed, so that removing it would change something else.
 */
function withoutBlock(text: string, added: string): string | null {
  const at = text.indexOf(added);
  if (at < 0) return null;
  const rest = text.slice(at + added.length);
  const next = definitions(rest)[0];
  const left = text.slice(0, at) + rest;
  return (next && !next.header) || tomlState(left) === 'present' ? null : left;
}

function addToml(
  file: string,
  before: string | null,
  entry: Record<string, unknown>,
  noted: McpRecord | undefined,
): Planned | null {
  let text = before ?? '';
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const values = Object.entries(entry).map(([key, value]) =>
    Array.isArray(value)
      ? `${key} = [${value.map((item) => JSON.stringify(item)).join(', ')}]`
      : `${key} = ${JSON.stringify(value)}`,
  );
  const block = ['# Added by sharedgraph setup.', `[${TABLE}.${SERVER}]`, ...values, ''].join(eol);
  let state = tomlState(text);
  if (state === 'present') {
    if (!noted) throw conflict(file, `already has another MCP server named ${SERVER}`);
    if (isDeepStrictEqual(noted.entry, entry)) return null;
    const without = withoutBlock(text, noted.added);
    if (without === null) return null;
    text = without;
    state = tomlState(text);
  }
  if (state === 'closed')
    throw conflict(file, `defines ${TABLE} in a form that cannot be added to`);
  const gap = text ? (text.endsWith('\n') ? eol : eol + eol) : '';
  const added = gap + block;
  return { content: text + added, record: { added, createdContainer: false } };
}

/** How to take out what setup added: nothing to do, a change, or an entry to leave. */
function removal(agent: McpAgent, before: string, record: McpRecord): Change | 'edited' | null {
  const line = `Remove the MCP server ${SERVER} from ${clean(record.file)}`;
  const done = (text: string, empty: string): Change => ({
    line,
    content: text === empty && record.createdFile ? null : text,
  });
  return readable(record.file, () => {
    if (agent.format === 'toml') {
      if (tomlState(before) !== 'present') return null;
      const text = withoutBlock(before, record.added);
      return text === null ? 'edited' : done(text, '');
    }
    const mark = before.startsWith('\ufeff') ? '\ufeff' : '';
    const written = before.slice(mark.length);
    const { server } = servers(written);
    if (!server) return null;
    if (!isDeepStrictEqual(server.value, record.entry)) return 'edited';
    const text = removeJson(written, record) as string;
    if (record.blank !== undefined && text === '{}\n')
      return { line, content: mark + record.blank };
    return done(mark + text, '{}\n');
  });
}

async function content(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Keeps a copy of a file and replaces or removes it, keeping its permissions. */
async function write(
  agent: McpAgent,
  file: string,
  before: string | null,
  after: string | null,
): Promise<void> {
  if (before !== null) {
    const folder = join(home(), BACKUPS);
    await mkdir(folder, PRIVATE_FOLDER);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const name = `${agent.name}-${stamp}-${randomUUID().slice(0, 8)}-${basename(file)}`;
    await writeFile(join(folder, name), before, { mode: 0o600 });
  }
  if (after === null) return rm(file, { force: true });
  const mode = (await stat(file).catch(() => null))?.mode ?? 0o600;
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, after, { mode: mode & 0o777 });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function readRecords(): Promise<McpRecord[]> {
  const text = await content(join(home(), RECORDS));
  if (text === null) return [];
  try {
    const records: unknown = JSON.parse(text);
    if (Array.isArray(records)) return records as McpRecord[];
  } catch {
    throw damaged();
  }
  throw damaged();
}

function damaged(): SharedgraphError {
  return new SharedgraphError('config.invalid', `${join(home(), RECORDS)} cannot be read.`);
}

async function writeRecords(records: McpRecord[]): Promise<void> {
  await keepPrivate({ create: true });
  const file = join(home(), RECORDS);
  const temporary = `${file}.${randomUUID()}`;
  try {
    await writeFile(temporary, `${JSON.stringify(records, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}
