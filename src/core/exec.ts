import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import type { RunOptions, RunResult } from '../types/index.js';
import { longPathHint, SharedgraphError } from './errors.js';
import { findExecutable } from './executable.js';
import type { Executable } from './executable.js';
import { home } from './paths.js';
import { clean, redact } from './text.js';

const MAX_BYTES = 64 * 1024 * 1024;
const LOCAL_TIMEOUT_MS = 60_000;
const MINIMUM_GIT = [2, 38] as const;
const SECRET_VARIABLE =
  /^(?:(?:SHAREDGRAPH_)?(?:STORE_TOKEN|SIGNING_KEY)|SHAREDGRAPH_READ_TOKEN|GIT_CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+))$/i;
const INHERITED_GIT = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
];

const found = new Map<string, Executable | null>();
const gitChecks = new Map<string, Promise<SharedgraphError | null>>();

/**
 * Removes from a program the tokens, the signing key and the Git settings a
 * scheduled job holds.
 *
 * @returns The variables to unset, for the `env` of {@link run}.
 */
export function withoutSecrets(): Record<string, undefined> {
  return Object.fromEntries(
    Object.keys(process.env)
      .filter((name) => SECRET_VARIABLE.test(name))
      .map((name) => [name, undefined]),
  );
}

/**
 * Keeps Windows from looking for programs in the current folder, for this
 * process and those it starts.
 */
export function ignoreCurrentFolderPrograms(): void {
  if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath = '1';
}

/**
 * How to start a program: an absolute path as it is, a bare name as found once
 * on `PATH`, so that a file of the working folder is never taken for it.
 */
function resolveProgram(command: string): Executable {
  if (isAbsolute(command)) return { command, prefix: [] };
  if (!/[\\/]/.test(command)) {
    const key = `${command}\0${process.env.PATH ?? process.env.Path ?? ''}`;
    let program = found.get(key);
    if (program === undefined) {
      program = findExecutable(command);
      found.set(key, program);
    }
    if (program) return program;
  }
  throw Object.assign(new Error(`spawn ${command} ENOENT`), { code: 'ENOENT' });
}

/**
 * Runs a program without a shell.
 *
 * @param command - The executable, by name or absolute path.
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
 * @param command - The executable, by name or absolute path.
 * @param args - Its arguments, passed as they are.
 * @param options - Working directory and variables, as for {@link run}.
 */
export function runDetached(
  command: string,
  args: string[],
  options: Pick<RunOptions, 'cwd' | 'env'> = {},
): void {
  try {
    const program = resolveProgram(command);
    const child = spawn(program.command, [...program.prefix, ...args], {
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
 * Whether the Git on `PATH` is older than the one Sharedgraph needs, asked once
 * for each `PATH`.
 *
 * @returns The error that names the version found, or `null` when it is recent
 * enough or cannot be read, which leaves the next call to report why.
 */
export function outdatedGit(): Promise<SharedgraphError | null> {
  const key = process.env.PATH ?? process.env.Path ?? '';
  let check = gitChecks.get(key);
  if (!check) {
    check = start('git', ['--version'], { timeoutMs: LOCAL_TIMEOUT_MS }, { ...process.env }).then(
      (result) => tooOld(result.stdout.toString('utf8')),
      () => {
        gitChecks.delete(key);
        return null;
      },
    );
    gitChecks.set(key, check);
  }
  return check;
}

function tooOld(output: string): SharedgraphError | null {
  const [, major, minor, rest = ''] = /^git version (\d+)\.(\d+)(\.\d+)?/.exec(output) ?? [];
  const [needed, needs] = MINIMUM_GIT;
  if (major === undefined) return null;
  if (Number(major) > needed || (Number(major) === needed && Number(minor) >= needs)) return null;
  return new SharedgraphError(
    'git.failed',
    `Git ${major}.${minor}${rest} is too old: Sharedgraph needs ${needed}.${needs} or newer.`,
    { hint: 'Update Git.' },
  );
}

/**
 * Runs Git in a way that never prompts, the credential manager included, never takes optional locks and ignores
 * a repository inherited from the environment.
 *
 * Unless `remote` is set, Git also stays on this computer and only reads: no
 * transport and no fetch of a missing object, no hook, no refresh of the index by
 * `diff`, no recursion into submodules, and a time limit of a minute by default.
 * It needs Git 2.38 or newer.
 *
 * @param args - Arguments of `git`.
 * @param options - As for {@link run}.
 * @returns The exit code and both outputs.
 * @throws When Git cannot be started, exceeds the time limit or writes too much,
 * and {@link SharedgraphError} `git.failed` when it is too old for a call that is
 * not `remote`.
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
  const safe = ['-c', 'core.fsmonitor=false', '-c', 'safe.bareRepository=explicit'];
  if (options.remote) return start('git', [...safe, ...args], options, env);
  Object.assign(env, { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' });
  safe.push(
    '-c',
    `core.hooksPath=${join(home(), 'no-hooks')}`,
    '-c',
    'diff.autoRefreshIndex=false',
    '-c',
    'submodule.recurse=false',
  );
  return outdatedGit().then((outdated) => {
    if (outdated) throw outdated;
    return start('git', [...safe, ...args], { timeoutMs: LOCAL_TIMEOUT_MS, ...options }, env);
  });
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
    if (error instanceof SharedgraphError) throw error;
    throw new SharedgraphError(
      'git.failed',
      `git ${name} could not run: ${readable(error instanceof Error ? error.message : String(error))}`,
      {
        ...(longPathHint(String(error)) ?? { hint: 'Check that Git is installed and on PATH.' }),
        cause: error,
      },
    );
  }
  if (result.code !== 0) {
    throw new SharedgraphError(
      'git.failed',
      `git ${name} failed (exit ${result.code}): ${readable(result.stderr)}`,
      longPathHint(result.stderr),
    );
  }
  return result.stdout.toString('utf8').trim();
}

/**
 * Variables that turn off every clean, smudge and process filter a checkout
 * configures, so that reading or exporting its files runs no program.
 *
 * @param root - Root of the working tree.
 * @returns Variables for {@link runGit}, added after any already in the environment.
 */
export async function withoutFilters(root: string): Promise<Record<string, string>> {
  const listed = await runGit(['config', '-z', '--name-only', '--get-regexp', '^filter\\.'], {
    cwd: root,
  });
  const keys = listed.code === 0 ? listed.stdout.toString('utf8').split('\0').filter(Boolean) : [];
  const names = new Set(keys.map((key) => key.slice('filter.'.length, key.lastIndexOf('.'))));
  const settings = [...names].flatMap((name) =>
    ['clean', 'smudge', 'process', 'required'].map(
      (key) => [`filter.${name}.${key}`, key === 'required' ? 'false' : ''] as const,
    ),
  );
  const first = Number(process.env.GIT_CONFIG_COUNT ?? 0);
  const env: Record<string, string> = { GIT_CONFIG_COUNT: String(first + settings.length) };
  settings.forEach(([key, value], index) => {
    env[`GIT_CONFIG_KEY_${first + index}`] = key;
    env[`GIT_CONFIG_VALUE_${first + index}`] = value;
  });
  return env;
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
    const program = resolveProgram(command);
    const child = spawn(program.command, [...program.prefix, ...args], {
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
    const aborted = (): void => stop(new Error(`${command} was stopped`));
    if (options.signal?.aborted) aborted();
    options.signal?.addEventListener('abort', aborted, { once: true });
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
