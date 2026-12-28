import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { home } from '../../src/core/paths.js';
import { currentProject } from '../../src/core/project.js';
import { checkout, pinnedGraph } from '../../src/measure/pinned.js';
import { openGitStore } from '../../src/storage/git-store.js';
import { buildGraph } from '../../src/sync/build.js';
import { installBuild, localGraph } from '../../src/sync/local.js';
import { publishGraph } from '../../src/sync/publish.js';
import { pullGraph } from '../../src/sync/pull.js';
import { extractTar } from '../../src/sync/tar.js';
import { fakeEngine, newStore } from '../storage/fixtures.js';
import { folder, gitIn, project } from '../support/sandbox.js';

function entry(name: string, type: string, content: Buffer): Buffer {
  const header = Buffer.alloc(512);
  header.write(name.slice(0, 100), 0);
  header.write(content.length.toString(8).padStart(11, '0'), 124);
  header.write(type, 156);
  const body = Buffer.alloc(Math.ceil(content.length / 512) * 512);
  content.copy(body);
  return Buffer.concat([header, body]);
}

test('a GNU long name is not cut at 100 characters', async () => {
  const name = `${'folder/'.repeat(20)}file.js`;
  const archive = join(folder(), 'long.tar');
  const destination = folder();
  writeFileSync(
    archive,
    Buffer.concat([
      entry('././@LongLink', 'L', Buffer.from(`${name}\0`)),
      entry('././@LongLink', 'K', Buffer.from('a-link-target\0')),
      entry(name, '0', Buffer.from('x\n')),
      Buffer.alloc(1024),
    ]),
  );
  await extractTar(archive, destination);
  assert.equal(readFileSync(join(destination, ...name.split('/')), 'utf8'), 'x\n');
});

test('a configuration that was not read first is not written over', async () => {
  const repository = await newStore();
  const before = gitIn(repository, 'rev-parse', 'main');
  const config = await (await openGitStore(repository)).readConfig();
  const blind = await openGitStore(repository);
  await assert.rejects(blind.writeConfig({ ...config, projects: {} }, 'blind'), {
    code: 'store.conflict',
  });
  assert.equal(gitIn(repository, 'rev-parse', 'main'), before);
});

test('the graph built here and then published is not fetched again', async () => {
  const root = project('https://example.invalid/acme/same.git');
  const found = await currentProject(root);
  assert.ok(found);
  const bundle = await buildGraph(
    { id: found.id, root, ref: 'HEAD' },
    { engine: 'graphify', model: 'none', exclude: [] },
    fakeEngine(),
  );
  const installed = await installBuild(found.id, bundle, join(folder(), 'gone'));
  const store = await openGitStore(await newStore());
  await publishGraph(store, 'same', bundle);
  const pulled = await pullGraph(found.id, { store });
  assert.equal(pulled?.updated, false);
  assert.equal(pulled?.dir, installed.dir);
  assert.equal((await localGraph(found.id))?.dir, installed.dir);
});

test('a damaged build.json rebuilds the pinned graph', async () => {
  const source = project();
  const commit = gitIn(source, 'rev-parse', 'HEAD');
  const where = await checkout('app', { url: source, commit });
  gitIn(where.root, 'remote', 'set-url', 'origin', 'https://example.invalid/acme/pinned.git');
  const first = await pinnedGraph('app', where, commit, fakeEngine());
  for (const damaged of ['{', 'null', '7']) {
    writeFileSync(join(where.home, 'build.json'), damaged);
    const again = await pinnedGraph('app', where, commit, fakeEngine());
    assert.equal(again.record.nodes, first.record.nodes, damaged);
  }
  assert.ok(where.home.startsWith(home()));
});
