import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFixture, STORE_URL } from './executable-fixture.mjs';

const image = process.argv[2];
if (!image) throw new Error('Usage: node scripts/verify-image.mjs <image> [platform]');
const platform = process.argv[3] ? ['--platform', process.argv[3]] : [];
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const { version, bin } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const [command] = Object.keys(bin);
const workspace = await realpath(await mkdtemp(join(tmpdir(), `${command}-image-`)));

try {
  const { project, store } = await createFixture(workspace, (args, cwd, env) =>
    spawnSync(process.execPath, [join(root, 'bin', `${command}.js`), ...args], {
      cwd,
      env,
      encoding: 'utf8',
    }),
  );
  await readable(workspace);

  assert.equal(docker([image, '--version']), version);
  assert.notEqual(docker(['--entrypoint', 'id', image, '-u']), '0', 'the image runs as root');

  const mounted = [
    '--volume',
    `${project}:/work:ro`,
    '--volume',
    `${store}:/store.git:ro`,
    '--env',
    'GIT_CONFIG_COUNT=1',
    '--env',
    'GIT_CONFIG_KEY_0=url.file:///store.git.insteadOf',
    '--env',
    `GIT_CONFIG_VALUE_0=${STORE_URL}`,
  ];
  const script = [
    `${command} pull`,
    `${command} status`,
    `${command} callers helper`,
    `${command} site --out /tmp/site`,
    'test -s /tmp/site/assets/app.js',
  ].join(' && ');
  const answered = docker([...mounted, '--entrypoint', 'sh', image, '-c', script]);
  assert.match(answered, /main/);

  const served = docker(
    [
      ...mounted,
      '--interactive',
      '--entrypoint',
      'sh',
      image,
      '-c',
      `${command} pull >&2; ${command} mcp`,
    ],
    [
      { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } },
      { id: 2, method: 'tools/call', params: { name: 'callers', arguments: { name: 'helper' } } },
    ]
      .map((message) => `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
      .join(''),
  );
  const answers = served.split('\n').map((line) => JSON.parse(line));
  assert.equal(answers.find(({ id }) => id === 1).result.serverInfo.version, version);
  assert.match(answers.find(({ id }) => id === 2).result.content[0].text, /main/);

  console.log(`Verified ${image}.`);
} finally {
  await rm(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}

/** Lets the user of the image read what belongs to the user of this computer. */
async function readable(folder) {
  await chmod(folder, 0o755);
  for (const entry of await readdir(folder, { withFileTypes: true, recursive: true })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isSymbolicLink()) continue;
    await chmod(path, entry.isDirectory() ? 0o755 : 0o644).catch((error) => {
      if (process.platform !== 'win32') throw error;
    });
  }
}

function docker(args, input) {
  const result = spawnSync('docker', ['run', '--rm', ...platform, ...args], {
    input,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout.trim();
}
