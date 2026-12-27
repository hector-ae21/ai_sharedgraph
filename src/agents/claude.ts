import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SharedgraphError } from '../core/errors.js';
import { run } from '../core/exec.js';
import { home, PRIVATE_FOLDER } from '../core/paths.js';
import { clean, redact } from '../core/text.js';
import type { AgentTarget } from '../types/index.js';
import { findExecutable } from '../core/executable.js';
import type { Executable } from '../core/executable.js';

const MARKETPLACE = 'sharedgraph';
const SOURCE = 'hector-ae21/sharedgraph';
const PLUGIN = 'sharedgraph@sharedgraph';
const TIMEOUT_MS = 120_000;
const ADDED = 'claude-marketplace';

/**
 * Claude Code, where Sharedgraph is installed as a plugin of this repository's
 * marketplace.
 *
 * @returns The target.
 */
export function claudeCode(): AgentTarget {
  return {
    id: 'claude-code',
    async detect() {
      return findExecutable('claude') !== null;
    },
    async install({ dryRun }) {
      const claude = findExecutable('claude');
      if (!claude) return [];
      const steps: { line: string; args: string[] }[] = [];
      const registered = await marketplace(claude);
      if (registered && !isOurs(registered)) {
        throw new SharedgraphError(
          'agent.failed',
          `The plugin marketplace ${MARKETPLACE} of Claude Code is ${origin(registered)}, not ${SOURCE}.`,
          {
            hint: `Remove it with claude plugin marketplace remove ${MARKETPLACE} and run setup again.`,
          },
        );
      }
      if (!registered) {
        steps.push({
          line: `Add the plugin marketplace ${SOURCE}`,
          args: ['plugin', 'marketplace', 'add', SOURCE],
        });
      }
      if (!(await listed(claude, ['plugin', 'list'], 'id', PLUGIN))) {
        steps.push({ line: `Install the plugin ${PLUGIN}`, args: ['plugin', 'install', PLUGIN] });
      }
      const changes = await apply(claude, steps, dryRun);
      if (!registered && !dryRun) await noteAdded();
      return changes;
    },
    async uninstall({ dryRun }) {
      const claude = findExecutable('claude');
      if (!claude) return [];
      const steps: { line: string; args: string[] }[] = [];
      if (await listed(claude, ['plugin', 'list'], 'id', PLUGIN)) {
        steps.push({
          line: `Uninstall the plugin ${PLUGIN}`,
          args: ['plugin', 'uninstall', PLUGIN],
        });
      }
      const registered = await marketplace(claude);
      const added = registered && isOurs(registered) && (await wasAdded());
      if (added) {
        steps.push({
          line: `Remove the plugin marketplace ${MARKETPLACE}`,
          args: ['plugin', 'marketplace', 'remove', MARKETPLACE],
        });
      }
      const changes = await apply(claude, steps, dryRun);
      if (added && !dryRun) await rm(join(home(), ADDED), { force: true });
      return changes;
    },
  };
}

async function noteAdded(): Promise<void> {
  await mkdir(home(), PRIVATE_FOLDER);
  await writeFile(join(home(), ADDED), `${SOURCE}\n`);
}

async function wasAdded(): Promise<boolean> {
  return (await readFile(join(home(), ADDED), 'utf8').catch(() => '')).trim() === SOURCE;
}

async function marketplace(claude: Executable): Promise<Record<string, unknown> | undefined> {
  const entries = await list(claude, ['plugin', 'marketplace', 'list']);
  return entries.find((entry) => entry['name'] === MARKETPLACE);
}

function origin(entry: Record<string, unknown>): string {
  const from = entry['repo'] ?? entry['url'] ?? entry['path'] ?? entry['source'];
  return typeof from === 'string' ? clean(from) : 'of an unknown source';
}

function isOurs(entry: Record<string, unknown>): boolean {
  const url = /^(?:https:\/\/github\.com\/|git@github\.com:)(.+?)(?:\.git)?$/i.exec(
    String(entry['url'] ?? ''),
  )?.[1];
  const repository = entry['source'] === 'github' ? entry['repo'] : url;
  return typeof repository === 'string' && repository.toLowerCase() === SOURCE;
}

async function apply(
  claude: Executable,
  steps: { line: string; args: string[] }[],
  dryRun: boolean,
): Promise<string[]> {
  if (!dryRun) {
    for (const step of steps) await invoke(claude, step.args);
  }
  return steps.map((step) => step.line);
}

async function listed(
  claude: Executable,
  args: string[],
  property: string,
  value: string,
): Promise<boolean> {
  return (await list(claude, args)).some((entry) => entry[property] === value);
}

async function list(claude: Executable, args: string[]): Promise<Record<string, unknown>[]> {
  const output = await invoke(claude, [...args, '--json']);
  try {
    const entries: unknown = JSON.parse(output);
    if (!Array.isArray(entries)) throw new TypeError('not a list');
    return entries as Record<string, unknown>[];
  } catch (error) {
    throw failure(args, 'its answer is not a JSON list', error);
  }
}

async function invoke(claude: Executable, args: string[]): Promise<string> {
  const result = await run(claude.command, [...claude.prefix, ...args], {
    timeoutMs: TIMEOUT_MS,
  });
  if (result.code !== 0) {
    throw failure(args, redact(clean(result.stderr.trim())).slice(0, 500));
  }
  return result.stdout.toString('utf8');
}

function failure(args: string[], reason: string, cause?: unknown): SharedgraphError {
  return new SharedgraphError('agent.failed', `claude ${args.join(' ')} failed: ${reason}`, {
    hint: 'Check that Claude Code is up to date and run the command by hand.',
    cause,
  });
}
