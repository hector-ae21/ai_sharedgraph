import { SharedgraphError } from '../core/errors.js';
import { run } from '../core/exec.js';
import { clean, redact } from '../core/text.js';
import type { AgentTarget } from '../types/index.js';
import { findExecutable } from './executable.js';
import type { Executable } from './executable.js';

const MARKETPLACE = 'sharedgraph';
const SOURCE = 'hector-ae21/sharedgraph';
const PLUGIN = 'sharedgraph@sharedgraph';
const TIMEOUT_MS = 120_000;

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
      if (!(await listed(claude, ['plugin', 'marketplace', 'list'], 'name', MARKETPLACE))) {
        steps.push({
          line: `Add the plugin marketplace ${SOURCE}`,
          args: ['plugin', 'marketplace', 'add', SOURCE],
        });
      }
      if (!(await listed(claude, ['plugin', 'list'], 'id', PLUGIN))) {
        steps.push({ line: `Install the plugin ${PLUGIN}`, args: ['plugin', 'install', PLUGIN] });
      }
      return apply(claude, steps, dryRun);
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
      if (await listed(claude, ['plugin', 'marketplace', 'list'], 'name', MARKETPLACE)) {
        steps.push({
          line: `Remove the plugin marketplace ${MARKETPLACE}`,
          args: ['plugin', 'marketplace', 'remove', MARKETPLACE],
        });
      }
      return apply(claude, steps, dryRun);
    },
  };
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
  const output = await invoke(claude, [...args, '--json']);
  try {
    const entries = JSON.parse(output) as Record<string, unknown>[];
    return entries.some((entry) => entry[property] === value);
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
