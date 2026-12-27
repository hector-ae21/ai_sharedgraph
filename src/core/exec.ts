import { spawn } from 'node:child_process';
import type { RunOptions, RunResult } from '../types/index.js';
import { SharedgraphError } from './errors.js';
import { clean, redact } from './text.js';

const MAX_BYTES = 64 * 1024 * 1024;
const INHERITED_GIT = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
];

/**
 * Runs a program without a shell.
 *
 * @param command - The executable, by name or path.
 * @param args - Its arguments, passed as they are.
 * @param options - Working directory, input, added variables and limits.
 * @returns The exit code and both outputs. A process ended by a signal has code `1`.
 * @throws When the program cannot be started, exceeds the time limit or writes too much.
 */
export function run(command: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  return start(command, args, options, { ...process.env, ...options.env });
}

/**
 * Starts a program without a shell and does not wait for it. It keeps running
 * after this process ends, with no input or output. A program that cannot be
 * started is ignored.
 *
 * @param command - The executable, by name or path.
 * @param args - Its arguments, passed as they are.
 * @param options - Working directory and variables, as for {@link run}.
 */
export function runDetached(
  command: string,
  args: string[],
  options: Pick<RunOptions, 'cwd' | 'env'> = {},
): void {
  try {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      shell: false,
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
    });
    child.on('error', () => {});
    child.unref();
  } catch {
    return;
  }
}

/**
 * Runs Git in a way that never prompts, the credential manager included, never takes optional locks and ignores
 * a repository inherited from the environment.
 *
 * @param args - Arguments of `git`.
 * @param options - As for {@link run}.
 * @returns The exit code and both outputs.
 * @throws When Git cannot be started, exceeds the time limit or writes too much.
 */
export function runGit(args: string[], options: RunOptions = {}): Promise<RunResult> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of INHERITED_GIT) delete env[name];
  Object.assign(env, {
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    GIT_OPTIONAL_LOCKS: '0',
    LC_ALL: 'C',
    ...options.env,
  });
  return start('git', ['-c', 'core.fsmonitor=false', ...args], options, env);
}

/**
 * Runs Git and returns its output as text.
 *
 * @param args - Arguments of `git`.
 * @param options - As for {@link run}.
 * @returns Standard output without surrounding white space.
 * @throws {@link SharedgraphError} `git.failed`, without credentials in its message.
 */
export async function git(args: string[], options: RunOptions = {}): Promise<string> {
  const name = args.find((arg) => !arg.startsWith('-') && !arg.includes('=')) ?? '';
  let result: RunResult;
  try {
    result = await runGit(args, options);
  } catch (error) {
    throw new SharedgraphError(
      'git.failed',
      `git ${name} could not run: ${readable(error instanceof Error ? error.message : String(error))}`,
      { hint: 'Check that Git is installed and on PATH.', cause: error },
    );
  }
  if (result.code !== 0) {
    throw new SharedgraphError(
      'git.failed',
      `git ${name} failed (exit ${result.code}): ${readable(result.stderr)}`,
    );
  }
  return result.stdout.toString('utf8').trim();
}

function readable(text: string): string {
  return redact(clean(text.trim())).slice(0, 2000);
}

function start(
  command: string,
  args: string[],
  options: RunOptions,
  env: NodeJS.ProcessEnv,
): Promise<RunResult> {
  const limit = options.maxBytes ?? MAX_BYTES;
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outBytes = 0;
    let errBytes = 0;
    let failure: Error | undefined;
    const stop = (error: Error): void => {
      failure ??= error;
      child.kill('SIGKILL');
    };
    const timer =
      options.timeoutMs === undefined
        ? undefined
        : setTimeout(
            () => stop(new Error(`${command} exceeded ${options.timeoutMs} ms`)),
            options.timeoutMs,
          );
    child.stdout.on('data', (chunk: Buffer) => {
      outBytes += chunk.length;
      if (outBytes > limit) stop(new Error(`${command} wrote more than ${limit} bytes`));
      else out.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      errBytes += chunk.length;
      if (errBytes > limit) stop(new Error(`${command} wrote more than ${limit} bytes`));
      else err.push(chunk);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (failure) reject(failure);
      else {
        resolve({
          code: code ?? 1,
          stdout: Buffer.concat(out),
          stderr: Buffer.concat(err).toString('utf8'),
        });
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(options.input);
  });
}
