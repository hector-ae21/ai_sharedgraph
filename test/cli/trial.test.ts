import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { rememberBuild } from '../../src/cli/built.js';
import { main } from '../../src/cli/main.js';
import { readUserConfig, writeUserConfig } from '../../src/core/config.js';
import { currentProject } from '../../src/core/project.js';
import { buildGraph } from '../../src/sync/build.js';
import { installBuild } from '../../src/sync/local.js';
import type { BuildRequest, Engine } from '../../src/types/index.js';
import { folder, gitIn, project, terminal } from '../support/sandbox.js';
import { untouched } from '../support/untouched.js';

const SETTINGS = { engine: 'graphify', model: 'none' as const, exclude: [] };

const engine: Engine = {
  id: 'graphify',
  detect: async () => ({ command: 'fake', version: '1.0.0' }),
  supported: () => true,
  async build({ output }: BuildRequest) {
    const graphFile = join(output, 'graph.json');
    mkdirSync(output, { recursive: true });
    writeFileSync(graphFile, JSON.stringify({ nodes: [{ id: 'a', label: 'a' }], links: [] }));
    return { graphFile, counts: { nodes: 1, edges: 0 } };
  },
};

async function cli(argv: string[], cwd: string) {
  const io = terminal();
  const code = await main(argv, io, cwd);
  return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
}

/** A bare repository that Git reaches under `url`. */
function hosted(url: string): string {
  const path = folder();
  gitIn(path, 'init', '--quiet', '--bare', '--initial-branch=main');
  const config = process.env.GIT_CONFIG_GLOBAL as string;
  writeFileSync(config, `[url "${path.replaceAll('\\', '/')}"]\n insteadOf = ${url}\n`, {
    flag: 'a',
  });
  return path;
}

/** The exchanges with a remote that a command made. */
async function exchanges(command: () => Promise<{ code: number; err: string }>) {
  const trace = join(folder(), 'trace');
  process.env.GIT_TRACE2_EVENT = trace;
  try {
    const result = await command();
    const counts: Record<string, number> = {};
    for (const line of readFileSync(trace, 'utf8').split('\n')) {
      if (!line.includes('"event":"start"')) continue;
      const { argv } = JSON.parse(line) as { argv: string[] };
      const operation = ['ls-remote', 'fetch', 'push'].find((name) => argv.includes(name));
      if (operation) counts[operation] = (counts[operation] ?? 0) + 1;
    }
    return { ...result, counts };
  } finally {
    delete process.env.GIT_TRACE2_EVENT;
  }
}

async function build(root: string, ref: string): Promise<void> {
  const found = await currentProject(root);
  assert.ok(found);
  const bundle = await buildGraph({ id: found.id, root: found.root, ref }, SETTINGS, engine);
  await rememberBuild(found.id, bundle);
  await installBuild(found.id, bundle, found.root);
}

test('init takes over an existing store and refuses a repository with content', async () => {
  const url = 'https://example.invalid/first/graphs.git';
  const path = hosted(url);
  const cwd = folder();

  assert.match((await cli(['init', url, '--dry-run'], cwd)).out, /^Would create the store/);
  assert.equal((await cli(['init', url], cwd)).code, 0);
  const tip = gitIn(path, 'rev-parse', 'main');
  await writeUserConfig({ version: 1, stores: {} });

  const dry = await cli(['init', url, '--dry-run'], cwd);
  assert.equal(dry.out, 'Already a store: would use it for the projects of example.invalid/first');
  assert.deepEqual((await readUserConfig()).stores, {});
  const again = await cli(['init', url], cwd);
  assert.equal(again.code, 0, again.err);
  assert.equal(again.out, 'Already a store: using it for the projects of example.invalid/first');
  assert.deepEqual((await readUserConfig()).stores, { 'example.invalid/first': url });
  assert.equal(gitIn(path, 'rev-parse', 'main'), tip);

  const used = project();
  const other = 'https://example.invalid/second/graphs.git';
  const content = hosted(other);
  gitIn(used, 'push', '--quiet', content, 'HEAD:refs/heads/main');
  for (const argv of [
    ['init', other],
    ['init', other, '--dry-run'],
  ]) {
    const refused = await cli(argv, cwd);
    assert.equal(refused.code, 1);
    assert.match(refused.err, /^store\.conflict: The repository is not empty/);
    assert.match(refused.err, /hint: The repository must be empty/);
  }
  assert.equal(gitIn(content, 'rev-parse', 'main'), gitIn(used, 'rev-parse', 'HEAD'));
});

