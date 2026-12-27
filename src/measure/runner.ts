import type { Executable } from '../core/executable.js';
import { run } from '../core/exec.js';
import { clean, redact } from '../core/text.js';
import type { Equipment } from './equip.js';
import type { Question, RunRecord } from './types.js';

const RUN_TIMEOUT_MS = 10 * 60 * 1000;
const PARENT_SESSION = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SSE_PORT',
  'CLAUDE_PROJECT_DIR',
  'CLAUDE_PLUGIN_ROOT',
  'CLAUDE_EFFORT',
];
const NAMES_FORMAT =
  ' Look only at production code, not tests. End your answer with one JSON array of bare function or method names on its own line, nothing after it.';
const PATHS_FORMAT =
  ' Look only at production code, not tests. End your answer with one JSON array of file paths relative to the repository root on its own line, nothing after it.';
const FILE_PATH = /[/\\]|\.[A-Za-z]{1,5}$/;

/** One run to make. */
export interface Job {
  /** The question. */
  question: Question;
  /** How the agent is equipped. */
  mode: RunRecord['mode'];
  /** Repetition, starting at 1. */
  repetition: number;
}

/**
 * Asks one question in a session with no personal settings, memory or plugins.
 *
 * @param claude - The Claude Code command.
 * @param job - The question and mode.
 * @param equipment - What the mode gives the agent.
 * @param limits - Model and spending limit of the run.
 * @returns What happened. A failure is recorded, never thrown.
 */
export async function runOnce(
  claude: Executable,
  job: Job,
  equipment: Equipment,
  limits: { model: string; maxUsd: number },
): Promise<RunRecord> {
  const { question, mode, repetition } = job;
  const format = question.expected.some((entry) => FILE_PATH.test(entry))
    ? PATHS_FORMAT
    : NAMES_FORMAT;
  const args = [
    ...claude.prefix,
    '-p',
    question.prompt + format,
    '--model',
    limits.model,
    '--output-format',
    'stream-json',
    '--verbose',
    '--setting-sources',
    '',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--max-budget-usd',
    limits.maxUsd.toFixed(4),
    '--disallowedTools',
    'Edit,Write,NotebookEdit,Agent,WebFetch,WebSearch',
    '--allowedTools',
    equipment.tools,
  ];
  if (equipment.system) args.push('--append-system-prompt', equipment.system);
  const record = {
    id: question.id,
    project: question.project,
    ...(question.type === undefined ? {} : { type: question.type }),
    heldOut: question.heldOut,
    mode,
    repetition,
  };
  const started = Date.now();
  try {
    const result = await run(claude.command, args, {
      cwd: equipment.cwd,
      env: {
        ...Object.fromEntries(PARENT_SESSION.map((name) => [name, undefined])),
        ...equipment.env,
      },
      timeoutMs: RUN_TIMEOUT_MS,
    });
    const ms = Date.now() - started;
    const stdout = result.stdout.toString('utf8');
    const roots = [equipment.cwd, question.project];
    return { ...record, ms, ...read(stdout, result.stderr, result.code, question.expected, roots) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ...record, ms: Date.now() - started, ok: false, error: short(reason) };
  }
}

/**
 * Compares the list at the end of an answer with the expected one. Expected file
 * paths are compared as paths; other entries as bare names.
 *
 * @param answer - Text of the answer.
 * @param expected - Names or paths it must hold.
 * @param roots - Folder of the project and other names it goes by, which a path
 * of the answer may start with.
 * @returns The entries given and their precision, recall and F1. An answer
 * without a list scores zero.
 */
export function score(
  answer: string,
  expected: string[],
  roots: string[] = [],
): { answer: string[]; precision: number; recall: number; f1: number } {
  const last = [...answer.matchAll(/\[[^[\]]*\]/g)].pop()?.[0];
  const asPaths = expected.some((entry) => FILE_PATH.test(entry));
  const normalize = asPaths ? (entry: string): string => path(entry, roots) : bare;
  let list: string[] = [];
  try {
    list = (JSON.parse(last ?? '[]') as unknown[]).map((entry) => normalize(String(entry)));
  } catch {
    list = [];
  }
  const wanted = new Set(expected.map(normalize));
  const given = [...new Set(list)];
  const hits = given.filter((entry) => wanted.has(entry)).length;
  const recall = hits / wanted.size;
  const precision = given.length ? hits / given.length : 0;
  const f1 = recall + precision ? (2 * recall * precision) / (recall + precision) : 0;
  return { answer: given, precision, recall, f1 };
}

function bare(name: string): string {
  return name
    .replace(/\(.*$/s, '')
    .split(/::|\.|->|\/|#/)
    .pop() as string;
}

function path(value: string, roots: string[]): string {
  const slashes = (text: string): string => text.trim().replace(/\\/g, '/');
  let found = slashes(value).replace(/:\d+(-\d+)?$/, '');
  for (const root of roots.map((entry) => slashes(entry).replace(/(?<!\/)\/+$/, ''))) {
    for (const prefix of [root, root.split('/').pop() as string]) {
      if (prefix && found.toLowerCase().startsWith(`${prefix.toLowerCase()}/`)) {
        found = found.slice(prefix.length + 1);
      }
    }
  }
  return found.replace(/^(\.\/)+/, '');
}

interface Event {
  type?: string;
  message?: { content?: { type?: string; id?: string; name?: string }[] };
  result?: unknown;
  subtype?: unknown;
  is_error?: unknown;
  num_turns?: number;
  total_cost_usd?: number;
  permission_denials?: unknown[];
  usage?: Record<string, number | undefined>;
}

function read(
  stdout: string,
  stderr: string,
  code: number,
  expected: string[],
  roots: string[],
): Omit<RunRecord, 'id' | 'project' | 'mode' | 'repetition' | 'heldOut' | 'ms'> {
  const calls = new Map<string, string>();
  let output: Event | null = null;
  for (const line of stdout.split('\n')) {
    let event: Event;
    try {
      event = JSON.parse(line) as Event;
    } catch {
      continue;
    }
    if (event?.type === 'result') output = event;
    if (event?.type !== 'assistant') continue;
    for (const block of event.message?.content ?? []) {
      if (block.type === 'tool_use') calls.set(block.id ?? String(calls.size), block.name ?? '?');
    }
  }
  if (!output) return { ok: false, error: short(`exit ${code}: ${stderr || stdout}`) };
  const usage = output.usage ?? {};
  const tools: Record<string, number> = {};
  for (const name of calls.values()) tools[name] = (tools[name] ?? 0) + 1;
  const used = {
    inputTokens: usage['input_tokens'] ?? 0,
    cacheReadTokens: usage['cache_read_input_tokens'] ?? 0,
    cacheCreationTokens: usage['cache_creation_input_tokens'] ?? 0,
    outputTokens: usage['output_tokens'] ?? 0,
    turns: output.num_turns ?? 0,
    toolCalls: calls.size,
    tools,
    denied: output.permission_denials?.length ?? 0,
    costUsd: output.total_cost_usd ?? 0,
  };
  if (code !== 0 || output.is_error === true || typeof output.result !== 'string') {
    const reason = typeof output.subtype === 'string' ? output.subtype : stderr;
    return { ok: false, error: short(`exit ${code}: ${reason}`), ...used };
  }
  return { ok: true, ...used, ...score(output.result, expected, roots) };
}

function short(reason: string): string {
  return redact(clean(reason.trim())).slice(0, 300);
}
