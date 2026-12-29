import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { executableTarget, tar } from './executable-target.mjs';

/** Distributions as they are published, with no library added. */
const systems = [
  'debian:12-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c',
  'ubuntu:22.04@sha256:f8094bc50f643efc04935a4bc01e4050c7e117cfaefc6653c8215aa876f7762f',
  'fedora:45@sha256:a7d72ba2745b100a3351087472e5ee7b2450af7cf331e7673007e3817612839c',
];

const handshake = `${JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-11-25', capabilities: {} },
})}\n`;

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const [command] = Object.keys(manifest.bin);
const archive = resolve(
  process.argv[2] ?? join(root, 'build', 'executables', executableTarget(manifest).archive),
);
const workspace = await mkdtemp(join(tmpdir(), `${command}-linux-`));

try {
  const extraction = spawnSync(tar, ['-xzf', archive, '-C', workspace], { encoding: 'utf8' });
  assert.equal(extraction.status, 0, extraction.stderr || String(extraction.error));
  await chmod(workspace, 0o755);

  for (const system of systems) {
    assert.equal(run(system, ['--version']), manifest.version);
    const answer = JSON.parse(run(system, ['mcp'], handshake));
    assert.equal(answer.result.serverInfo.version, manifest.version);
    console.log(`Verified ${command} on ${system.split('@')[0]}.`);
  }
} finally {
  await rm(workspace, { recursive: true, force: true });
}

function run(system, args, input) {
  const result = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--interactive',
      '--network',
      'none',
      '--env',
      'HOME=/tmp',
      '--volume',
      `${workspace}:/opt/verify:ro`,
      system,
      `/opt/verify/${command}`,
      ...args,
    ],
    { input, encoding: 'utf8' },
  );
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${system}: ${result.stderr || result.stdout}`);
  return result.stdout.trim();
}