test('a build answers at once and publishing asks for the listed branch', async () => {
  const url = 'https://example.invalid/third/graphs.git';
  hosted(url);
  const root = project('https://example.invalid/third/app.git');
  const run = (...argv: string[]) => untouched(root, () => cli(argv, root));
  await writeUserConfig({ version: 1, stores: {} });

  await untouched(root, () => build(root, 'main'));
  const local = await run('status');
  assert.equal(local.code, 0, local.err);
  assert.match(local.out, /\nbuilt here\n/);
  assert.doesNotMatch(local.out, /fetched:/);
  const data = JSON.parse((await run('status', '--json')).out) as { graph: { builtHere: boolean } };
  assert.equal(data.graph.builtHere, true);
  const queried = await run('callers', 'app');
  assert.equal(queried.code, 0, queried.err);

  assert.equal((await run('init', url)).code, 0);
  const added = await exchanges(() =>
    run('add', 'https://example.invalid/third/app.git', '--branch', 'main'),
  );
  assert.equal(added.code, 0, added.err);
  assert.deepEqual(added.counts, { 'ls-remote': 1, push: 1 });
  const published = await exchanges(() => run('publish'));
  assert.equal(published.code, 0, published.err);
  assert.deepEqual(published.counts, { 'ls-remote': 1, push: 1 });
  const shown = await exchanges(() => run('status'));
  assert.deepEqual(shown.counts, { 'ls-remote': 1 });
  assert.match((await run('pull')).out, /^Already current: the graph built here/);

  gitIn(root, 'checkout', '--quiet', '-b', 'feature');
  gitIn(root, 'commit', '--quiet', '--allow-empty', '-m', 'work');
  await build(root, 'feature');
  for (const argv of [['publish'], ['publish', '--dry-run']]) {
    const refused = await run(...argv);
    assert.equal(refused.code, 1);
    assert.match(refused.err, /^store\.conflict: Not published: the graph is from feature/m);
    assert.match(refused.err, /hint: Build main .*--force/);
  }
  assert.match((await run('publish', '--force')).out, /^Published app/);

  gitIn(root, 'checkout', '--quiet', '--detach');
  gitIn(root, 'commit', '--quiet', '--allow-empty', '-m', 'detached');
  const head = gitIn(root, 'rev-parse', 'HEAD');
  await build(root, head);
  assert.equal((await run('publish')).code, 1);
  gitIn(root, 'update-ref', 'refs/remotes/origin/main', head);
  const accepted = await run('publish');
  assert.equal(accepted.code, 0, accepted.err);
  assert.match(accepted.out, /^Published app/);
});

const binary = process.env.SHAREDGRAPH_TEST_GRAPHIFY;

test(
  'the build command makes a graph that works with no store',
  { skip: binary ? false : 'SHAREDGRAPH_TEST_GRAPHIFY is not set' },
  async () => {
    const root = project('https://example.invalid/fourth/app.git', {
      'src/app.js': 'export function helper() {}\nexport function main() {\n  helper();\n}\n',
    });
    await writeUserConfig({ version: 1, stores: {}, engines: { graphify: binary as string } });
    const config = process.env.GIT_CONFIG_GLOBAL as string;
    const nowhere = join(folder(), 'absent').replaceAll('\\', '/');
    writeFileSync(
      config,
      `[url "${nowhere}"]\n insteadOf = https://example.invalid/fourth/graphs.git\n`,
      { flag: 'a' },
    );
    const built = await untouched(root, () => cli(['build'], root));
    assert.equal(built.code, 0, built.err);
    const found = await cli(['callers', 'helper'], root);
    assert.equal(found.code, 0, found.err);
    assert.match(found.out, /main src\/app\.js/);
    assert.match((await cli(['status'], root)).out, /\nbuilt here\n/);
  },
);
