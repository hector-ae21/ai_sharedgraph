import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createFixture, installCommand } from './executable-fixture.mjs';
import { executableTarget, tar } from './executable-target.mjs';

/** Stands in for Claude Code, installed with npm, which the executable starts with `node`. */
const claude = `#!/usr/bin/env node
console.log(process.argv.includes('--json') ? '[]' : '');
`;
const TOOLS = ['callers', 'calls', 'impact', 'path', 'status'];
const REFRESH_TIMEOUT_MS = 60_000;

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const target = executableTarget(manifest);
const workspace = await realpath(await mkdtemp(join(tmpdir(), `${target.command}-verify-`)));

try {
  const unpacked = join(workspace, 'unpacked');
  await mkdir(unpacked);
  const archive = join(root, 'build', 'executables', target.archive);
  const extraction = spawnSync(tar, ['-xf', archive, '-C', unpacked], { encoding: 'utf8' });
  assert.equal(extraction.status, 0, extraction.stderr || String(extraction.error));

  assert.deepEqual(
    (await readdir(unpacked)).sort(),
    [target.executable, 'LICENSE', 'THIRD_PARTY_LICENSES'].sort(),
  );
  assert.equal(
    await readFile(join(unpacked, 'LICENSE'), 'utf8'),
    await readFile(join(root, 'LICENSE'), 'utf8'),
  );
  const licenses = await readFile(join(unpacked, 'THIRD_PARTY_LICENSES'), 'utf8');
  for (const title of ['Node.js', ...Object.keys(manifest.dependencies)]) {
    assert.ok(licenses.includes(`\n${title} `), `THIRD_PARTY_LICENSES lacks ${title}`);
  }

  const program = join(unpacked, target.executable);
  const run = (command, args, cwd, env, input) => {
    const result = spawnSync(command, args, { cwd, env, input, encoding: 'utf8' });
    if (result.error) throw result.error;
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  const fixture = await createFixture(workspace, (args, cwd, env) => run(program, args, cwd, env));
  const { env, project } = fixture;
  const executable = (args, options = {}) => {
    const { cwd = project, variables = {}, input } = options;
    return run(program, args, cwd, { ...env, ...variables }, input);
  };
  const succeed = (args, options) => {
    const done = executable(args, options);
    assert.equal(done.status, 0, `${args.join(' ')}: ${done.stderr}${done.stdout}`);
    return done.stdout;
  };

  const ignored = { variables: { NODE_OPTIONS: '--require=/no-such-preload.js' } };
  assert.equal(succeed(['--version'], ignored), `${manifest.version}\n`);
  assert.equal(
    succeed(['--help']),
    run(process.execPath, [join(root, 'bin', `${target.command}.js`), '--help'], project, env)
      .stdout,
  );
  assert.match(succeed(['status']), /graph: [0-9a-f]+ \(up to date\)/);
  assert.match(succeed(['callers', 'helper']), /main/);

  verifyServer(succeed(['mcp'], { input: conversation(project) }));

  const site = join(workspace, 'site');
  succeed(['site', '--out', site]);
  for (const name of ['app.js', 'style.css', 'theme.js']) {
    assert.deepEqual(
      await readFile(join(site, 'assets', name)),
      await readFile(join(root, 'dist/site/client', name)),
    );
  }

  await verifyRefresh(fixture, executable);
  await verifySetup(fixture, succeed, executable);

  console.log(`Verified ${target.archive}.`);
} finally {
  await rm(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}

/** A first session on another computer starts the update that brings the graph. */
async function verifyRefresh({ clone }, executable) {
  const other = join(workspace, 'other');
  clone(other);
  const options = { cwd: other, variables: { SHAREDGRAPH_HOME: join(workspace, 'other-home') } };
  const hook = () => executable(['hook', 'session-start'], options);
  assert.deepEqual(hook(), { status: 0, stdout: '', stderr: '' });
  const deadline = Date.now() + REFRESH_TIMEOUT_MS;
  let said = '';
  while (!said) {
    assert.ok(Date.now() < deadline, 'the detached refresh brought no graph');
    await delay(500);
    said = hook().stdout;
  }
  assert.match(said, /^Sharedgraph has a code graph of this project/);
}

/** `setup` writes entries that start the executable itself, and starts what npm installed. */
async function verifySetup({ env, commands }, succeed, executable) {
  await installCommand(commands, 'claude', claude);
  const config = join(env.HOME, '.cursor', 'mcp.json');
  await mkdir(join(env.HOME, '.cursor'));
  const agents = ['--agent', 'claude', '--agent', 'cursor'];
  const installed = succeed(['setup', ...agents]);
  assert.match(installed, /Add the plugin marketplace/);
  const entry = JSON.parse(await readFile(config, 'utf8')).mcpServers.sharedgraph;
  assert.deepEqual(entry, {
    type: 'stdio',
    command: join(workspace, 'unpacked', target.executable),
    args: ['mcp'],
  });
  const served = spawnSync(entry.command, entry.args, {
    env,
    input: conversation(workspace),
    encoding: 'utf8',
  });
  assert.equal(served.status, 0, served.stderr);
  assert.ok(served.stdout.includes('"serverInfo"'));
  assert.equal(executable(['uninstall']).status, 0);
}

/** What a client sends: the handshake, the list of tools and one call. */
function conversation(cwd) {
  const messages = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list', params: {} },
    {
      id: 3,
      method: 'tools/call',
      params: { name: 'callers', arguments: { name: 'helper', cwd } },
    },
  ];
  return messages.map((message) => `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`).join('');
}

function verifyServer(output) {
  const answers = new Map(
    output
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .map((answer) => [answer.id, answer.result]),
  );
  assert.equal(answers.get(1).serverInfo.version, manifest.version);
  assert.deepEqual(
    answers
      .get(2)
      .tools.map(({ name }) => name)
      .sort(),
    TOOLS,
  );
  assert.equal(answers.get(3).isError, false);
  assert.match(answers.get(3).content[0].text, /main/);
}
