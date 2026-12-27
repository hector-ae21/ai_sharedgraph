import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { graphDir, home, lockFile, safeSegment, storeDir, workDir } from '../../src/core/paths.js';
import { parseRemote } from '../../src/core/project.js';
import '../support/sandbox.js';

const id = parseRemote('https://gitlab.com/Group/sub/App.git');

test('every folder is under SHAREDGRAPH_HOME', () => {
  assert.equal(home(), process.env.SHAREDGRAPH_HOME);
  assert.equal(graphDir(id), join(home(), 'graphs', 'gitlab.com', 'group', 'sub', 'app'));
  assert.equal(workDir(id), join(home(), 'work', 'gitlab.com', 'group', 'sub', 'app'));
  assert.equal(lockFile('a/b'), join(home(), 'locks', 'a~2fb.lock'));
});

test('a key that would leave the folder is refused', () => {
  for (const key of ['../x', 'a/../b', 'a\\b/c', 'C:/x', '/etc/passwd', 'a/con/b', 'a/b.']) {
    assert.throws(() => graphDir({ ...id, key }), { code: 'project.unknown' }, key);
  }
});

test('the folder of a store does not depend on credentials or the .git suffix', () => {
  const plain = storeDir('https://github.com/acme/graphs');
  assert.equal(storeDir('https://user:secret@github.com/acme/graphs.git/'), plain);
  assert.notEqual(storeDir('https://github.com/other/graphs'), plain);
});

test('different names give different safe segments', () => {
  assert.equal(safeSegment('..'), '~2e~2e');
  assert.notEqual(safeSegment('a~2e'), safeSegment('a.'));
  const long = safeSegment('a'.repeat(200));
  assert.equal(long.length, 100);
  assert.notEqual(long, safeSegment(`${'a'.repeat(199)}b`));
});
