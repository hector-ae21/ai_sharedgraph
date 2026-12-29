import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseStoreConfig } from '../../src/core/config.js';
import { parseRemote } from '../../src/core/project.js';
import {
  decodeBranch,
  encodeBranch,
  ownerOfStore,
  projectFolder,
} from '../../src/storage/layout.js';
import { matches } from '../../src/sync/branches.js';

const at = (owner: string | undefined, url: string, name: string): string =>
  projectFolder(owner, parseRemote(url), name).join('/');

test('a project folder is its path below the owner of the store', () => {
  const owner = ownerOfStore('git@gitlab.x:acme/graphs.git');
  assert.equal(owner, 'gitlab.x/acme');
  assert.equal(at(owner, 'https://gitlab.x/acme/shop/api.git', 'api'), 'shop/api');
  assert.equal(at('github.com/acme', 'https://github.com/Acme/api.git', 'api'), 'api');
  assert.equal(at(owner, 'https://github.com/other/api.git', 'api'), 'github.com/other/api');
  assert.equal(at(owner, 'https://gitlab.x/acmex/api.git', 'api'), 'gitlab.x/acmex/api');
  assert.equal(at(undefined, 'http://host:8080/g/api.git', 'api'), 'host~3a8080/g/api');
  assert.equal(at(owner, 'https://gitlab.x/acme/shop.git', 'shop'), 'shop');
  assert.equal(at(owner, 'https://gitlab.x/acme/shop/api.git', 'Shop-API'), 'shop/shop-api');
  assert.equal(at(owner, 'https://gitlab.x/acme/con/aux.git', 'aux'), '~63on/~61ux');
  assert.equal(at(owner, 'https://gitlab.x/acme/readme.md.git', 'README.md'), '~72eadme.md');
  assert.equal(at(owner, 'https://gitlab.x/acme/@x/api.git', 'api'), '~40x/api');
  assert.equal(ownerOfStore('D:/stores/graphs.git'), undefined);
});

test('a branch folder is readable, reversible and distinct without case', () => {
  assert.equal(encodeBranch('main'), '@main');
  assert.equal(encodeBranch('MOODLE_405_STABLE'), '@MOODLE_405_STABLE^');
  assert.equal(encodeBranch('release/1.0.0'), '@release~2f1.0.0');
  const names = [
    'main',
    'Main',
    'MAIN',
    'maiN',
    'release/1.0.0',
    'Release/1.0.0',
    'fix/ñandú',
    'fix/Ñandú',
    'a~2f'.replace('~', '-'),
    'a/b',
    'a-b',
    'con',
    'nul.txt',
    'x@y',
    'emoji-\u{1f600}',
    'q"<>|',
  ];
  const folders = names.map((name) => encodeBranch(name) as string);
  assert.equal(new Set(folders.map((name) => name.toLowerCase())).size, names.length);
  for (const [index, name] of names.entries()) {
    const folder = folders[index] as string;
    assert.equal(decodeBranch(folder), name, folder);
    assert.match(folder, /^@[A-Za-z0-9._+~^-]+$/);
  }
  assert.equal(encodeBranch('x'.repeat(300)), null);
  for (const other of ['main', '@', '@a~41', '@Main', '@main^1', '@a..b', '@main^zz']) {
    assert.equal(decodeBranch(other), null, other);
  }
});

test('patterns match branch names with any characters for a star', () => {
  assert.ok(matches('release/1.0.0', ['release/*']));
  assert.ok(matches('MOODLE_405_STABLE', ['MOODLE_*_STABLE']));
  assert.ok(!matches('releases/1', ['release/*']));
  assert.ok(!matches('a.b', ['a?b']));
});

test('the branch keys need folders and are checked', () => {
  const text = (extra: string): string => `version: 1\n${extra}`;
  const parsed = parseStoreConfig(
    text('layout: folders\nbranches: [main, "release/*"]\nmaxBranches: 3\nowner: h/o\n'),
  );
  assert.deepEqual(parsed.branches, ['main', 'release/*']);
  assert.equal(parsed.maxBranches, 3);
  for (const wrong of [
    'branches: protected\n',
    'owner: h/o\n',
    'layout: flat\n',
    'layout: folders\nbranches: all\n',
    'layout: folders\nmaxBranches: 0\n',
    'projects: {a: {url: "https://h/o/a", branch: main, branches: protected}}\n',
  ]) {
    assert.throws(() => parseStoreConfig(text(wrong)), { code: 'config.invalid' }, wrong);
  }
});
