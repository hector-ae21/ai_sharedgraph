import assert from 'node:assert/strict';
import { closeSync, fstatSync, openSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { home } from '../../src/core/paths.js';
import { parseRemote } from '../../src/core/project.js';
import { knownRoots, rememberRoot } from '../../src/core/roots.js';
import { folder } from '../support/sandbox.js';

const id = parseRemote('https://example.invalid/acme/app');

function modified(path: string): number {
  const file = openSync(path, 'r');
  try {
    return fstatSync(file).mtimeMs;
  } finally {
    closeSync(file);
  }
}

test('checkouts are noted once, listed below a folder and forgotten when gone', async () => {
  const above = folder();
  const elsewhere = folder();
  await rememberRoot(id, above);
  await rememberRoot(id, elsewhere);
  const file = join(home(), 'roots.json');
  utimesSync(file, new Date(0), new Date(0));
  await rememberRoot(id, above);
  assert.equal(modified(file), 0);

  assert.deepEqual(await knownRoots(above), [{ id, root: above }]);
  if (process.platform === 'win32') {
    assert.equal((await knownRoots(above.toUpperCase())).length, 1);
  }
  assert.deepEqual(await knownRoots(`${above}-other`), []);

  rmSync(above, { recursive: true });
  assert.deepEqual(await knownRoots(above), []);
  assert.ok(!readFileSync(file, 'utf8').includes(JSON.stringify(above)));
  assert.equal((await knownRoots(elsewhere)).length, 1);
});

test('notes made at the same time are all kept', async () => {
  const folders = [folder(), folder(), folder(), folder()];
  await Promise.all(folders.map((path) => rememberRoot(id, path)));
  for (const path of folders) assert.equal((await knownRoots(path)).length, 1);
});
