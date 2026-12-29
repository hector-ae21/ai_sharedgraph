import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { writeUserConfig } from '../../src/core/config.js';
import { home } from '../../src/core/paths.js';
import { openGitStore, takeWarnings } from '../../src/storage/git-store.js';
import { buildGraph } from '../../src/sync/build.js';
import { publishGraph } from '../../src/sync/publish.js';
import type { SyncOutcome } from '../../src/types/index.js';
import { FOLDERS, GRAPH_REFS, fakeEngine, graphRef } from '../storage/fixtures.js';
import { gitIn, project } from '../support/sandbox.js';
import { cli, fakeGraphify, hosted, redirect, refuse, storeOf, urlOf } from './fixtures.js';

const graphify = fakeGraphify();
after(graphify.restore);

async function sync(argv: string[], cwd?: string) {
  const result = await cli(['sync', ...argv, '--json'], cwd);
  const data = result.out
    ? (JSON.parse(result.out) as { projects: SyncOutcome[] })
    : { projects: [] };
  const states = Object.fromEntries(data.projects.map(({ project, state }) => [project, state]));
  return { ...result, states, projects: data.projects };
}

const refs = (repository: string): string => gitIn(repository, 'for-each-ref');

const leftovers = (): string[] =>
  existsSync(join(home(), 'work'))
    ? readdirSync(join(home(), 'work')).filter((name) => /^(sync-|[0-9a-f]{8}$)/.test(name))
    : [];

test('sync publishes what moved and nothing else', async () => {
  const long = `${'deep-folder-name/'.repeat(7)}${'f'.repeat(60)}.js`;
  const one = hosted('one', { [long]: 'x\n' });
  hosted('two');
  const store = await storeOf(['one', 'two']);

  const before = refs(store);
  const planned = await sync([store, '--dry-run']);
  assert.equal(planned.code, 0, planned.err);
  assert.deepEqual(planned.states, { one: 'available', two: 'available' });
  assert.equal(refs(store), before);
  assert.equal(graphify.runs(), 0);

  const first = await sync([store]);
  assert.equal(first.code, 0, first.out + first.err);
  assert.deepEqual(first.states, { one: 'published', two: 'published' });
  const found = await (await openGitStore(store)).find('one');
  assert.equal(found?.meta?.branch, 'main');
  assert.equal(found?.meta?.project.key, 'example.invalid/acme/one');
  assert.equal(found?.meta?.counts.nodes, 1, 'a long path reaches the engine');
  assert.deepEqual(leftovers(), []);

  const published = refs(store);
  const again = await cli(['sync', store]);
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /^current one (main )?[0-9a-f]{10}\ncurrent two /);
  assert.match(again.out, /2 projects: 0 published, 2 up to date, 0 failed$/);
  assert.equal(refs(store), published);
  assert.equal(graphify.runs(), 2);

  const head = one.commit('second.js');
  const next = await sync([store, '--max', '1']);
  assert.deepEqual(next.states, { one: 'published', two: 'current' });
  assert.equal(next.projects[0]?.commit, head);
  assert.equal(graphify.runs(), 3);
});

test('--full publishes again what did not move', async () => {
  hosted('first');
  hosted('second');
  hosted('third');
  const store = await storeOf(['first', 'second', 'third']);
  await sync([store]);
  const published = refs(store);
  const built = graphify.runs();

  const planned = await sync([store, '--full', '--dry-run']);
  assert.deepEqual(planned.states, { first: 'available', second: 'available', third: 'available' });
  assert.equal(refs(store), published);

  const config = await (await openGitStore(store)).readConfig();
  const changed = await openGitStore(store);
  await changed.readConfig();
  await changed.writeConfig(
    { ...config, defaults: { ...config.defaults, exclude: ['*.md'] } },
    'exclude',
  );
  assert.deepEqual((await sync([store])).states, {
    first: 'current',
    second: 'current',
    third: 'current',
  });

  const before = gitIn(store, 'rev-parse', graphRef('third'));
  const some = await sync([store, '--full', '--only', 'first', '--only', 'second', '--max', '1']);
  assert.equal(some.code, 0, some.err);
  assert.deepEqual(some.states, { first: 'published', second: 'published' });
  assert.equal(graphify.runs(), built + 2);
  assert.equal(gitIn(store, 'rev-parse', graphRef('third')), before);

  const all = await sync([store, '--full', '--max', '3']);
  assert.deepEqual(all.states, { first: 'published', second: 'published', third: 'published' });
  assert.notEqual(gitIn(store, 'rev-parse', graphRef('third')), before);
});

