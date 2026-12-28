import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { keepPrivate } from '../../src/core/private.js';
import { folder } from '../support/sandbox.js';

/** The permissions of a folder, as the system writes them. */
function permissions(path: string): string {
  if (process.platform !== 'win32') return String(statSync(path).mode);
  return execFileSync('icacls', [path], { encoding: 'utf8' });
}

function at(path: string): void {
  process.env.SHAREDGRAPH_HOME = path;
}

/** Whether others can reach a folder: its mode, or inherited entries on Windows. */
function open(path: string): boolean {
  if (process.platform !== 'win32') return (statSync(path).mode & 0o077) !== 0;
  return execFileSync('icacls', [path], { encoding: 'utf8' }).includes('(I)');
}

test('the home folder and what it holds are private to their user', async () => {
  const home = join(folder(), 'home');
  at(home);
  assert.equal(await keepPrivate(), 'absent');
  assert.ok(!existsSync(home));
  mkdirSync(join(home, 'graphs'), { recursive: true });
  writeFileSync(join(home, 'config.yml'), 'version: 1\n');
  chmodSync(home, 0o755);
  assert.equal(await keepPrivate(), 'private');
  assert.equal(open(home), false);
  if (process.platform === 'win32') {
    assert.equal(open(join(home, 'config.yml')), true);
    const rules = execFileSync('icacls', [join(home, 'config.yml')], { encoding: 'utf8' });
    assert.doesNotMatch(rules, /Everyone|Users:|Authenticated/);
  }
  assert.equal(await keepPrivate(), 'private');
});

test('a folder that holds other things keeps its permissions', async () => {
  const home = folder();
  writeFileSync(join(home, 'mine.txt'), '');
  chmodSync(home, 0o755);
  at(home);
  const before = permissions(home);
  assert.equal(await keepPrivate(), 'shared');
  assert.equal(permissions(home), before);
});
