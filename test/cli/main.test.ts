import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { main, packageVersion } from '../../src/cli/main.js';
import { commands } from '../../src/cli/commands/index.js';
import { folder, terminal } from '../support/sandbox.js';

async function cli(argv: string[], cwd = folder()) {
  const io = terminal();
  const code = await main(argv, io, cwd);
  return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
}

test('help lists every command and each one has its own', async () => {
  const help = await cli([]);
  assert.equal(help.code, 0);
  for (const { name } of commands) {
    assert.ok(help.out.includes(name), name);
    const own = await cli([...name.split(' '), '--help']);
    assert.equal(own.code, 0);
    assert.match(own.out, /^Usage: sharedgraph /);
  }
});

test('the version is the one of the package', async () => {
  assert.equal((await cli(['--version'])).out, packageVersion());
});

test('wrong usage exits 2 with a code and a hint', async () => {
  for (const argv of [
    ['nope'],
    ['status', 'extra'],
    ['add'],
    ['callers', 'x', '--limit', '0'],
    ['init', 'https://user:s3cret@example.invalid/acme/graphs'],
    ['add', 'https://example.invalid/acme/app', '--model', 'gpt'],
    ['measure', 'q.yml'],
    ['measure', 'q.yml', '--out', 'o', '--model', 'm', '--max-usd', '0'],
    ['measure', 'q.yml', '--out', 'o', '--model', 'm', '--max-usd', '1', '--mode', 'x'],
    ['measure', 'q.yml', '--out', 'o', '--model', 'm', '--max-usd', '1', '--held-out', 'x'],
  ]) {
    const result = await cli(argv);
    assert.equal(result.code, 2, argv.join(' '));
    assert.match(result.err, /^usage\.invalid: .+\nhint: .+$/);
    assert.ok(!result.err.includes('s3cret'));
  }
});

test('measure shows the plan and runs nothing without agreement', async () => {
  const cwd = folder();
  writeFileSync(
    join(cwd, 'q.yml'),
    'questions:\n  - { id: one, project: ., prompt: who calls main, expected: [start] }\n' +
      '  - { id: two, project: ., prompt: who calls start, expected: [main], held_out: true }\n',
  );
  const argv = ['measure', 'q.yml', '--out', 'out', '--model', 'm', '--max-usd', '1'];
  const dry = await cli([...argv, '--dry-run'], cwd);
  assert.equal(dry.code, 0, dry.err);
  assert.match(dry.err, /"runs": 6/);
  for (const which of ['only', 'exclude']) {
    const part = await cli([...argv, '--held-out', which, '--dry-run'], cwd);
    assert.match(part.err, /"runs": 3/);
  }
  assert.equal((await cli(argv, cwd)).code, 2);
  assert.ok(!existsSync(join(cwd, 'out')));
});

test('setup and uninstall change nothing when no agent is installed', async () => {
  const path = process.env.PATH;
  process.env.PATH = folder();
  try {
    const setup = await cli(['setup', '--dry-run']);
    assert.equal(setup.code, 0, setup.err);
    assert.match(setup.out, /claude: not found/);
    for (const command of ['setup', 'uninstall']) {
      const { out } = await cli([command, '--dry-run', '--json']);
      const { agents } = JSON.parse(out) as { agents: { id: string }[] };
      assert.deepEqual(
        agents.map(({ id }) => id),
        ['claude', 'codex', 'cursor', 'gemini', 'copilot'],
      );
    }
    assert.match((await cli(['uninstall', '--dry-run'])).out, /Nothing to remove/);
  } finally {
    process.env.PATH = path;
  }
});

test('a command that needs a project says so outside one', async () => {
  for (const argv of [['status'], ['pull'], ['build'], ['publish'], ['callers', 'main']]) {
    const result = await cli(argv);
    assert.equal(result.code, 1, argv.join(' '));
    assert.match(result.err, /^project\.unknown: /);
  }
});

test('the hook exits 0 and prints nothing when something is wrong', async () => {
  const result = await cli(['hook', 'session-start', '--unknown']);
  assert.deepEqual(result, { code: 0, out: '', err: '' });
});
