import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { writeUserConfig } from '../../src/core/config.js';
import { openGitStore } from '../../src/storage/git-store.js';
import { buildGraph } from '../../src/sync/build.js';
import { localGraph } from '../../src/sync/local.js';
import { publishGraph } from '../../src/sync/publish.js';
import { pullGraph } from '../../src/sync/pull.js';
import type { GraphBundle } from '../../src/types/index.js';
import { FOLDERS, graphRef, bare, fakeEngine, forge, newStore } from '../storage/fixtures.js';
import { gitIn, project } from '../support/sandbox.js';
import { untouched } from '../support/untouched.js';

const ID = { host: 'example.invalid', owner: 'acme', name: 'app', key: 'example.invalid/acme/app' };
const SETTINGS = { engine: 'graphify', model: 'none' as const, exclude: [] };

const build = (root: string, ref = 'HEAD', seen: string[] = []): Promise<GraphBundle> =>
  buildGraph({ id: ID, root, ref }, SETTINGS, fakeEngine(seen));

function commit(root: string, file: string): void {
  writeFileSync(join(root, file), `${file}\n`);
  gitIn(root, 'add', file);
  gitIn(root, 'commit', '--quiet', '-m', file);
}

test('a build exports the commit and leaves the project as it was', async () => {
  const long = `${'deep-folder-name/'.repeat(7)}${'f'.repeat(60)}.js`;
  const root = project(undefined, { 'src/app.js': 'one\r\ntwo\n', [long]: 'x\n' });
  const link = gitIn(root, 'rev-parse', 'HEAD:src/app.js');
  gitIn(root, 'update-index', '--add', '--cacheinfo', `120000,${link},src/link`);
  gitIn(root, 'commit', '--quiet', '-m', 'link');
  writeFileSync(join(root, 'src/app.js'), 'uncommitted\n');
  const seen: string[] = [];
  const bundle = await untouched(root, () => build(root, 'HEAD', seen));
  assert.deepEqual(seen, ['.gitignore', long, 'src/app.js']);
  assert.equal(bundle.meta.commit, gitIn(root, 'rev-parse', 'HEAD'));
  assert.equal(bundle.meta.branch, 'main');
  assert.deepEqual(readdirSync(bundle.dir).sort(), ['graph.json.gz', 'meta.json']);
});

test('the same graph gives the same checksum', async () => {
  const root = project();
  const [first, second] = [await build(root), await build(root)];
  assert.equal(first.meta.files[0]?.sha256, second.meta.files[0]?.sha256);
});

test('publish and pull', async () => {
  const repository = await newStore();
  const store = await openGitStore(repository);
  const root = project();
  assert.equal(await pullGraph(ID, { store }), null);
  const bundle = await build(root);
  const published = await untouched(root, () => publishGraph(store, 'app', bundle));
  assert.equal(published.replaced, null);
  assert.equal(published.skipped, undefined);
  assert.equal(gitIn(repository, 'rev-list', '--count', FOLDERS ? 'graphs' : 'graph/app'), '1');
  if (!FOLDERS) {
    assert.match(gitIn(repository, 'show', 'main:README.md'), /\| app \| main \| [0-9a-f]{10} \|/);
  }
  assert.equal((await publishGraph(store, 'app', await build(root))).skipped, 'same');

  const pulled = await pullGraph(ID, { store });
  assert.ok(pulled?.updated);
  const graph = JSON.parse(gunzipSync(readFileSync(join(pulled.dir, 'graph.json.gz'))).toString());
  assert.equal(graph.nodes.length, 2);
  assert.equal((await pullGraph(ID, { store }))?.updated, false);
  assert.equal((await localGraph(ID))?.meta.commit, bundle.meta.commit);

  commit(root, 'second.js');
  const next = await publishGraph(store, 'app', await build(root));
  assert.equal(next.replaced, published.revision);
  const updated = await pullGraph(ID, { store });
  assert.ok(updated?.updated);
  assert.notEqual(updated.dir, pulled.dir);
  assert.equal((await publishGraph(store, 'app', bundle)).skipped, 'remote-newer');
});

test('pull finds the store through config.yml', async () => {
  const repository = await newStore();
  await publishGraph(await openGitStore(repository), 'app', await build(project()));
  await writeUserConfig({ version: 1, stores: { 'example.invalid/acme': repository } });
  assert.ok(await pullGraph(ID));
});

