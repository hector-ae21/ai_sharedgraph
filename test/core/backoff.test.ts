import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionStart } from '../../src/agents/session.js';
import { main } from '../../src/cli/main.js';
import { writeUserConfig } from '../../src/core/config.js';
import { noteRefresh, refreshDue } from '../../src/core/backoff.js';
import { newStore } from '../storage/fixtures.js';
import { project, terminal } from '../support/sandbox.js';

const HOUR = 3_600_000;

test('a failed refresh waits an hour, then a day, and a success ends the wait', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const key = 'example.invalid/acme/waits';
  assert.equal(await refreshDue(key), true);
  await noteRefresh(key, false);
  assert.equal(await refreshDue(key), false);
  await noteRefresh(key, false);
  t.mock.timers.tick(HOUR);
  assert.equal(await refreshDue(key), true, 'a repeat inside the wait does not lengthen it');
  await noteRefresh(key, false);
  t.mock.timers.tick(23 * HOUR);
  assert.equal(await refreshDue(key), false);
  t.mock.timers.tick(HOUR);
  assert.equal(await refreshDue(key), true);
  await noteRefresh(key, false);
  await noteRefresh(key, true);
  assert.equal(await refreshDue(key), true);
});

test('a pull that finds no graph stops the background refresh of the project', async () => {
  const root = project('https://example.invalid/acme/quiet.git');
  await writeUserConfig({ version: 1, stores: { 'example.invalid/acme': await newStore() } });
  const refreshed: string[] = [];
  const start = () => sessionStart(root, (folder) => void refreshed.push(folder));
  await start();
  assert.equal(refreshed.length, 1);
  assert.equal(await main(['pull'], terminal(), root), 3);
  await start();
  assert.equal(refreshed.length, 1);
  await writeUserConfig({ version: 1, stores: {} });
});

test('pull --under notes a project that fails, and a dry run notes nothing', async () => {
  const root = project('https://example.invalid/acme/under.git');
  await writeUserConfig({
    version: 1,
    stores: { 'example.invalid/acme': 'https://127.0.0.1:1/graphs.git' },
  });
  const key = 'example.invalid/acme/under';
  await main(['pull', '--under', root, '--dry-run'], terminal(), root);
  assert.equal(await refreshDue(key), true);
  assert.equal(await main(['pull', '--under', root], terminal(), root), 1);
  assert.equal(await refreshDue(key), false);
  await writeUserConfig({ version: 1, stores: {} });
});