const NO_README = FOLDERS && 'publishing does not write the README of a store with folders';

test(
  'a README that cannot be updated is reported under each project',
  { skip: NO_README },
  async () => {
    hosted('left');
    hosted('right');
    const store = await storeOf(['left', 'right']);
    refuse(store, 'refs/heads/main');
    const result = await sync([store]);
    assert.equal(result.code, 0, result.err);
    for (const { project: name, warnings } of result.projects) {
      assert.equal(warnings?.length, 1, name);
    }
    assert.equal(result.err.match(/^warning: (left|right): .*README was not updated/gm)?.length, 2);
  },
);

test('a warning belongs to the project that caused it', { skip: NO_README }, async () => {
  const repository = await storeOf(['a', 'b']);
  refuse(repository, 'refs/heads/main');
  const store = await openGitStore(repository);
  const id = {
    host: 'example.invalid',
    owner: 'acme',
    name: 'app',
    key: 'example.invalid/acme/app',
  };
  const bundle = await buildGraph(
    { id, root: project(), ref: 'HEAD' },
    { engine: 'graphify', model: 'none', exclude: [] },
    fakeEngine(),
  );
  await store.publish('a', bundle, null);
  await store.publish('b', bundle, null);
  assert.equal(takeWarnings(store, 'b').length, 1);
  assert.equal(takeWarnings(store, 'a').length, 1);
  assert.deepEqual(takeWarnings(store, 'a'), []);
});

test('a branch that moved back is published again', async () => {
  const app = hosted('back');
  app.commit('second.js');
  const store = await storeOf(['back']);
  await sync([store]);
  app.reset();
  const after = await sync([store]);
  assert.deepEqual(after.states, { back: 'published' });
  assert.equal(after.projects[0]?.commit, gitIn(app.path, 'rev-parse', 'main'));
  assert.deepEqual((await sync([store])).states, { back: 'current' });
});

test('a graph published meanwhile is not replaced by an older one', async () => {
  const root = project();
  const id = {
    host: 'example.invalid',
    owner: 'acme',
    name: 'app',
    key: 'example.invalid/acme/app',
  };
  const build = () =>
    buildGraph(
      { id, root, ref: 'HEAD' },
      { engine: 'graphify', model: 'none', exclude: [] },
      fakeEngine(),
    );
  const older = await build();
  gitIn(root, 'commit', '--quiet', '--allow-empty', '-m', 'second');
  const newer = await build();
  const store = await openGitStore(await storeOf(['app']));
  await publishGraph(store, 'app', newer);
  const result = await publishGraph(store, 'app', older, { replaces: 'a'.repeat(40) });
  assert.equal(result.skipped, 'remote-newer');
});

test('a listed branch with nothing to analyze is a failure', async () => {
  hosted('docs', { 'README.md': 'x\n' });
  const result = await sync([await storeOf(['docs'])]);
  assert.equal(result.code, 1);
  assert.deepEqual(result.states, { docs: 'failed' });
});

