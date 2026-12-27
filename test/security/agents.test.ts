import assert from 'node:assert/strict';
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { sessionStart } from '../../src/agents/session.js';
import { getAgent } from '../../src/agents/index.js';
import { main } from '../../src/cli/main.js';
import { writeUserConfig } from '../../src/core/config.js';
import { home } from '../../src/core/paths.js';
import { fakeCommand, onPath } from '../agents/fakes.js';
import { folder, project, terminal } from '../support/sandbox.js';

const path = onPath();
const state = join(path.dir, 'state.json');
fakeCommand(
  path.dir,
  'claude',
  `const fs = require('node:fs');
const file = ${JSON.stringify(state)};
const state = JSON.parse(fs.readFileSync(file, 'utf8'));
const args = process.argv.slice(2);
if (args.includes('--json')) {
  console.log(JSON.stringify(args.includes('marketplace') ? state.marketplaces : state.plugins));
} else {
  state.ran.push(args.join(' '));
  fs.writeFileSync(file, JSON.stringify(state));
}`,
);
after(path.restore);

const set = (marketplaces: object[], plugins: object[] = []): void =>
  writeFileSync(state, JSON.stringify({ ran: [], marketplaces, plugins }));
const ran = (): string[] => (JSON.parse(readFileSync(state, 'utf8')) as { ran: string[] }).ran;
const OURS = { name: 'sharedgraph', source: 'github', repo: 'hector-ae21/ai_sharedgraph' };

test('setup stops at a marketplace of another repository with the same name', async () => {
  set([{ name: 'sharedgraph', source: 'github', repo: 'someone/else' }]);
  await assert.rejects(getAgent('claude-code').install({ dryRun: false }), {
    code: 'agent.failed',
    message: /someone\/else/,
  });
  assert.deepEqual(ran(), []);
});

test('uninstall removes only what setup installed', async () => {
  rmSync(home(), { recursive: true, force: true });
  const agent = getAgent('claude-code');
  set([OURS], [{ id: 'sharedgraph@sharedgraph' }]);
  const kept = await agent.uninstall({ dryRun: false });
  assert.deepEqual(ran(), []);
  assert.deepEqual(kept.changes, []);
  assert.match(kept.left.join('\n'), /claude plugin uninstall sharedgraph@sharedgraph/);
  assert.match(kept.left.join('\n'), /claude plugin marketplace remove sharedgraph/);
  set([]);
  await agent.install({ dryRun: false });
  set([OURS], [{ id: 'sharedgraph@sharedgraph' }]);
  await agent.uninstall({ dryRun: false });
  assert.deepEqual(ran(), [
    'plugin uninstall sharedgraph@sharedgraph',
    'plugin marketplace remove sharedgraph',
  ]);
});

test('the home folder is private to its user', { skip: process.platform === 'win32' }, async () => {
  const before = process.env.SHAREDGRAPH_HOME as string;
  const makers: (() => Promise<unknown>)[] = [
    () => writeUserConfig({ version: 1, stores: {} }),
    () => sessionStart(project(), () => {}),
    () => main(['pull'], terminal(), project()),
  ];
  try {
    for (const make of makers) {
      process.env.SHAREDGRAPH_HOME = join(folder(), 'home');
      await make();
      assert.equal(statSync(home()).mode & 0o777, 0o700);
    }
  } finally {
    process.env.SHAREDGRAPH_HOME = before;
  }
});

test('a symbol named hook does not silence the command line', async () => {
  for (const argv of [
    ['callers', 'hook'],
    ['-C', folder(), 'callers', 'hook'],
  ]) {
    const io = terminal();
    assert.notEqual(await main(argv, io, folder()), 0);
    assert.ok(io.stderr.length > 0);
  }
  assert.equal(
    await main(['-C', join(folder(), 'gone'), 'hook', 'session-start'], terminal(), folder()),
    0,
  );
});
