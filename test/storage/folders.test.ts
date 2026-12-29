import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { storeDir } from '../../src/core/paths.js';
import { GRAPHS_README } from '../../src/storage/folders.js';
import { openGitStore, prepareGitStore } from '../../src/storage/git-store.js';
import { folder, gitIn } from '../support/sandbox.js';
import { bundle, folders, server, url } from './graphs.js';

const paths = (repository: string): string[] =>
  gitIn(repository, 'ls-tree', '-r', '--name-only', 'graphs').split('\n');

const commitsOf = (repository: string): string =>
  gitIn(repository, 'rev-list', '--count', 'graphs');

async function storeWith(urls: Record<string, string>, extra = {}) {
  const repository = server();
  await prepareGitStore(repository, folders(urls, extra));
  return { repository, store: await openGitStore(repository) };
}

test('graphs go to folders of one branch without history', async () => {
  const { repository, store } = await storeWith(
    { shop: url('shop'), api: url('shop/api'), web: url('web') },
    { owner: 'example.invalid/acme' },
  );
  assert.deepEqual(await store.list(), []);
  const shop = await store.publish('shop', bundle('shop'), null);
  await store.publish('api', bundle('api'), null);
  await store.publish('shop', bundle('shop', { branch: 'release/1.0' }), null);
  await store.publish('shop', bundle('shop', { branch: 'Release/1.0' }), null);

  assert.deepEqual(paths(repository), [
    'README.md',
    'shop/@Release~2f1.0^1/graph.json.gz',
    'shop/@Release~2f1.0^1/meta.json',
    'shop/@main/graph.json.gz',
    'shop/@main/meta.json',
    'shop/@release~2f1.0/graph.json.gz',
    'shop/@release~2f1.0/meta.json',
    'shop/api/@main/graph.json.gz',
    'shop/api/@main/meta.json',
  ]);
  assert.equal(commitsOf(repository), '1');
  assert.equal(gitIn(repository, 'show', 'graphs:README.md'), GRAPHS_README.trim());
  assert.equal(GRAPHS_README.trim().split('\n').length, 2);
  assert.equal(shop, gitIn(repository, 'rev-parse', 'graphs:shop/@main'));
  assert.deepEqual(
    (await store.list()).map(({ project, branch }) => `${project} ${branch}`),
    ['api main', 'shop main', 'shop Release/1.0', 'shop release/1.0'],
  );
  assert.equal((await store.find('shop'))?.revision, shop);
  assert.equal((await store.find('shop', 'release/1.0'))?.meta?.branch, 'release/1.0');
  assert.equal(await store.find('web'), null);
  const destination = join(folder(), 'copy');
  await store.fetch('shop', destination, undefined, undefined, 'Release/1.0');
  assert.match(readFileSync(join(destination, 'meta.json'), 'utf8'), /"Release\/1\.0"/);
  const readme = gitIn(repository, 'show', 'main:README.md');
  assert.match(readme, /## shop\n\n[^\n]*\n[^\n]*\n\| \[api\]\(\.\.\/graphs\/shop\/api\)/);
  assert.equal(gitIn(repository, 'rev-list', '--count', 'main'), '1');

  await assert.rejects(store.publish('shop', bundle('shop'), null), { code: 'store.conflict' });
  await assert.rejects(store.remove('shop', 'b'.repeat(40), 'main'), { code: 'store.conflict' });
  await store.remove('shop', shop, 'main');
  assert.equal(await store.find('shop'), null);
  assert.deepEqual(
    (await store.graphs('shop')).map((graph) => graph.branch),
    ['Release/1.0', 'release/1.0'],
  );
});

test('a graph in the folder of another branch is refused', async () => {
  const { repository, store } = await storeWith({ app: url('app') });
  await store.publish('app', bundle('app'), null);
  const tree = gitIn(repository, 'rev-parse', 'graphs:example.invalid/acme/app/@main');
  const nest = (name: string, child: string): string =>
    execFileSync('git', ['mktree'], {
      cwd: repository,
      input: `040000 tree ${child}\t${name}\n`,
      encoding: 'utf8',
    }).trim();
  const root = ['@release', 'app', 'acme', 'example.invalid'].reduce(
    (child, name) => nest(name, child),
    tree,
  );
  gitIn(
    repository,
    'update-ref',
    'refs/heads/graphs',
    gitIn(repository, 'commit-tree', root, '-m', 'x'),
  );
  const found = await store.find('app', 'release');
  assert.equal(found?.problem, 'graph.corrupt');
  await assert.rejects(store.fetch('app', join(folder(), 'c'), undefined, undefined, 'release'), {
    code: 'graph.corrupt',
  });
});

test('a graph of a project that moved or is not listed is still found by its name', async () => {
  const { repository, store } = await storeWith(
    { app: url('old/app'), gone: url('gone') },
    { owner: 'example.invalid/acme' },
  );
  await store.publish('app', bundle('app'), null);
  await store.publish('gone', bundle('gone'), null);
  const config = await store.readConfig();
  delete config.projects['gone'];
  config.projects['app'] = { url: url('new/app'), branch: 'main' };
  await store.writeConfig(config, 'move');
  assert.deepEqual(
    (await store.list()).map((graph) => graph.project),
    ['app', 'gone'],
  );
  const moved = await store.find('app');
  assert.ok(moved?.meta);
  await store.publish('app', bundle('app', { commit: 'c'.repeat(40) }), moved.revision);
  assert.ok(paths(repository).includes('new/app/@main/meta.json'));
  assert.ok(!paths(repository).some((path) => path.startsWith('old/')));
  const gone = await store.find('gone');
  await store.remove('gone', gone?.revision as string, 'main');
  assert.ok(!paths(repository).some((path) => path.startsWith('gone/')));
});

test('publishers in two processes all succeed', async (t) => {
  const names = Array.from({ length: 12 }, (_, at) => `p${at}`);
  const urls = Object.fromEntries(names.map((name) => [name, url(name)]));
  const { repository, store } = await storeWith(urls);
  const bundles = names.map((name) => `${name}=${bundle(name).dir}`);
  const script = fileURLToPath(new URL('./publisher.js', import.meta.url));
  const run = (graphs: string[]): Promise<{ code: number | null; err: string }> =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [script, repository, ...graphs], {
        env: { ...process.env, SHAREDGRAPH_HOME: folder() },
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let err = '';
      child.stderr.on('data', (chunk) => (err += String(chunk)));
      child.on('close', (code) => resolve({ code, err }));
    });
  const results = await Promise.all([run(bundles.slice(0, 6)), run(bundles.slice(6))]);
  for (const { code, err } of results) assert.equal(code, 0, err);
  assert.deepEqual(
    (await store.list()).map((graph) => graph.project),
    [...names].sort(),
  );
  assert.equal(commitsOf(repository), '1');
  t.diagnostic(`${names.length} projects from 2 processes`);
});

