import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { withLock } from '../../src/core/locks.js';
import { lockFile } from '../../src/core/paths.js';
import '../support/sandbox.js';

function hold(name: string, content: string): string {
  const path = lockFile(name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
}

test('tasks of one lock never overlap', async () => {
  let running = 0;
  const task = async (): Promise<number> => {
    assert.equal((running += 1), 1);
    await delay(20);
    return (running -= 1);
  };
  await Promise.all([1, 2, 3, 4].map(() => withLock('same', task)));
  assert.ok(!existsSync(lockFile('same')));
});

test('a lock is released when the task fails', async () => {
  await assert.rejects(
    withLock('fails', () => Promise.reject(new Error('no'))),
    /no/,
  );
  assert.ok(!existsSync(lockFile('fails')));
});

test('a live lock is busy', async () => {
  hold('live', JSON.stringify({ pid: process.pid, host: hostname() }));
  await assert.rejects(
    withLock('live', async () => 1, { waitMs: 100 }),
    { code: 'lock.busy' },
  );
});

test('the lock of a dead process and an abandoned file are taken over', async () => {
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  hold('dead', JSON.stringify({ pid: dead, host: hostname() }));
  assert.equal(await withLock('dead', async () => 1, { waitMs: 2000 }), 1);
  const path = hold('empty', '');
  utimesSync(path, new Date(0), new Date(0));
  assert.equal(await withLock('empty', async () => 2, { waitMs: 2000 }), 2);
});
