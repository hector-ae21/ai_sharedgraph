import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseRemote } from '../../src/core/project.js';
import { openGitStore, prepareGitStore } from '../../src/storage/git-store.js';
import { migrateStore } from '../../src/storage/migrate.js';
import { pullGraph } from '../../src/sync/pull.js';
import type { StoreConfig } from '../../src/types/index.js';
import { cli } from '../sync/fixtures.js';
import { folder, gitIn } from '../support/sandbox.js';
import { bundle, folders, server, url } from './graphs.js';

const branches = (repository: string): string[] =>
  gitIn(repository, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/').split('\n');

const RUN = { dryRun: false, keepBranches: false, protectedBranches: false };
const PROJECTS = ['api', 'app', 'lib', 'shop', 'web'];

function oldConfig(): StoreConfig {
  const config = folders(Object.fromEntries(PROJECTS.map((name) => [name, url(name)])));
  delete config.layout;
  return config;
}

async function oldStore() {
  const repository = server();
  await prepareGitStore(repository, oldConfig());
  const store = await openGitStore(repository);
  for (const name of PROJECTS) {
    const signature = name === 'lib' ? Buffer.from('a signature') : undefined;
    const branch = name === 'web' ? 'stable' : 'main';
    await store.publish(name, bundle(name, { branch }), null, signature);
  }
  const trees = new Map(
    PROJECTS.map((name) => [name, gitIn(repository, 'rev-parse', `graph/${name}^{tree}`)]),
  );
  return { repository, store, trees };
}

const folderOf = (name: string): string =>
  `graphs:example.invalid/acme/${name}/@${name === 'web' ? 'stable' : 'main'}`;

test('a store is moved to folders byte for byte, once', async () => {
  const { repository, store, trees } = await oldStore();
  const refs = gitIn(repository, 'for-each-ref');
  const planned = await migrateStore(repository, { ...RUN, dryRun: true });
  assert.equal(planned.copied.length, 5);
  assert.equal(planned.deleted.length, 5);
  assert.equal(planned.configured, true);
  assert.equal(gitIn(repository, 'for-each-ref'), refs);

  const done = await migrateStore(repository, RUN);
  assert.equal(done.copied.length, 5);
  assert.equal(done.deleted.length, 5);
  assert.deepEqual(branches(repository), ['graphs', 'main']);
  for (const [name, tree] of trees) {
    assert.equal(gitIn(repository, 'rev-parse', folderOf(name)), tree);
  }
  assert.equal((await store.readConfig()).layout, 'folders');
  assert.equal((await store.readConfig()).branches, undefined);
  assert.equal((await store.find('web', 'stable'))?.meta?.branch, 'stable');
  assert.equal((await store.find('lib'))?.signed, true);
  assert.equal(gitIn(repository, 'rev-list', '--count', 'graphs'), '1');

  const after = gitIn(repository, 'for-each-ref');
  const again = await migrateStore(repository, RUN);
  assert.deepEqual(again, { copied: [], deleted: [], kept: [], configured: false });
  assert.equal(gitIn(repository, 'for-each-ref'), after);
});

test('branches kept by a migration go with their graph, and can be deleted later', async () => {
  const { repository, store } = await oldStore();
  const kept = await migrateStore(repository, { ...RUN, keepBranches: true });
  assert.equal(kept.deleted.length, 0);
  assert.equal(branches(repository).length, 7);
  const app = await store.find('app');
  await store.publish('app', bundle('app', { committedAt: '2026-02-01T00:00:00Z' }), app!.revision);
  const lib = await store.find('lib');
  await store.remove('lib', lib!.revision, 'main');
  assert.ok(!branches(repository).includes('graph/lib'));
  const newest = gitIn(repository, 'rev-parse', folderOf('app'));
  const done = await migrateStore(repository, RUN);
  assert.deepEqual(done.copied, []);
  assert.equal(done.deleted.length, 4);
  assert.equal(gitIn(repository, 'rev-parse', folderOf('app')), newest);
  assert.equal(await store.find('lib'), null);
});

test('a graph published while the store is moved is not lost', async () => {
  const { repository, store } = await oldStore();
  const old = gitIn(repository, 'rev-parse', 'graph/app');
  const current = await store.find('app');
  const newer = await store.publish(
    'app',
    bundle('app', { commit: 'f'.repeat(40), committedAt: '2026-03-01T00:00:00Z' }),
    current!.revision,
  );
  gitIn(repository, 'update-ref', 'refs/heads/graph/app', old);
  const marker = join(folder(), 'done').replaceAll('\\', '/');
  writeFileSync(
    join(repository, 'hooks', 'post-update'),
    `#!/bin/sh\ncase "$*" in *refs/heads/graphs*) test -f '${marker}' || { : > '${marker}'; ` +
      `unset GIT_QUARANTINE_PATH; git update-ref refs/heads/graph/app ${newer}; } ;; esac\n`,
    { mode: 0o755 },
  );
  await migrateStore(repository, RUN);
  assert.deepEqual(branches(repository), ['graphs', 'main']);
  assert.equal((await store.find('app'))?.meta?.commit, 'f'.repeat(40));
});

test('a graph that cannot be read stays in its branch', async () => {
  const { repository } = await oldStore();
  const tree = gitIn(repository, 'mktree');
  const commit = gitIn(repository, 'commit-tree', tree, '-m', 'empty');
  gitIn(repository, 'update-ref', 'refs/heads/graph/app', commit);
  const done = await migrateStore(repository, RUN);
  assert.equal(done.copied.length, 4);
  assert.deepEqual(
    done.kept.map(({ name }) => name),
    ['graph/app'],
  );
  assert.deepEqual(branches(repository), ['graph/app', 'graphs', 'main']);
});

test('migrate says which scheduled job to write again', async () => {
  const { repository } = await oldStore();
  assert.equal((await cli(['init', repository, '--ci', 'github'])).code, 0);
  const planned = await cli(['migrate', repository, '--dry-run']);
  assert.equal(planned.code, 0, planned.err);
  assert.match(planned.out, /would copy web stable to example\.invalid\/acme\/web\/@stable/);
  const done = await cli(['migrate', repository, '--branches', 'protected', '--json']);
  assert.equal(done.code, 0, done.err);
  const data = JSON.parse(done.out) as { jobs: string[]; configured: boolean };
  assert.deepEqual(data.jobs, ['github']);
  assert.match((await cli(['migrate', repository])).out, /init \S+ --ci github$/);
  assert.equal((await (await openGitStore(repository)).readConfig()).branches, 'protected');
  assert.equal((await cli(['migrate', repository, '--branches', 'main'])).code, 2);
});

test('a copy taken before the move is not told as changed after it', async () => {
  const { repository, store } = await oldStore();
  const id = parseRemote(url('app'));
  const before = await pullGraph(id, { store });
  assert.equal(before?.updated, true);
  await migrateStore(repository, RUN);
  const after = await pullGraph(id, { store: await openGitStore(repository) });
  assert.equal(after?.updated, false);
  assert.equal(after?.meta.commit, before?.meta.commit);
});
