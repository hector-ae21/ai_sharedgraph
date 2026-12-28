import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SharedgraphError } from '../core/errors.js';
import { run } from '../core/exec.js';
import { home, PRIVATE_FOLDER } from '../core/paths.js';
import { clean, redact } from '../core/text.js';
import type { AgentTarget } from '../types/index.js';
import { findExecutable } from '../core/executable.js';
import type { Executable } from '../core/executable.js';

const MARKETPLACE = 'sharedgraph';
const SOURCE = 'hector-ae21/ai_sharedgraph';
const PLUGIN = 'sharedgraph@sharedgraph';
const TIMEOUT_MS = 120_000;
const INSTALLED = 'claude-setup.json';

type Part = 'marketplace' | 'plugin';

interface Step {
  line: string;
  args: string[];
  part: Part;
}

/**
 * Claude Code, where Sharedgraph is installed as a plugin of this repository's
 * marketplace.
 *
 * @returns The target.
 */
export function claudeCode(): AgentTarget {
  return {
    id: 'claude-code',
    name: 'claude',
    async detect() {
      return findExecutable('claude') !== null;
    },
    async install({ dryRun }) {
      const claude = findExecutable('claude');
      if (!claude) return [];
      const steps: Step[] = [];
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
          part: 'marketplace',
          line: `Add the plugin marketplace ${SOURCE}`,
          args: ['plugin', 'marketplace', 'add', SOURCE],
        });
      }
      if (!(await listed(claude, ['plugin', 'list'], 'id', PLUGIN))) {
        const args = ['plugin', 'install', PLUGIN];
        steps.push({ part: 'plugin', line: `Install the plugin ${PLUGIN}`, args });
      }
      return apply(claude, steps, dryRun, true);
    },
    async uninstall({ dryRun }) {
      const claude = findExecutable('claude');
      if (!claude) return { changes: [], left: [] };
      const mine = await installedBySetup();
      const steps: Step[] = [];
      const left: string[] = [];
      const leave = (what: string, why: string, args: string[]): void => {
        left.push(`Left ${what}: ${why}. To remove it: claude ${args.join(' ')}`);
      };
      const plugin = await listed(claude, ['plugin', 'list'], 'id', PLUGIN);
      if (plugin) {
        const args = ['plugin', 'uninstall', PLUGIN];
        if (mine.has('plugin')) {
          steps.push({ part: 'plugin', line: `Uninstall the plugin ${PLUGIN}`, args });
        } else leave(`the plugin ${PLUGIN}`, 'setup did not install it', args);
      }
      const registered = await marketplace(claude);
      if (registered) {
        const what = `the plugin marketplace ${MARKETPLACE}`;
        const args = ['plugin', 'marketplace', 'remove', MARKETPLACE];
        if (!isOurs(registered) || !mine.has('marketplace')) {
          leave(what, 'setup did not add it', args);
        } else if (plugin && !mine.has('plugin')) {
          leave(what, 'removing it would remove the plugin', args);
        } else {
          steps.push({ part: 'marketplace', line: `Remove ${what.slice(4)}`, args });
        }
      }
      return { changes: await apply(claude, steps, dryRun, false), left };
    },
  };
}

/** The parts that setup installed and that are still noted. */
async function installedBySetup(): Promise<Set<Part>> {
  try {
    const noted: unknown = JSON.parse(await readFile(join(home(), INSTALLED), 'utf8'));
    return new Set(Array.isArray(noted) ? (noted as Part[]) : []);
  } catch {
    return new Set();
  }
}

async function note(part: Part, installed: boolean): Promise<void> {
  const parts = await installedBySetup();
  if (installed) parts.add(part);
  else parts.delete(part);
  await mkdir(home(), PRIVATE_FOLDER);
  await writeFile(join(home(), INSTALLED), `${JSON.stringify([...parts])}\n`);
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
  steps: Step[],
  dryRun: boolean,
  installing: boolean,
): Promise<string[]> {
  if (!dryRun) {
    for (const step of steps) {
      await invoke(claude, step.args);
      await note(step.part, installing);
    }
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
