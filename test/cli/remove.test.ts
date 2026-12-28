import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { writeUserConfig } from '../../src/core/config.js';
import { openGitStore } from '../../src/storage/git-store.js';
import { cli, fakeGraphify, hosted, refuse, storeOf } from '../sync/fixtures.js';
import { gitIn, project } from '../support/sandbox.js';
import { untouched } from '../support/untouched.js';

const graphify = fakeGraphify();
after(graphify.restore);

async function published(names: string[]) {
  for (const name of names) hosted(name);
  const store = await storeOf(names);
  assert.equal((await cli(['sync', store])).code, 0);
  await writeUserConfig({ version: 1, stores: { 'example.invalid/acme': store } });
  const root = project();
  const run = (...argv: string[]) => untouched(root, () => cli(['remove', ...argv], root));
  return { store, run };
}

const branches = (store: string): string =>
  gitIn(store, 'for-each-ref', '--format=%(refname:short)');

test('remove takes a project off the list and deletes its graph', async () => {
  const { store, run } = await published(['first', 'second', 'third']);
  const before = gitIn(store, 'for-each-ref');

  const planned = await run('first', '--dry-run');
  assert.equal(planned.code, 0, planned.err);
  assert.match(planned.out, /Would remove first[^]*Would delete the graph of first/);
  assert.equal(gitIn(store, 'for-each-ref'), before);

  const removed = await run('first', '--json');
  assert.equal(removed.code, 0, removed.err);
  assert.equal(JSON.parse(removed.out).project, 'first');
  assert.deepEqual(JSON.parse(removed.out).graphDeleted, true);
  assert.equal(branches(store), 'graph/second\ngraph/third\nmain');
  const config = await (await openGitStore(store)).readConfig();
  assert.deepEqual(Object.keys(config.projects), ['second', 'third']);
  assert.doesNotMatch(gitIn(store, 'show', 'main:README.md'), /\| first /);

  const kept = await run('second', '--keep-graph');
  assert.match(kept.out, /stays in the store/);
  assert.equal(branches(store), 'graph/second\ngraph/third\nmain');
  assert.equal((await run('second', '--keep-graph')).code, 1);
  assert.match((await run('second')).out, /^Deleted the graph of second$/);
  assert.equal(branches(store), 'graph/third\nmain');

  const unknown = await run('second');
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /^project\.unknown: /);
  assert.equal((await run('../x')).code, 2);
  await writeUserConfig({ version: 1, stores: {} });
});

test('a store that refuses the deletion keeps the graph', async () => {
  const { store, run } = await published(['kept']);
  refuse(store, 'refs/heads/graph/*');
  const result = await run('kept');
  assert.equal(result.code, 1);
  assert.match(result.err, /^store\.denied: /);
  assert.equal(branches(store), 'graph/kept\nmain');
  await writeUserConfig({ version: 1, stores: {} });
});

test('a graph that moved is not deleted', async () => {
  const { store } = await published(['moved']);
  const opened = await openGitStore(store);
  await assert.rejects(opened.remove('moved', 'a'.repeat(40)), { code: 'store.conflict' });
  assert.equal(branches(store), 'graph/moved\nmain');
  await writeUserConfig({ version: 1, stores: {} });
});

test('a store that cannot be reached is reported', async () => {
  await writeUserConfig({
    version: 1,
    stores: { 'example.invalid/acme': 'https://127.0.0.1:1/graphs.git' },
  });
  const result = await cli(['remove', 'app'], project());
  assert.equal(result.code, 1);
  assert.match(result.err, /^store\.offline: /);
  await writeUserConfig({ version: 1, stores: {} });
});
