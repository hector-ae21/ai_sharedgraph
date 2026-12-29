import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { main } from '../../src/cli/main.js';
import type { ProjectEntry, StoreConfig } from '../../src/types/index.js';
import { fakeCommand, onPath } from '../agents/fakes.js';
import { FOLDERS, newStore } from '../storage/fixtures.js';
import { folder, gitIn, terminal } from '../support/sandbox.js';

/**
 * Puts a `graphify` first on `PATH` that lists the sources as nodes, fails for a
 * project that holds a file named `broken`, and notes every extraction.
 */
export function fakeGraphify(): { runs: () => number; restore: () => void } {
  const path = onPath();
  const seen = join(path.dir, 'runs.txt');
  writeFileSync(seen, '');
  fakeCommand(
    path.dir,
    'graphify',
    `const fs = require('node:fs'), path = require('node:path');
const args = process.argv.slice(2);
if (args[0] === '--version') console.log('graphify 0.9.134');
if (args[0] === 'extract') {
  fs.appendFileSync(${JSON.stringify(seen)}, 'x');
  const files = fs.readdirSync(args[1], { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => path.relative(args[1], path.join(entry.parentPath, entry.name)));
  if (files.includes('broken')) { console.error('cannot parse'); process.exit(1); }
  if (files.every((file) => file === 'README.md')) {
    console.error('[graphify extract] graph is empty \\u2014 extraction produced no nodes.');
    process.exit(1);
  }
  const out = path.join(args[args.indexOf('--out') + 1], 'graphify-out');
  fs.mkdirSync(out, { recursive: true });
  const nodes = files.sort().map((id) => ({ id, label: id }));
  fs.writeFileSync(path.join(out, 'graph.json'), JSON.stringify({ nodes, links: [] }));
}`,
  );
  return { runs: () => readFileSync(seen, 'utf8').length, restore: path.restore };
}

/** The URL a store lists a project under. */
export const urlOf = (name: string): string => `https://example.invalid/acme/${name}.git`;

/** Makes Git read the repository at `target` when it is asked for `url`. */
export function redirect(url: string, target: string): void {
  const config = process.env.GIT_CONFIG_GLOBAL as string;
  gitIn(folder(), 'config', '--file', config, '--add', `url.${target}.insteadOf`, url);
}

/** A bare repository served under the URL of `name`, and a way to commit to it. */
export function hosted(
  name: string,
  files: Record<string, string> = { 'src/app.js': 'export function main() {}\n' },
): { url: string; path: string; commit: (file: string) => string; reset: () => void } {
  const work = folder();
  const bare = folder();
  gitIn(bare, 'init', '--quiet', '--bare', '--initial-branch=main');
  gitIn(work, 'init', '--quiet', '--initial-branch=main');
  const push = (): void => void gitIn(work, 'push', '--quiet', '--force', bare, 'main');
  const commit = (file: string): string => {
    mkdirSync(dirname(join(work, file)), { recursive: true });
    writeFileSync(join(work, file), `${file}\n`);
    gitIn(work, 'add', file);
    gitIn(work, 'commit', '--quiet', '-m', 'change');
    push();
    return gitIn(work, 'rev-parse', 'HEAD');
  };
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(work, file)), { recursive: true });
    writeFileSync(join(work, file), content);
  }
  gitIn(work, 'add', '.');
  gitIn(work, 'commit', '--quiet', '-m', 'first');
  push();
  redirect(urlOf(name), bare);
  const reset = (): void => {
    gitIn(work, 'reset', '--quiet', '--hard', 'HEAD~1');
    push();
  };
  return { url: urlOf(name), path: bare, commit, reset };
}

/** A store that lists the projects, each on `main`. */
export function storeOf(names: string[], entry: Partial<ProjectEntry> = {}): Promise<string> {
  const projects = Object.fromEntries(
    names.map((name) => [name, { url: urlOf(name), branch: 'main', ...entry }]),
  );
  const config: StoreConfig = {
    version: 1,
    ...(FOLDERS ? { layout: 'folders' as const } : {}),
    defaults: { engine: 'graphify', model: 'none', exclude: [] },
    projects,
  };
  return newStore(config);
}

/** Refuses pushes to the branches that match a shell pattern. */
export function refuse(repository: string, pattern: string): void {
  const hook = `#!/bin/sh\ncase "$1" in ${pattern}) exit 1 ;; esac\n`;
  writeFileSync(join(repository, 'hooks', 'update'), hook, { mode: 0o755 });
}

export async function cli(argv: string[], cwd: string = folder()) {
  const io = terminal();
  const code = await main(argv, io, cwd);
  return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
}
