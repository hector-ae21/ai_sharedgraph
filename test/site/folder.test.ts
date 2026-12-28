import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { inspectTarget, installPage, stagingFolder } from '../../src/site/folder.js';
import { MARKER } from '../../src/site/page.js';
import { folder } from '../support/sandbox.js';

/** Writes a page of the given files into a folder that was looked at. */
async function write(path: string, names: string[], mark: string): Promise<void> {
  const target = await inspectTarget(path);
  const staging = await stagingFolder(target);
  for (const name of names) writeFileSync(join(staging, name), mark);
  const html = `${MARKER}<meta name="sharedgraph-files" content="${names.join(' ')}">${mark}`;
  writeFileSync(join(staging, 'index.html'), html);
  await installPage(staging, target, [...names, 'index.html']);
}

const read = (path: string): string => readFileSync(path, 'utf8');

test('a folder that holds something else is refused and left as it is', async () => {
  const path = folder();
  writeFileSync(join(path, 'notes.txt'), 'mine');
  await assert.rejects(inspectTarget(path), { code: 'usage.invalid' });
  writeFileSync(join(path, 'index.html'), '<meta name="generator" content="other">');
  await assert.rejects(inspectTarget(path), { code: 'usage.invalid' });
  await assert.rejects(inspectTarget(join(path, 'notes.txt')), { code: 'usage.invalid' });
  assert.deepEqual(readdirSync(path).sort(), ['index.html', 'notes.txt']);
});

test('a new folder, an empty one and a former page are written; only own files go', async () => {
  const path = join(folder(), 'deep', 'page');
  mkdirSync(join(path, '..'), { recursive: true });
  await write(path, ['data/0.js', 'data/1.js', 'data/2.js'], 'one');
  writeFileSync(join(path, 'CNAME'), 'mine');
  writeFileSync(join(path, 'data', 'keep.txt'), 'mine');
  await write(path, ['data/0.js', 'data/1.js'], 'two');
  assert.deepEqual(readdirSync(path).sort(), ['CNAME', 'assets', 'data', 'index.html']);
  assert.deepEqual(readdirSync(join(path, 'data')).sort(), ['0.js', '1.js', 'keep.txt']);
  assert.equal(read(join(path, 'data', '1.js')), 'two');
  const empty = folder();
  await write(empty, ['data/0.js'], 'new');
  assert.equal(read(join(empty, 'data', '0.js')), 'new');
});

test('a list of files that was edited cannot reach outside the folder', async () => {
  const base = folder();
  const path = join(base, 'page');
  mkdirSync(path);
  writeFileSync(join(base, 'victim.js'), 'mine');
  const html = `${MARKER}<meta name="sharedgraph-files" content="../victim.js data/../../victim.js">`;
  writeFileSync(join(path, 'index.html'), html);
  await write(path, ['data/0.js'], 'x');
  assert.equal(read(join(base, 'victim.js')), 'mine');
});

test('a file that was not written by Sharedgraph is not written over', async () => {
  const path = folder();
  await write(path, ['data/0.js'], 'one');
  writeFileSync(join(path, 'data', '1.js'), 'mine');
  await assert.rejects(write(path, ['data/0.js', 'data/1.js'], 'two'), { code: 'usage.invalid' });
  assert.equal(read(join(path, 'data', '1.js')), 'mine');
  assert.equal(read(join(path, 'data', '0.js')), 'one');
});

test('a write that fails half way leaves the former page whole', async () => {
  const path = folder();
  await write(path, ['data/0.js', 'data/1.js'], 'one');
  const target = await inspectTarget(path);
  const staging = await stagingFolder(target);
  writeFileSync(join(staging, 'data', '0.js'), 'two');
  await assert.rejects(installPage(staging, target, ['data/0.js', 'data/missing.js']), {
    code: 'ENOENT',
  });
  assert.equal(read(join(path, 'data', '0.js')), 'one');
  assert.equal(read(join(path, 'data', '1.js')), 'one');
  assert.ok(existsSync(join(path, 'index.html')));
  assert.ok(!readdirSync(path).some((name) => name.startsWith('.sharedgraph-old')));
});
