import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { folder } from '../support/sandbox.js';

/** Run the command with the reader of one of its output streams already gone. */
function unread(argv: string[], closed: 'stdout' | 'stderr', input?: string) {
  const child = spawn(process.execPath, [resolve('bin/sharedgraph.js'), ...argv], {
    cwd: folder(),
    env: process.env,
    timeout: 30_000,
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => (stderr += String(chunk)));
  child[closed].destroy();
  if (input !== undefined) child.stdin.write(input);
  return new Promise<{ code: number | null; stderr: string }>((done) => {
    child.on('close', (code) => done({ code, stderr }));
  });
}

test('a reader that closes standard output ends the command quietly', async () => {
  assert.deepEqual(await unread(['--help'], 'stdout'), { code: 0, stderr: '' });
});

test('a reader that closes standard error leaves the exit code as it is', async () => {
  assert.equal((await unread(['nope'], 'stderr')).code, 2);
});

test('the server ends when its client stops reading, with its input still open', async () => {
  const ping = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`;
  assert.deepEqual(await unread(['mcp'], 'stdout', ping), { code: 0, stderr: '' });
});
