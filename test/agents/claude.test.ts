import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { findExecutable } from '../../src/core/executable.js';
import { agents } from '../../src/agents/index.js';
import { claudeCode } from '../../src/agents/claude.js';
import { fakeCommand, onPath } from './fakes.js';

const path = onPath();
const state = join(path.dir, 'state.json');
const reset = (): void => writeFileSync(state, JSON.stringify({ ran: [], installed: false }));
reset();
fakeCommand(
  path.dir,
  'claude',
  `const fs = require('node:fs');
const file = ${JSON.stringify(state)};
const state = JSON.parse(fs.readFileSync(file, 'utf8'));
const args = process.argv.slice(2);
if (args.includes('--json')) {
  const entry = args.includes('marketplace') ? { name: 'sharedgraph', source: 'github', repo: 'hector-ae21/ai_sharedgraph' } : { id: 'sharedgraph@sharedgraph' };
  console.log(JSON.stringify(state.installed ? [entry] : []));
} else {
  state.ran.push(args.join(' '));
  fs.writeFileSync(file, JSON.stringify(state));
}`,
);
after(path.restore);

const ran = (): string[] => (JSON.parse(readFileSync(state, 'utf8')) as { ran: string[] }).ran;

test('a command installed by npm is found and started without a shell', () => {
  const found = findExecutable('claude');
  assert.ok(found);
  assert.ok([found.command, ...found.prefix].some((part) => part.startsWith(path.dir)));
  assert.equal(findExecutable('sharedgraph-not-installed'), null);
});

test('install adds the marketplace and the plugin, and a dry run changes nothing', async () => {
  const agent = claudeCode();
  assert.deepEqual(
    agents().map(({ name }) => name),
    ['claude', 'codex', 'cursor', 'gemini', 'copilot'],
  );
  assert.equal(await agent.detect(), true);
  const planned = await agent.install({ dryRun: true });
  assert.equal(planned.length, 2);
  assert.deepEqual(ran(), []);
  assert.deepEqual(await agent.install({ dryRun: false }), planned);
  assert.deepEqual(ran(), [
    'plugin marketplace add hector-ae21/ai_sharedgraph',
    'plugin install sharedgraph@sharedgraph',
  ]);
});

test('uninstall removes only what is there', async () => {
  const agent = claudeCode();
  reset();
  assert.deepEqual(await agent.uninstall({ dryRun: false }), { changes: [], left: [] });
  await agent.install({ dryRun: false });
  writeFileSync(state, JSON.stringify({ ran: [], installed: true }));
  assert.deepEqual(await agent.install({ dryRun: false }), []);
  assert.equal((await agent.uninstall({ dryRun: false })).changes.length, 2);
  assert.deepEqual(ran(), [
    'plugin uninstall sharedgraph@sharedgraph',
    'plugin marketplace remove sharedgraph',
  ]);
});
