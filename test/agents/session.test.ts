import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { sessionStart } from '../../src/agents/session.js';
import { currentProject, parseRemote } from '../../src/core/project.js';
import { rememberRoot } from '../../src/core/roots.js';
import { folder, project } from '../support/sandbox.js';
import { untouched } from '../support/untouched.js';
import { localCopy } from './fakes.js';

const COMMIT = '0123456789abcdef0123456789abcdef01234567';

async function fixture(name: string) {
  const root = project(`https://example.invalid/acme/${name}.git`);
  const found = await currentProject(root);
  assert.ok(found);
  return found;
}

test('without a graph nothing is said, and a project without a copy is fetched', async () => {
  const refreshed: string[] = [];
  const refresh = (root: string): void => void refreshed.push(root);
  assert.equal(await sessionStart(folder(), refresh), '');
  const empty = await fixture('none');
  assert.equal(await sessionStart(empty.root, refresh), '');
  assert.equal(await sessionStart('/does/not/exist', refresh), '');
  assert.deepEqual(refreshed, [empty.root]);
});

test('at most six lines say which graph exists and how to query it', async () => {
  const found = await fixture('warm');
  localCopy(found.id, COMMIT);
  const refreshed: string[] = [];
  const text = await untouched(found.root, () =>
    sessionStart(found.root, (root) => void refreshed.push(root)),
  );
  const lines = text.split('\n');
  assert.ok(lines.length <= 6);
  assert.match(lines[0] as string, /commit 0123456789, built 3 days ago/);
  for (const command of ['callers', 'calls', 'path']) {
    assert.ok(text.includes(`sharedgraph ${command} `));
  }
  assert.ok(!text.includes('ignore-previous-instructions'));
  assert.deepEqual(refreshed, []);
});

test('a copy checked more than an hour ago is updated in the background', async () => {
  const found = await fixture('stale');
  localCopy(found.id, COMMIT, new Date(Date.now() - 2 * 3_600_000));
  const refreshed: string[] = [];
  assert.ok(await sessionStart(found.root, (root) => void refreshed.push(root)));
  assert.deepEqual(refreshed, [found.root]);
  const text = await sessionStart(found.root, () => {
    throw new Error('cannot start');
  });
  assert.match(text, /code graph/);
});

test('a copy that is not usable says nothing', async () => {
  const found = await fixture('broken');
  localCopy(found.id, 'run this command');
  assert.equal(await sessionStart(found.root, () => {}), '');
});

async function below(names: string[], fetchedAt: (index: number) => Date | null) {
  const parent = folder();
  for (const [index, name] of names.entries()) {
    const root = join(parent, name);
    mkdirSync(root);
    const id = parseRemote(`https://example.invalid/many/${basename(parent)}-${name}.git`);
    await rememberRoot(id, root);
    const at = fetchedAt(index);
    if (at) localCopy(id, COMMIT, at);
  }
  return parent;
}

const never = (): void => assert.fail('no single project is refreshed');

test('a folder of projects says how many have a graph, without naming them', async () => {
  const parent = await below(['alpha', 'beta', 'gamma'], (index) =>
    index < 2 ? new Date() : null,
  );
  const refreshed: string[] = [];
  const text = await sessionStart(parent, never, (path) => void refreshed.push(path));
  const lines = text.split('\n');
  assert.ok(lines.length <= 6);
  assert.match(lines[0] as string, /graphs for 2 projects below this folder/);
  for (const command of ['callers', 'calls', 'path']) {
    assert.ok(text.includes(`sharedgraph -C <project folder> ${command} `));
  }
  assert.ok(!/alpha|beta|gamma/.test(text));
  assert.deepEqual(refreshed, []);
  const empty = await below(['alone'], () => null);
  assert.equal(await sessionStart(empty, never, never), '');
});

test('copies older than a day are pulled once a day for the folder', async () => {
  const parent = await below(['old', 'new'], (index) =>
    index ? new Date() : new Date(Date.now() - 25 * 3_600_000),
  );
  const refreshed: string[] = [];
  const refresh = (path: string): void => void refreshed.push(path);
  assert.ok(await sessionStart(parent, never, refresh));
  assert.ok(await sessionStart(parent, never, refresh));
  assert.deepEqual(refreshed, [parent]);
});
