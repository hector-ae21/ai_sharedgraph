import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { exitCodeFor, SharedgraphError } from '../core/errors.js';
import { keepPrivate } from '../core/private.js';
import { withSnapshot } from '../core/snapshot.js';
import { clean, redact } from '../core/text.js';
import { packageVersion } from '../core/version.js';
import type { Command, ErrorCode, OptionSpec, Terminal } from '../types/index.js';
import { parseArgs, usage } from './args.js';
import { commands } from './commands/index.js';

const ISSUES = 'https://github.com/hector-ae21/ai_sharedgraph/issues';

const HINTS: Record<ErrorCode, string> = {
  'usage.invalid': 'Run sharedgraph --help.',
  'config.invalid': 'Fix the file and run the command again.',
  'project.unknown': 'Run it inside a Git repository with an origin remote.',
  'store.missing': 'Create one with sharedgraph init.',
  'store.denied': 'Check your Git access to the store.',
  'store.conflict': 'Someone else changed the store; run the command again.',
  'store.offline': 'Check the network and run the command again.',
  'graph.missing': 'Build and publish one, or search the text of the project.',
  'graph.corrupt': 'Publish the graph again, or delete the local copy and pull.',
  'graph.version': 'Update Sharedgraph.',
  'secrets.found': 'Remove the secrets from the project and publish again.',
  'signature.missing': 'Publish the graph again with a signing key.',
  'signature.invalid': 'Do not use the graph; publish it again.',
  'signature.untrusted': 'Add the signer to signing.signers in config.yml, if you trust it.',
  'signature.replayed': 'Publish a new build of the graph.',
  'signature.unavailable': 'Check that ssh-keygen and the key work.',
  'engine.missing': 'Install the engine, or set its path under engines in config.yml.',
  'engine.unsupported': 'Install a supported version of the engine.',
  'engine.failed': 'Run sharedgraph doctor and read the message above.',
  'model.denied': 'Run it again with --yes to agree.',
  'agent.failed': 'Check that the coding agent runs, then try again.',
  'lock.busy': 'Wait for the other command to finish.',
  'git.failed': 'Run sharedgraph doctor and check your Git access.',
};

export { packageVersion };

function processTerminal(): Terminal {
  return {
    out: (line) => void process.stdout.write(`${line}\n`),
    err: (line) => void process.stderr.write(`${line}\n`),
    interactive: Boolean(process.stdin.isTTY && process.stderr.isTTY),
    async confirm(question) {
      const reader = createInterface({ input: process.stdin, output: process.stderr });
      try {
        return /^y(es)?$/i.test((await reader.question(`${question} [y/N] `)).trim());
      } finally {
        reader.close();
      }
    },
  };
}

function findCommand(argv: string[]): { command: Command; rest: string[] } | null {
  for (const command of commands) {
    const words = command.name.split(' ');
    if (words.every((word, index) => argv[index] === word)) {
      return { command, rest: argv.slice(words.length) };
    }
  }
  return null;
}

const HIDDEN = /[\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const JSON_OPTION: OptionSpec = { type: 'boolean', help: 'Print the answer as JSON' };

/**
 * Takes every `-C <folder>` out of the arguments. Each one is relative to the
 * one before it, as in Git.
 */
function folderOption(argv: string[], cwd: string): { argv: string[]; folder: string | null } {
  const rest: string[] = [];
  let folder: string | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;
    if (arg === '--') {
      rest.push(...argv.slice(index));
      break;
    }
    if (arg !== '-C') {
      rest.push(arg);
      continue;
    }
    const value = argv[(index += 1)];
    if (!value) throw usage('-C needs a folder.');
    folder = resolve(folder ?? cwd, value);
  }
  return { argv: rest, folder };
}

/** The word in the command position: the first one that is not a `-C` pair. */
function commandWord(argv: string[]): string | undefined {
  let index = 0;
  while (argv[index] === '-C') index += 2;
  return argv[index];
}

/**
 * JSON with the characters that move or hide text written as escapes.
 */