test('a push the server could not take is tried again', async () => {
  const { repository, store } = await storeWith({ app: url('app') });
  const marker = join(repository, 'refused').replaceAll('\\', '/');
  writeFileSync(
    join(repository, 'hooks', 'update'),
    `#!/bin/sh\ntest -f '${marker}-'"$(basename "$1")" && exit 0\n: > '${marker}-'"$(basename "$1")"\n` +
      'echo "unable to migrate objects to permanent storage" >&2\nexit 1\n',
    { mode: 0o755 },
  );
  const config = await store.readConfig();
  await store.publish('app', bundle('app'), null);
  config.signatures = 'warn';
  await store.writeConfig(config, 'warn');
  assert.ok(existsSync(`${marker}-graphs`) && existsSync(`${marker}-main`));
  assert.equal((await store.find('app'))?.meta?.project.name, 'app');
  assert.equal((await store.readConfig()).signatures, 'warn');
});

/** A store of many projects, each with a graph of its own random content. */
async function crowded(count: number, size: number) {
  const names = Array.from({ length: count }, (_, at) => `project${at}`);
  const urls = Object.fromEntries(names.map((name) => [name, url(name)]));
  const { repository } = await storeWith(urls, { owner: 'example.invalid/acme' });
  const seed = await openGitStore(repository);
  await seed.publish(names[0] as string, bundle(names[0] as string), null);
  const meta = gitIn(repository, 'rev-parse', `graphs:${names[0]}/@main/meta.json`);
  let stream = 'commit refs/heads/graphs\ncommitter t <t@example.invalid> 0 +0000\ndata 1\nx\n';
  for (const name of names) {
    stream += `M 100644 ${meta} ${name}/@main/meta.json\n`;
    const content = Array.from({ length: size }, () =>
      String.fromCharCode(33 + Math.floor(Math.random() * 90)),
    ).join('');
    stream += `M 100644 inline ${name}/@main/graph.json.gz\ndata ${size}\n${content}\n`;
  }
  gitIn(repository, 'update-ref', '-d', 'refs/heads/graphs');
  execFileSync('git', ['fast-import', '--quiet'], { cwd: repository, input: stream });
  return { repository, names };
}

