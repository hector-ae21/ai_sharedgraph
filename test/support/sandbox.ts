import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after } from 'node:test';
import type { Terminal } from '../../src/types/index.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'sharedgraph-test-')));
let count = 0;

process.env.SHAREDGRAPH_HOME = join(root, 'home');
process.env.GIT_CONFIG_GLOBAL = join(root, 'no-gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.HOME = join(root, 'user');
process.env.USERPROFILE = process.env.HOME;
for (const name of ['CODEX_HOME', 'COPILOT_HOME', 'GEMINI_CLI_HOME']) delete process.env[name];

after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

/** A new empty folder, removed when the tests of the file end. */
export function folder(): string {
  const path = join(root, `folder-${(count += 1)}`);
  mkdirSync(path);
  return path;
}

/** Runs Git with a fixed identity and without the configuration of the user. */
export function gitIn(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
      GIT_OPTIONAL_LOCKS: '0',
    },
  }).trim();
}

/** A repository with one commit, an ignored file, an untracked file and an `origin`. */
export function project(
  origin = 'https://example.invalid/acme/app.git',
  files: Record<string, string> = { 'src/app.js': 'export function main() {}\n' },
): string {
  const path = folder();
  gitIn(path, 'init', '--quiet', '--initial-branch=main');
  for (const [name, content] of Object.entries({ ...files, '.gitignore': '*.log\n' })) {
    mkdirSync(dirname(join(path, name)), { recursive: true });
    writeFileSync(join(path, name), content);
  }
  gitIn(path, 'add', '.');
  gitIn(path, 'commit', '--quiet', '-m', 'first');
  gitIn(path, 'remote', 'add', 'origin', origin);
  writeFileSync(join(path, 'debug.log'), 'ignored\n');
  writeFileSync(join(path, 'notes.txt'), 'untracked\n');
  return path;
}

/** A terminal that keeps what is written and answers no. */
export function terminal(): Terminal & { stdout: string[]; stderr: string[] } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout,
    stderr,
    out: (line) => void stdout.push(line),
    err: (line) => void stderr.push(line),
    interactive: false,
    confirm: async () => false,
  };
}
