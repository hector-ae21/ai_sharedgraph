import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createGzip } from 'node:zlib';
import { writeUserConfig } from '../../src/core/config.js';
import { compress } from '../../src/storage/bundle.js';
import { openGitStore, prepareGitStore } from '../../src/storage/git-store.js';
import { resolveStore } from '../../src/storage/resolve.js';
import { folder, gitIn } from '../support/sandbox.js';
import { FOLDERS, CONFIG, GRAPH, bare, forge, meta, newStore, sha256 } from './fixtures.js';

const graphFiles = (content: Buffer) => [
  { name: 'graph.json.gz', content },
  { name: 'meta.json', content: JSON.stringify(meta({ 'graph.json.gz': content })) },
];

async function refused(
  entries: Parameters<typeof forge>[2],
  code: string,
  message = /./,
): Promise<void> {
  const repository = await newStore();
  forge(repository, 'app', entries);
  const store = await openGitStore(repository);
  const parent = folder();
  await assert.rejects(store.fetch('app', join(parent, 'copy')), { code, message });
  assert.deepEqual(readdirSync(parent), []);
}

function bomb(megabytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const zip = createGzip();
    const chunks: Buffer[] = [];
    zip.on('data', (chunk: Buffer) => chunks.push(chunk));
    zip.on('end', () => resolve(Buffer.concat(chunks)));
    zip.on('error', reject);
    const block = Buffer.alloc(1024 * 1024);
    let left = megabytes;
    const feed = (): void => {
      while (left > 0) {
        left -= 1;
        if (!zip.write(block)) {
          zip.once('drain', feed);
          return;
        }
      }
      zip.end();
    };
    feed();
  });
}

test('a new store has its configuration and a README', async () => {
  const repository = await newStore();
  const store = await openGitStore(repository);
  assert.deepEqual(await store.readConfig(), CONFIG);
  assert.deepEqual(await store.list(), []);
  assert.equal(await store.find('app'), null);
  assert.match(
    gitIn(repository, 'show', 'main:README.md'),
    FOLDERS
      ? /\| \[app\]\(\.\.\/graphs\/example\.invalid\/acme\/app\) \| main \| - \|/
      : /\| app \| main \| - \|/,
  );
  assert.equal(await prepareGitStore(repository, CONFIG), 'existing');
});

test('configuration changes are commits, and a stale one is refused', async () => {
  const repository = await newStore();
  const first = await openGitStore(repository);
  const second = await openGitStore(pathToFileURL(repository).href);
  const config = await first.readConfig();
  await second.readConfig();
  const added = { url: 'https://example.invalid/acme/web.git', branch: 'main' };
  await first.writeConfig({ ...config, projects: { ...config.projects, web: added } }, 'Add web');
  assert.equal(gitIn(repository, 'rev-list', '--count', 'main'), '2');
  await assert.rejects(second.writeConfig(config, 'Drop web'), { code: 'store.conflict' });
  await first.writeConfig(config, 'Drop web again');
  assert.deepEqual(await second.readConfig(), config);
});

test('a repository without a configuration is not a store', async () => {
  const store = await openGitStore(bare());
  await assert.rejects(store.readConfig(), { code: 'store.missing' });
});

test('an unreachable store is offline and an absent one is missing', async () => {
  const offline = await openGitStore('http://127.0.0.1:9/acme/graphs.git');
  await assert.rejects(offline.list(), { code: 'store.offline' });
  const absent = await openGitStore(join(folder(), 'nothing.git'));
  await assert.rejects(absent.list(), { code: 'store.missing' });
});

test('project names cannot leave the graph branches', async () => {
  const store = await openGitStore(await newStore());
  for (const name of ['../main', 'a/b', '..', '-x', 'x.lock', '']) {
    await assert.rejects(store.find(name), { code: 'usage.invalid' });
    await assert.rejects(store.fetch(name, join(folder(), 'copy')), { code: 'usage.invalid' });
  }
});

