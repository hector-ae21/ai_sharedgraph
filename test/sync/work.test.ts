import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { home } from '../../src/core/paths.js';
import { parseRemote } from '../../src/core/project.js';
import { openGitStore } from '../../src/storage/git-store.js';
import { buildGraph } from '../../src/sync/build.js';
import { installBuild, localGraph } from '../../src/sync/local.js';
import { publishGraph } from '../../src/sync/publish.js';
import { pullGraph } from '../../src/sync/pull.js';
import type { BuildRequest, GraphBundle, ProjectId } from '../../src/types/index.js';
import { fakeEngine, newStore } from '../storage/fixtures.js';
import { gitIn, project } from '../support/sandbox.js';

const SETTINGS = { engine: 'graphify', model: 'none' as const, exclude: [] };

const build = (id: ProjectId, root: string): Promise<GraphBundle> =>
  buildGraph({ id, root, ref: 'HEAD' }, SETTINGS, fakeEngine([]));

const commit = (root: string): void => {
  gitIn(root, 'commit', '--quiet', '--allow-empty', '-m', 'next');
};

test('the run folder does not grow with the key, and two builds never share one', async () => {
  const root = project();
  const deep = parseRemote(`https://example.invalid/${'long-group-name/'.repeat(5)}app`);
  const seen: string[] = [];
  const engine = fakeEngine([]);
  const spy = {
    ...engine,
    build: (request: BuildRequest) => {
      seen.push(request.source, request.output);
      return engine.build(request);
    },
  };
  const project5 = { id: deep, root, ref: 'HEAD' };
  const first = await buildGraph(project5, SETTINGS, spy);
  const second = await buildGraph(project5, SETTINGS, spy);
  for (const path of [...seen, first.dir]) {
    assert.match(
      relative(join(home(), 'work'), path).replaceAll('\\', '/'),
      /^[0-9a-f]{8}\/[teb]$/,
    );
  }
  assert.notEqual(first.dir, second.dir);
  assert.deepEqual(readdirSync(dirname(first.dir)).sort(), ['b', 'source.json']);
});

test('old runs are removed, but not the last build of another project', async () => {
  const id = parseRemote('https://example.invalid/acme/stale');
  const other = parseRemote('https://example.invalid/acme/kept');
  const root = project();
  const old = async (bundle: GraphBundle): Promise<string> => {
    const run = dirname(bundle.dir);
    utimesSync(run, new Date(0), new Date(0));
    return run;
  };
  const mine = await old(await build(id, root));
  const theirs = await old(await build(other, root));
  const killed = join(home(), 'work', '0badc0de');
  mkdirSync(join(killed, 't'), { recursive: true });
  writeFileSync(join(killed, 'source.json'), '{"key":"example.invalid/acme/kept"}');
  utimesSync(killed, new Date(0), new Date(0));
  const foreign = join(home(), 'work', 'deadbeef');
  mkdirSync(foreign);
  utimesSync(foreign, new Date(0), new Date(0));

  await build(id, root);
  assert.ok(!existsSync(mine));
  assert.ok(!existsSync(killed));
  assert.ok(existsSync(theirs));
  assert.ok(existsSync(foreign));
});

test('a local build stays until the store has a graph that it does not include', async () => {
  const id = parseRemote('https://example.invalid/acme/app');
  const store = await openGitStore(await newStore());
  const root = project();

  await publishGraph(store, 'app', await build(id, root));
  commit(root);
  const mine = await build(id, root);
  await installBuild(id, mine, root);
  assert.equal((await localGraph(id))?.builtIn, root);
  assert.equal((await localGraph(id))?.meta.commit, mine.meta.commit);

  const kept = await pullGraph(id, { store });
  assert.equal(kept?.keptBuild, true);
  assert.equal(kept?.updated, false);
  assert.equal(kept?.meta.commit, mine.meta.commit);
  assert.equal((await localGraph(id))?.builtIn, root);

  commit(root);
  const newer = await build(id, root);
  await publishGraph(store, 'app', newer);
  const fetched = await pullGraph(id, { store });
  assert.equal(fetched?.updated, true);
  assert.equal(fetched?.meta.commit, newer.meta.commit);
  assert.equal((await localGraph(id))?.builtIn, undefined);

  await installBuild(id, mine, root);
  const unrelated = project(undefined, { 'other.js': 'x\n' });
  await publishGraph(store, 'app', await build(id, unrelated), { force: true });
  const replaced = await pullGraph(id, { store });
  assert.equal(replaced?.updated, true);
  assert.equal(replaced?.keptBuild, undefined);
});
