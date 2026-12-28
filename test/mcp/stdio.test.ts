import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { packageVersion } from '../../src/core/version.js';
import { graphed, meta, type Message } from './fixtures.js';

function session(argv: string[], cwd: string, input: string) {
  const child = spawn(process.execPath, [resolve('bin/sharedgraph.js'), ...argv], {
    cwd,
    env: process.env,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => (stdout += String(chunk)));
  child.stderr.on('data', (chunk) => (stderr += String(chunk)));
  child.stdin.end(input);
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((done) => {
    child.on('close', (code) => done({ code, stdout, stderr }));
  });
}

const line = (message: object): string => `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`;

test('the command serves a whole session and ends when its input closes', async () => {
  const root = await graphed('stdio');
  const input = [
    line({ id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } }),
    line({ method: 'notifications/initialized' }),
    'broken\n',
    line({
      id: 2,
      method: 'tools/call',
      params: { name: 'callers', arguments: { name: 'helper' } },
    }),
    line({ id: 3, method: 'server/discover', params: { _meta: meta() } }),
  ].join('');
  for (const argv of [['mcp'], ['mcp', '--json']]) {
    const result = await session(argv, root, input);
    assert.equal(result.code, 0, result.stderr);
    const messages = result.stdout
      .trimEnd()
      .split('\n')
      .map((text) => JSON.parse(text) as Message);
    assert.equal(messages.length, 4);
    assert.ok(messages.every((message) => message['jsonrpc'] === '2.0'));
    const byId = (id: number | null) => messages.find((message) => message['id'] === id);
    assert.equal(byId(1)?.['result'].serverInfo.version, packageVersion());
    assert.equal(byId(null)?.['error'].code, -32700);
    assert.match(byId(2)?.['result'].content[0].text, /main src\/app\.js:3/);
    assert.deepEqual(byId(3)?.['result'].supportedVersions, ['2026-07-28']);
  }
});

test('with nothing to read the command writes nothing', async () => {
  const result = await session(['mcp'], await graphed('silent'), '');
  assert.deepEqual([result.code, result.stdout], [0, '']);
});
