import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { sessionStart } from '../../src/agents/session.js';
import { writeUserConfig } from '../../src/core/config.js';
import { currentProject } from '../../src/core/project.js';
import { openGitStore, prepareGitStore } from '../../src/storage/git-store.js';
import { buildGraph } from '../../src/sync/build.js';
import { installBuild, localBranches, localGraph } from '../../src/sync/local.js';
import { publishGraph } from '../../src/sync/publish.js';
import { pullGraph } from '../../src/sync/pull.js';
import { graphOfBranch, selectGraph } from '../../src/sync/select.js';
import { fakeEngine } from '../storage/fixtures.js';
import { folders, server } from '../storage/graphs.js';
import { gitIn, project } from '../support/sandbox.js';

const URL = 'https://example.invalid/s/app.git';
const SETTINGS = { engine: 'graphify', model: 'none' as const, exclude: [] };

after(() => writeUserConfig({ version: 1, stores: {} }));

const root = project(URL);
const commit = (file: string): void => {
  writeFileSync(join(root, file), `${file}\n`);
  gitIn(root, 'add', file);
  gitIn(root, 'commit', '--quiet', '-m', file);
};
const checkout = (...args: string[]): void => void gitIn(root, 'checkout', '--quiet', ...args);

async function context() {
  const found = await currentProject(root);
  assert.ok(found);
  return found;
}

async function build(ref: string) {
  const found = await context();
  return buildGraph({ id: found.id, root: found.root, ref }, SETTINGS, fakeEngine());
}

const chosen = async (): Promise<string | undefined> =>
  (await selectGraph(await context())).graph?.meta.branch;

test('a query uses the graph of the branch, or of the one it comes from', async (t) => {
  checkout('-b', 'release');
  commit('release.js');
  checkout('main');
  commit('main.js');
  const path = server();
  await prepareGitStore(path, folders({ app: URL }, { branches: ['release'] }));
  const store = await openGitStore(path);
  await publishGraph(store, 'app', await build('main'));
  await publishGraph(store, 'app', await build('release'));
  await writeUserConfig({ version: 1, stores: { 'example.invalid/s': path } });
  const { id } = await context();
  const pulled = await pullGraph(id, { store });
  assert.equal(pulled?.branches?.length, 2);

  assert.equal(await chosen(), 'main');
  checkout('release');
  assert.equal(await chosen(), 'release');
  checkout('-b', 'fix/from-release');
  commit('fix.js');
  const inherited = await selectGraph(await context());
  assert.equal(inherited.graph?.meta.branch, 'release');
  assert.match(inherited.note ?? '', /^graph: branch release at \w{10}, the nearest to/);
  assert.match(await sessionStart(root, () => {}), /graph: branch release at/);
  checkout('-b', 'from-main', 'main');
  commit('other.js');
  assert.equal(await chosen(), 'main');
  checkout('-b', 'from-base', 'main~1');
  assert.equal(await chosen(), 'main', 'a tie goes to the main branch');
  checkout('--detach', 'release');
  assert.equal(await chosen(), 'release');

  const started = performance.now();
  checkout('fix/from-release');
  await selectGraph(await context());
  t.diagnostic(`selection took ${Math.round(performance.now() - started)} ms with git checkout`);
  const measured = performance.now();
  await sessionStart(root, () => {});
  t.diagnostic(
    `session start with a nearest search: ${Math.round(performance.now() - measured)} ms`,
  );

  assert.equal((await graphOfBranch(id, 'release')).graph?.meta.branch, 'release');
  assert.equal((await graphOfBranch(id, 'from-main')).graph?.meta.branch, 'main');

  const bundle = await build('fix/from-release');
  await installBuild(id, bundle, root);
  assert.equal(await chosen(), 'fix/from-release');
  await pullGraph(id, { store });
  assert.ok((await localBranches(id))?.branches['fix/from-release']);
  assert.equal((await localGraph(id, 'fix/from-release'))?.builtIn, root);
  checkout('main');
  gitIn(root, 'branch', '--quiet', '-D', 'fix/from-release');
  await pullGraph(id, { store });
  assert.equal((await localBranches(id))?.branches['fix/from-release'], undefined);

  const release = await store.find('app', 'release');
  await store.remove('app', release?.revision as string, 'release');
  await pullGraph(id, { store });
  assert.equal(await localGraph(id, 'release'), null);
});
