import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { git, run, runDetached } from '../../src/core/exec.js';
import { folder } from '../support/sandbox.js';

test('arguments reach the program as they are, without a shell', async () => {
  const value = '$(whoami); & "quoted" %PATH%';
  const result = await run(process.execPath, [
    '-e',
    'process.stdout.write(process.argv[1])',
    value,
  ]);
  assert.equal(result.code, 0);
  assert.equal(result.stdout.toString(), value);
});

test('input and variables are passed, and the exit code is returned', async () => {
  const program =
    'process.stdin.pipe(process.stderr); process.stdout.write(process.env.EXTRA); process.exitCode = 4';
  const result = await run(process.execPath, ['-e', program], {
    input: 'in',
    env: { EXTRA: 'yes' },
  });
  assert.deepEqual([result.code, result.stdout.toString(), result.stderr], [4, 'yes', 'in']);
});

test('an undefined variable is removed, and git never asks for credentials', async () => {
  process.env.SHAREDGRAPH_PROBE = 'set';
  const program = 'process.stdout.write(String(process.env.SHAREDGRAPH_PROBE))';
  const result = await run(process.execPath, ['-e', program], {
    env: { SHAREDGRAPH_PROBE: undefined },
  });
  delete process.env.SHAREDGRAPH_PROBE;
  assert.equal(result.stdout.toString(), 'undefined');
  const shown = await git([
    '-c',
    'alias.probe=!echo $GCM_INTERACTIVE $GIT_TERMINAL_PROMPT',
    'probe',
  ]);
  assert.equal(shown, 'never 0');
});

test('limits and missing programs reject', async () => {
  await assert.rejects(
    run(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { timeoutMs: 100 }),
    /exceeded/,
  );
  await assert.rejects(
    run(process.execPath, ['-e', 'process.stdout.write("x".repeat(100))'], { maxBytes: 10 }),
    /more than/,
  );
  await assert.rejects(run('sharedgraph-no-such-program', []), { code: 'ENOENT' });
});

test('a detached program runs on its own, and a missing one is ignored', async () => {
  const cwd = folder();
  runDetached('sharedgraph-no-such-program', [], { cwd });
  runDetached(process.execPath, ['-e', 'require("node:fs").writeFileSync("done", "x")'], { cwd });
  for (let tries = 0; tries < 200 && !existsSync(join(cwd, 'done')); tries += 1) await delay(50);
  assert.ok(existsSync(join(cwd, 'done')));
  await delay(200);
});

test('git returns trimmed text and reports failures without credentials', async () => {
  const cwd = folder();
  assert.match(await git(['--version'], { cwd }), /^git version \S+/);
  await assert.rejects(
    git(['ls-remote', '--', 'https://user:s3cret@[bad/x'], { cwd }),
    (error: Error & { code?: string }) =>
      error.code === 'git.failed' && !error.message.includes('s3cret'),
  );
});
