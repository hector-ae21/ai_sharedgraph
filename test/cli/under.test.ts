import assert from 'node:assert/strict';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { rememberBuild } from '../../src/cli/built.js';
import { main } from '../../src/cli/main.js';
import { findRepositories } from '../../src/cli/under.js';
import { writeUserConfig } from '../../src/core/config.js';
import { currentProject } from '../../src/core/project.js';
import { knownRoots } from '../../src/core/roots.js';
import { buildGraph } from '../../src/sync/build.js';
import type { BuildRequest, Engine } from '../../src/types/index.js';
import { folder, gitIn, project, terminal } from '../support/sandbox.js';
import { untouched } from '../support/untouched.js';

const engine: Engine = {
  id: 'graphify',
  detect: async () => ({ command: 'fake', version: '1.0.0' }),
  supported: () => true,
  async build({ output }: BuildRequest) {
    const graphFile = join(output, 'graph.json');
    mkdirSync(dirname(graphFile), { recursive: true });
    writeFileSync(graphFile, JSON.stringify({ nodes: [], links: [] }));
    return { graphFile, counts: { nodes: 0, edges: 0 } };
  },
};

async function cli(argv: string[], cwd: string) {
  const io = terminal();
  const code = await main(argv, io, cwd);
  return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
}

function checkout(source: string, target: string): string {
  mkdirSync(dirname(target), { recursive: true });
  cpSync(source, target, { recursive: true });
  return target;
}

test('repositories are found without entering what they or packages hold', async () => {
  const top = folder();
  const source = project();
  const app = checkout(source, join(top, 'group', 'app'));
  checkout(source, join(app, 'nested'));
  checkout(source, join(top, 'node_modules', 'dependency'));
  checkout(source, join(top, 'vendor', 'library'));
  const deep = checkout(source, join(top, 'a', 'b', 'c', 'd', 'e', 'f'));
  checkout(source, join(top, '1', '2', '3', '4', '5', '6', '7'));
  assert.deepEqual(await findRepositories(top), [deep, app]);
  assert.deepEqual(await findRepositories(app), [app]);
  await assert.rejects(findRepositories(join(top, 'absent')), { code: 'usage.invalid' });
});

test('pull --under fetches every published graph and -C asks about one of them', async () => {
  const store = folder();
  gitIn(store, 'init', '--quiet', '--bare', '--initial-branch=main');
  await writeUserConfig({ version: 1, stores: { 'example.invalid/acme': store } });
  const top = folder();
  const app = checkout(project(), join(top, 'app'));
  const other = checkout(
    project('https://example.invalid/acme/other.git'),
    join(top, 'more', 'other'),
  );

  assert.equal((await cli(['init', store], top)).code, 0);
  const add = ['add', 'https://example.invalid/acme/app.git', '--branch', 'main'];
  assert.equal((await cli(add, top)).code, 0);
  const found = await currentProject(app);
  assert.ok(found);
  const bundle = await buildGraph(
    { id: found.id, root: found.root, ref: 'main' },
    { engine: 'graphify', model: 'none', exclude: [] },
    engine,
  );
  await rememberBuild(found.id, bundle);
  const published = await cli(['-C', 'app', 'publish'], top);
  assert.equal(published.code, 0, published.err);

  const run = (...argv: string[]) => untouched(app, () => untouched(other, () => cli(argv, top)));
  const dry = await run('pull', '--under', '.', '--dry-run');
  assert.equal(dry.code, 0, dry.err);
  assert.match(dry.out, /^would fetch example\.invalid\/acme\/app /);
  assert.match(dry.out, /2 projects: 1 to fetch, 1 without a graph, 0 failed$/);

  const first = await run('pull', '--under', '.');
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /^updated example\.invalid\/acme\/app [0-9a-f]{10}\n/);
  assert.match(first.out, /2 projects: 1 updated, 0 up to date, 1 without a graph, 0 failed$/);
  assert.match((await run('pull', '--under', top)).out, /0 updated, 1 up to date/);
  assert.equal((await knownRoots(top)).length, 2);

  const before = process.cwd();
  assert.equal((await run('-C', 'app', 'status')).code, 0);
  assert.equal((await run('status', '-C', 'more', '-C', 'other')).code, 3);
  assert.equal(process.cwd(), before);

  await writeUserConfig({
    version: 1,
    stores: { 'example.invalid/acme': join(top, 'no-such-store') },
  });
  const failed = await run('pull', '--under', '.');
  assert.equal(failed.code, 1);
  assert.match(failed.out, /failed example\.invalid\/acme\/app [a-z.]+: /);

  assert.equal((await run('pull', 'app', '--under', '.')).code, 2);
  assert.equal((await run('-C', 'absent', 'status')).code, 2);
  assert.equal((await run('status', '-C')).code, 2);
});