test('a graph is fetched, also over a previous copy', async () => {
  const repository = await newStore();
  forge(repository, 'app', graphFiles(GRAPH));
  const store = await openGitStore(repository);
  const parent = folder();
  const destination = join(parent, 'copy');
  await store.fetch('app', destination);
  const bundle = await store.fetch('app', destination);
  assert.equal(bundle.meta.project.name, 'app');
  assert.ok(existsSync(join(destination, 'graph.json.gz')));
  assert.deepEqual(readdirSync(parent), ['copy']);
});

test('corrupt gzip is refused', async () => {
  await refused(graphFiles(Buffer.from('not gzip')), 'graph.corrupt', /gzip/);
});

test('a wrong checksum is refused', async () => {
  const [, described] = graphFiles(GRAPH);
  const other = Buffer.from(GRAPH);
  other[9] = (other[9] ?? 0) ^ 1;
  await refused(
    [{ name: 'graph.json.gz', content: other }, described!],
    'graph.corrupt',
    /checksum/,
  );
});

test('oversized files are refused', async () => {
  await refused(
    [...graphFiles(GRAPH), { name: 'report.md', content: Buffer.alloc(5 * 1024 * 1024 + 1) }],
    'graph.corrupt',
  );
});

test('a graph that expands beyond the limit is refused', async () => {
  await refused(graphFiles(await bomb(513)), 'graph.corrupt', /expands/);
});

test('symbolic links, executables and other names are refused', async () => {
  const good = graphFiles(GRAPH);
  await refused(
    [...good, { name: 'report.md', content: '/etc/passwd', mode: '120000' }],
    'graph.corrupt',
  );
  await refused([...good, { name: 'report.md', content: 'x', mode: '100755' }], 'graph.corrupt');
  await refused([...good, { name: '..', content: 'x' }], 'graph.corrupt');
  await refused([...good, { name: 'run.sh', content: 'x' }], 'graph.corrupt');
  await refused([...good, { name: 'report.md', content: 'not listed' }], 'graph.corrupt');
});

test('an unknown format version is refused', async () => {
  const described = { ...meta({ 'graph.json.gz': GRAPH }), formatVersion: 2 };
  await refused(
    [
      { name: 'graph.json.gz', content: GRAPH },
      { name: 'meta.json', content: JSON.stringify(described) },
    ],
    'graph.version',
  );
});

test('a newer format and a corrupt graph are told apart', async () => {
  const repository = await newStore();
  forge(repository, 'app', [{ name: 'meta.json', content: '{"formatVersion":2}' }]);
  forge(repository, 'web', [{ name: 'meta.json', content: 'not json' }]);
  forge(repository, 'cli', [
    { name: 'graph.json.gz', content: Buffer.concat([GRAPH, GRAPH]) },
    { name: 'meta.json', content: JSON.stringify(meta({ 'graph.json.gz': GRAPH })) },
  ]);
  const store = await openGitStore(repository);
  assert.deepEqual(
    (await store.list()).map((graph) => [
      graph.project,
      FOLDERS ? (graph.meta?.branch ?? null) : graph.meta,
      graph.problem,
    ]),
    [
      ['app', null, 'graph.version'],
      FOLDERS ? ['cli', 'main', undefined] : ['cli', null, 'graph.corrupt'],
      ['web', null, 'graph.corrupt'],
    ],
  );
});

test('the graph is compressed to the same bytes everywhere', () => {
  const lines = Array.from({ length: 4000 }, (_, i) => `{"id":"node_${i}","label":"f${i % 97}()"}`);
  const content = Buffer.from(`{"nodes":[${lines.join(',')}],"links":[]}`);
  assert.equal(sha256(content), '86cef0e6c64cacfeb9f5462901b7e4b174cb88071b623118065d0c1d3460c4d1');
  assert.equal(
    sha256(compress(content)),
    '85bca776e9b3917586e076a5ec59db103572ee6d987c860ab0ba9caacf6dee74',
  );
});

