import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { rememberBuild } from '../../src/cli/built.js';
import { main } from '../../src/cli/main.js';
import { writeUserConfig } from '../../src/core/config.js';
import { currentProject } from '../../src/core/project.js';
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
    writeFileSync(graphFile, JSON.stringify({ nodes: [{ id: 'a', label: 'a' }], links: [] }));
    return { graphFile, counts: { nodes: 1, edges: 0 } };
  },
};

async function cli(argv: string[], cwd: string) {
  const io = terminal();
  const code = await main(argv, io, cwd);
  return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
}

async function store(): Promise<string> {
  const path = folder();
  gitIn(path, 'init', '--quiet', '--bare', '--initial-branch=main');
  await writeUserConfig({ version: 1, stores: { 'example.invalid/acme': path } });
  return path;
}

test('a project goes from a new store to a fetched graph without being touched', async () => {
  const url = await store();
  const root = project();
  const run = (...argv: string[]) => untouched(root, () => cli(argv, root));

  const created = await run('init', url);
  assert.equal(created.code, 0, created.err);
  const again = await run('init', url);
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /^Already a store\./);

  const planned = await run(
    'add',
    'https://user:s3cret@example.invalid/acme/app.git',
    '--branch',
    'main',
    '--dry-run',
    '--json',
  );
  assert.equal(planned.code, 0, planned.err);
  assert.ok(!planned.out.includes('s3cret'));
  assert.equal((await run('pull')).code, 3);

  const added = await run('add', 'https://example.invalid/acme/app.git', '--branch', 'main');
  assert.equal(added.code, 0, added.err);

  const missing = await run('status');
  assert.equal(missing.code, 3, missing.err);
  assert.equal((await run('pull')).code, 3);
  assert.equal((await run('publish')).code, 3);

  const dry = await run('build', '--dry-run');
  assert.equal(dry.code, 0, dry.err);
  assert.match(dry.err, /committed files: 2 /);

  const found = await currentProject(root);
  assert.ok(found);
  await untouched(root, async () => {
    const bundle = await buildGraph(
      { id: found.id, root: found.root, ref: 'main' },
      { engine: 'graphify', model: 'none', exclude: [] },
      engine,
    );
    await rememberBuild(found.id, bundle);
  });

  assert.match((await run('publish', '--dry-run')).out, /Would publish app/);
  const published = await run('publish');
  assert.equal(published.code, 0, published.err);
  assert.equal(published.err, '');
  assert.match((await run('publish')).out, /already has this graph/);
  assert.match((await run('publish', '--force')).out, /^Published app/);

  assert.match((await run('pull')).out, /^Fetched/);
  const current = await run('status', '--json');
  assert.equal(current.code, 0, current.err);
  assert.equal((JSON.parse(current.out) as { graph: { behind: number } }).graph.behind, 0);

  assert.match((await run('pull', '--dry-run')).out, /^Would fetch app/);
  for (const query of [
    ['callers', 'a'],
    ['calls', 'a'],
    ['path', 'a', 'a'],
  ]) {
    const answer = await run(...query, '--json');
    assert.equal(answer.code, 0, answer.err);
    JSON.parse(answer.out);
  }
  const checked = await run('doctor', '--json');
  assert.match(checked.out, /1 graph\)/);

  gitIn(root, 'commit', '--quiet', '--allow-empty', '-m', 'second');
  const behind = await run('status');
  assert.equal(behind.code, 3);
  assert.match(behind.out, /1 commit behind/);
});

test('a model is not used without agreement', async () => {
  const url = await store();
  const root = project('https://example.invalid/acme/model.git');
  assert.equal((await cli(['init', url], root)).code, 0);
  const add = [
    'add',
    'https://example.invalid/acme/model.git',
    '--branch',
    'main',
    '--model',
    'gemini',
  ];
  assert.equal((await cli(add, root)).code, 0);
  const denied = await untouched(root, () => cli(['build'], root));
  assert.equal(denied.code, 1);
  assert.match(denied.err, /may be sent to the gemini model/);
  assert.match(denied.err, /^model\.denied: /m);
});