test('a broken graph leaves the local copy as it was', async () => {
  const repository = await newStore();
  const store = await openGitStore(repository);
  await publishGraph(store, 'app', await build(project()));
  await pullGraph(ID, { store });
  const before = await localGraph(ID);
  forge(repository, 'app', [{ name: 'meta.json', content: '{}' }]);
  await assert.rejects(pullGraph(ID, { store }), { code: 'graph.corrupt' });
  assert.deepEqual(await localGraph(ID), before);
});

const dated = async (date: string): Promise<GraphBundle> => {
  process.env.GIT_COMMITTER_DATE = date;
  try {
    return await build(project(undefined, { [`${date.slice(0, 4)}.js`]: 'x\n' }));
  } finally {
    delete process.env.GIT_COMMITTER_DATE;
  }
};

test('a commit unknown here is compared by its date', async () => {
  const store = await openGitStore(await newStore());
  const older = await dated('2020-05-01T10:00:00+02:00');
  const newer = await dated('2024-05-01T10:00:00Z');
  assert.equal(older.meta.committedAt, '2020-05-01T10:00:00+02:00');
  await publishGraph(store, 'app', newer);
  assert.equal((await publishGraph(store, 'app', older)).skipped, 'remote-newer');
  const forced = await publishGraph(store, 'app', older, { force: true });
  assert.equal(forced.skipped, undefined);
  assert.equal((await store.find('app'))?.meta?.commit, older.meta.commit);
  assert.equal((await publishGraph(store, 'app', newer)).skipped, undefined);
});

test('a corrupt graph is replaced and a newer format is kept', async () => {
  const repository = await newStore();
  const store = await openGitStore(repository);
  const bundle = await build(project());
  forge(repository, 'app', [{ name: 'meta.json', content: 'broken' }]);
  const published = await publishGraph(store, 'app', bundle);
  assert.equal(published.warnings.length, 1);
  assert.equal((await store.find('app'))?.revision, published.revision);

  forge(repository, 'app', [{ name: 'meta.json', content: '{"formatVersion":2}' }]);
  const kept = gitIn(repository, 'rev-parse', graphRef('app'));
  await assert.rejects(publishGraph(store, 'app', bundle, { force: true }), {
    code: 'graph.version',
  });
  await assert.rejects(pullGraph(ID, { store }), { code: 'graph.version' });
  assert.equal(gitIn(repository, 'rev-parse', graphRef('app')), kept);
});

const NO_README = FOLDERS && 'publishing does not write the README of a store with folders';

test('a README that cannot be updated is a warning', { skip: NO_README }, async () => {
  const repository = await newStore();
  const hook = '#!/bin/sh\ntest "$1" != refs/heads/main\n';
  writeFileSync(join(repository, 'hooks', 'update'), hook, { mode: 0o755 });
  const store = await openGitStore(repository);
  const published = await publishGraph(store, 'app', await build(project()));
  assert.equal(published.replaced, null);
  assert.match(published.warnings.join(), /README was not updated/);
  assert.ok(await store.find('app'));
});

test('two publishers at once leave the newer graph', async () => {
  for (let round = 0; round < 3; round += 1) {
    const repository = await newStore();
    const root = project();
    const older = await build(root);
    commit(root, 'second.js');
    const newer = await build(root);
    const [one, two] = [await openGitStore(repository), await openGitStore(repository)];
    await Promise.all([publishGraph(one, 'app', older), publishGraph(two, 'app', newer)]);
    assert.equal((await one.find('app'))?.meta?.commit, newer.meta.commit);
  }
});

test('a publication over an unexpected revision is a conflict', async () => {
  const store = await openGitStore(await newStore());
  const root = project();
  await store.publish('app', await build(root), null);
  gitIn(root, 'commit', '--quiet', '--allow-empty', '-m', 'second');
  await assert.rejects(store.publish('app', await build(root), null), { code: 'store.conflict' });
});

test('publishing to a repository without main only writes the graph branch', async () => {
  const repository = bare();
  await publishGraph(await openGitStore(repository), 'app', await build(project()));
  assert.equal(gitIn(repository, 'for-each-ref', '--format=%(refname)'), 'refs/heads/graph/app');
});