function objects(repository: string): number {
  const found = gitIn(repository, 'count-objects', '-v');
  const of = (key: string): number => Number(new RegExp(`^${key}: (\\d+)`, 'm').exec(found)?.[1]);
  return of('count') + of('in-pack');
}

function kilobytes(repository: string): number {
  const found = gitIn(repository, 'count-objects', '-v');
  const of = (key: string): number => Number(new RegExp(`^${key}: (\\d+)`, 'm').exec(found)?.[1]);
  return of('size') + of('size-pack');
}

const blobsOf = (repository: string): Set<string> =>
  new Set(
    gitIn(
      repository,
      'cat-file',
      '--batch-all-objects',
      '--batch-check=%(objectname) %(objecttype)',
    )
      .split('\n')
      .filter((line) => line.endsWith(' blob'))
      .map((line) => line.split(' ')[0] as string),
  );

test('one folder of a store of 200 projects is pushed without the others', async (t) => {
  const { repository, names } = await crowded(200, 20_000);
  const graphs = gitIn(repository, 'ls-tree', '-r', 'graphs')
    .split('\n')
    .filter((line) => line.endsWith('graph.json.gz'))
    .map((line) => line.split(/\s+/)[2] as string);
  const at = pathToFileURL(repository).href;
  const store = await openGitStore(at);
  const current = await store.find('project7');
  assert.ok(current);
  const before = objects(repository);
  const size = kilobytes(repository);
  await store.publish('project7', bundle('project7'), current.revision);
  const client = `${storeDir(at)}-graphs`;
  const held = blobsOf(client);
  const others = graphs.filter((sha) => held.has(sha));
  t.diagnostic(
    `store ${size} KiB, client fetched ${kilobytes(client)} KiB in ${objects(client)} objects, ` +
      `server received ${objects(repository) - before} objects, ${names.length} projects`,
  );
  assert.deepEqual(others, []);
  assert.ok(objects(repository) - before <= 8, 'only the new folder and the trees above it');
  assert.ok(kilobytes(client) < size / 10);
});

test('a server without partial fetch is read with a full one', async () => {
  const repository = folder();
  gitIn(repository, 'init', '--quiet', '--bare', '--initial-branch=main');
  await prepareGitStore(repository, folders({ app: url('app'), web: url('web') }));
  const at = pathToFileURL(repository).href;
  const store = await openGitStore(at);
  await store.publish('app', bundle('app'), null);
  await store.publish('web', bundle('web'), null);
  await store.fetch('web', join(folder(), 'copy'));
  assert.equal((await store.list()).length, 2);
});

test('a filtered store keeps a remote of its own, whatever the user configured', async (t) => {
  const config = process.env.GIT_CONFIG_GLOBAL as string;
  const elsewhere = join(folder(), 'elsewhere');
  for (const remote of ['store', 'origin']) {
    gitIn(folder(), 'config', '--file', config, `remote.${remote}.url`, elsewhere);
    gitIn(folder(), 'config', '--file', config, `remote.${remote}.pushurl`, elsewhere);
  }
  t.after(() => {
    for (const remote of ['store', 'origin']) {
      gitIn(folder(), 'config', '--file', config, '--remove-section', `remote.${remote}`);
    }
  });
  const { repository, store } = await storeWith({ app: url('app') });
  const first = await store.publish('app', bundle('app'), null);
  await (await openGitStore(repository)).publish('app', bundle('app', { branch: 'dev' }), null);

  const local = `${storeDir(resolve(repository))}-graphs`;
  rmSync(local, { recursive: true, force: true, maxRetries: 10 });

  const again = await openGitStore(repository);
  await again.publish('app', bundle('app', { commit: 'b'.repeat(40) }), first);
  await again.fetch('app', join(folder(), 'copy'), undefined, undefined, 'dev');
  const recorded = gitIn(local, 'config', '--local', '--get-regexp', '^remote\\.');
  assert.match(recorded, /^remote\.sharedgraph-store\.promisor true$/m);
  assert.doesNotMatch(recorded, /url|\//);
  assert.equal(gitIn(local, 'for-each-ref', 'refs/remotes/sharedgraph-store/'), '');
});