test('no credential window opens', async (t) => {
  const server = createServer((_request, response) => {
    response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="test"' }).end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const scripts = folder();
  const marker = join(scripts, 'asked').replaceAll('\\', '/');
  const askpass = join(scripts, 'askpass.sh').replaceAll('\\', '/');
  writeFileSync(askpass, `#!/bin/sh\necho asked > '${marker}'\necho secret\n`, { mode: 0o755 });
  const previous = process.env.GIT_ASKPASS;
  process.env.GIT_ASKPASS = askpass;
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_ASKPASS;
    else process.env.GIT_ASKPASS = previous;
  });
  const { port } = server.address() as AddressInfo;
  const store = await openGitStore(`http://127.0.0.1:${port}/acme/graphs.git`);
  await assert.rejects(store.list(), { code: 'store.denied' });
  assert.equal(existsSync(marker), false);
});

test('the store is looked for over the protocol of the project remote first', async (t) => {
  const id = { host: 'ssh.test', owner: 'acme', name: 'app', key: 'ssh.test/acme/app' };
  const hosted = folder();
  gitIn(hosted, 'init', '--quiet', '--bare', '--initial-branch=main', 'acme/graphs.git');
  await prepareGitStore(join(hosted, 'acme', 'graphs.git'), CONFIG);
  const variables: Record<string, string> = { GIT_CONFIG_COUNT: '2' };
  ['git@ssh.test:', 'https://ssh.test/'].forEach((prefix, index) => {
    const base = index === 0 ? pathToFileURL(hosted).href : pathToFileURL(folder()).href;
    variables[`GIT_CONFIG_KEY_${index}`] = `url.${base}/.insteadOf`;
    variables[`GIT_CONFIG_VALUE_${index}`] = prefix;
  });
  Object.assign(process.env, variables);
  t.after(() => {
    for (const name of Object.keys(variables)) delete process.env[name];
  });
  const found = await resolveStore(id, { remote: 'git@ssh.test:acme/app.git' });
  assert.equal(found?.url, 'git@ssh.test:acme/graphs.git');
  assert.equal(await resolveStore(id), null);
});

test('the store of a project comes from config.yml or the graphs repository', async (t) => {
  const id = {
    host: 'example.test',
    owner: 'group/sub',
    name: 'app',
    key: 'example.test/group/sub/app',
  };
  const hosted = folder();
  gitIn(hosted, 'init', '--quiet', '--bare', '--initial-branch=main', 'group/graphs.git');
  await prepareGitStore(join(hosted, 'group', 'graphs.git'), CONFIG);
  const variables = {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `url.${pathToFileURL(hosted).href}/.insteadOf`,
    GIT_CONFIG_VALUE_0: 'https://example.test/',
  };
  Object.assign(process.env, variables);
  t.after(() => {
    for (const name of Object.keys(variables)) delete process.env[name];
  });

  assert.equal((await resolveStore(id))?.url, 'https://example.test/group/graphs.git');

  const later = { ...id, owner: 'other', key: 'example.test/other/app' };
  gitIn(hosted, 'init', '--quiet', '--bare', '--initial-branch=main', 'other/graphs.git');
  assert.equal(await resolveStore(later), null);
  await prepareGitStore(join(hosted, 'other', 'graphs.git'), CONFIG);
  assert.equal(await resolveStore(later), null, 'the answer is remembered');

  const empty = { ...id, owner: 'third', key: 'example.test/third/app' };
  gitIn(hosted, 'init', '--quiet', '--bare', '--initial-branch=main', 'third/graphs.git');
  assert.equal(await resolveStore(empty), null);
  await prepareGitStore('https://example.test/third/graphs.git', CONFIG);
  assert.equal((await resolveStore(empty))?.url, 'https://example.test/third/graphs.git');

  const configured = await newStore();
  await writeUserConfig({ version: 1, stores: { 'example.test/group': configured } });
  assert.equal((await resolveStore(id))?.url, configured);
});