test('one project that fails does not stop the others', async () => {
  hosted('good');
  hosted('parse', { broken: 'x\n' });
  redirect(urlOf('offline'), 'https://127.0.0.1:1/offline.git');
  redirect(urlOf('absent'), join(home(), 'no-such-repository'));
  hosted('nobranch');
  const store = await storeOf(['absent', 'good', 'nobranch', 'offline', 'parse']);
  const config = await (await openGitStore(store)).readConfig();
  const changed = await openGitStore(store);
  await changed.readConfig();
  await changed.writeConfig(
    {
      ...config,
      projects: { ...config.projects, nobranch: { url: urlOf('nobranch'), branch: 'gone' } },
    },
    'use a branch that is not there',
  );

  const kept = leftovers();
  const result = await sync([store]);
  assert.equal(result.code, 1);
  assert.deepEqual(result.states, {
    absent: 'failed',
    good: 'published',
    nobranch: 'failed',
    offline: 'failed',
    parse: 'failed',
  });
  const errors = Object.fromEntries(result.projects.map((p) => [p.project, p.error ?? '']));
  assert.match(errors.absent as string, /^git\.failed: .*repository of the project/);
  assert.match(errors.offline as string, /^git\.failed: The repository of the project cannot be/);
  assert.match(errors.nobranch as string, /^git\.failed: The repository has no branch gone/);
  assert.match(errors.parse as string, /^engine\.failed: /);
  assert.deepEqual(leftovers(), kept, 'neither a failure nor a success leaves files');

  const only = await sync([store, '--only', 'good']);
  assert.equal(only.code, 0, only.err);
  assert.deepEqual(only.states, { good: 'current' });
});

test('a store that refuses the push fails that project', async () => {
  hosted('refused');
  const store = await storeOf(['refused']);
  refuse(store, GRAPH_REFS);
  const result = await sync([store]);
  assert.equal(result.code, 1);
  assert.match(result.projects[0]?.error ?? '', /^store\.denied: /);
});

test('a store that cannot be reached fails the command', async () => {
  const result = await cli(['sync', 'https://127.0.0.1:1/acme/graphs.git']);
  assert.equal(result.code, 1);
  assert.match(result.err, /^store\.offline: /);
});

test('a model is not used in sync without --yes', async () => {
  hosted('model');
  const store = await storeOf(['model'], { model: 'gemini' });
  const runs = graphify.runs();
  const denied = await sync([store]);
  assert.equal(denied.code, 1);
  assert.match(denied.projects[0]?.error ?? '', /^model\.denied: .*--yes/);
  assert.equal(graphify.runs(), runs);
  assert.deepEqual((await sync([store, '--yes'])).states, { model: 'published' });
});

test('sync takes the store of the current project and checks its arguments', async () => {
  hosted('here');
  const store = await storeOf(['here']);
  await writeUserConfig({ version: 1, stores: { 'example.invalid/acme': store } });
  try {
    assert.deepEqual((await sync([], project())).states, { here: 'published' });
    const listed = await cli(
      ['add', urlOf('here'), '--branch', 'main', '--dry-run', '--json'],
      project(),
    );
    assert.equal(JSON.parse(listed.out).project, 'here', listed.err);
  } finally {
    await writeUserConfig({ version: 1, stores: {} });
  }
  assert.equal((await cli(['sync', store, '--max', '0'])).code, 2);
  for (const option of ['--project', '--only']) {
    const unknown = await cli(['sync', store, option, 'nothing']);
    assert.equal(unknown.code, 1, unknown.err);
    assert.match(unknown.err, /^project\.unknown: /);
  }
  assert.equal((await cli(['sync', 'https://user:pw@example.invalid/g.git'])).code, 2);
});

test('sync takes the store with --store or as an argument, but not two of them', async () => {
  const store = await storeOf([]);
  for (const argv of [['--store', store], [store], [store, '--store', store]]) {
    const result = await cli(['sync', ...argv]);
    assert.equal(result.code, 0, result.err);
  }
  const other = await cli(['sync', store, '--store', await storeOf([])]);
  assert.equal(other.code, 2);
  assert.match(other.err, /^usage\.invalid: --store and the argument name different stores/);
});

test('copies a killed run left are removed after a day', async () => {
  const old = join(home(), 'work', 'sync-00000000');
  const recent = join(home(), 'work', 'sync-11111111');
  mkdirSync(old, { recursive: true });
  mkdirSync(recent, { recursive: true });
  const past = new Date(Date.now() - 2 * 86_400_000);
  utimesSync(old, past, past);
  await sync([await storeOf([])]);
  assert.equal(existsSync(old), false);
  assert.equal(existsSync(recent), true);
});