function printable(data: unknown): string {
  return JSON.stringify(data, null, 2).replace(
    HIDDEN,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

function enter(folder: string): void {
  try {
    process.chdir(folder);
  } catch (error) {
    throw new SharedgraphError('usage.invalid', `Cannot enter the folder ${clean(folder)}.`, {
      cause: error,
    });
  }
}

function help(): string[] {
  const width = Math.max(...commands.map(({ name }) => name.length));
  return [
    'Usage: sharedgraph <command> [options]',
    '',
    ...commands.map(({ name, summary }) => `  ${name.padEnd(width)}  ${summary}`),
    '',
    'Every command accepts --json and --help. -C <folder> runs it as if started there.',
    'Exit codes: 0 done, 1 failed, 2 wrong usage, 3 the graph is outdated or missing.',
  ];
}

function optionHelp({ options, example }: Command): string[] {
  const rows = Object.entries({
    ...options,
    json: JSON_OPTION,
  }).map(([name, { value, help: text }]) => [
    value === undefined ? `--${name}` : `--${name} ${value}`,
    text ?? '',
  ]);
  const width = Math.max(...rows.map(([option = '']) => option.length));
  return [
    '',
    'Options:',
    ...rows.map(([option = '', text = '']) => `  ${option.padEnd(width)}  ${text}`),
    '',
    'Example:',
    `  ${example}`,
  ];
}

function report(error: unknown, terminal: Terminal): void {
  const one = (text: string): string => redact(clean(text));
  if (error instanceof SharedgraphError) {
    terminal.err(`${error.code}: ${one(error.message)}`);
    terminal.err(`hint: ${one(error.hint ?? HINTS[error.code])}`);
    return;
  }
  terminal.err(`unexpected: ${one(error instanceof Error ? error.message : String(error))}`);
  terminal.err(`hint: If this happens again, report it at ${ISSUES}`);
}

/**
 * Runs the command line.
 *
 * @param argv - The arguments after the program name.
 * @param terminal - Where to write and ask; the process by default.
 * @param cwd - The folder the command runs in.
 * @returns The exit code. A hook always gives `0` and writes nothing when it fails.
 */
export async function main(
  argv: string[],
  terminal: Terminal = processTerminal(),
  cwd: string = process.cwd(),
): Promise<number> {
  const hook = commandWord(argv) === 'hook';
  const previous = process.cwd();
  try {
    const global = folderOption(argv, cwd);
    argv = global.argv;
    if (global.folder !== null) {
      enter(global.folder);
      cwd = global.folder;
    }
    if (argv[0] === '--version') {
      terminal.out(packageVersion());
      return 0;
    }
    if (argv.length === 0 || ['help', '--help', '-h'].includes(argv[0] as string)) {
      for (const line of help()) terminal.out(line);
      return 0;
    }
    const found = findCommand(argv);
    if (!found) throw usage(`Unknown command ${clean(argv[0] as string)}.`);
    const { command, rest } = found;
    const args = parseArgs(rest, {
      ...command.options,
      json: { type: 'boolean' },
      help: { type: 'boolean' },
    });
    if (args.flags.has('help')) {
      terminal.out(`Usage: sharedgraph ${command.usage}`);
      terminal.out(command.summary);
      for (const line of optionHelp(command)) terminal.out(line);
      return 0;
    }
    const [least, most] = command.positionals;
    if (args.positionals.length < least || args.positionals.length > most) {
      throw usage(`Wrong number of arguments.`, `Usage: sharedgraph ${command.usage}`);
    }
    await keepPrivate();
    const result = await withSnapshot(() => command.run({ args, cwd, terminal }));
    await keepPrivate();
    if (args.flags.has('json')) terminal.out(printable(result.data));
    else for (const line of result.lines) terminal.out(clean(line));
    return result.exitCode ?? 0;
  } catch (error) {
    if (hook) return 0;
    report(error, terminal);
    return exitCodeFor(error);
  } finally {
    if (process.cwd() !== previous) process.chdir(previous);
  }
}
