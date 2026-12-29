import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { SharedgraphError } from '../../src/core/errors.js';
import { openGitStore, prepareGitStore } from '../../src/storage/git-store.js';
import { protectedBranches } from '../../src/sync/hosts.js';
import type { StoreConfig, SyncOutcome } from '../../src/types/index.js';
import { bare } from '../storage/fixtures.js';
import { folders, server } from '../storage/graphs.js';
import { folder, gitIn } from '../support/sandbox.js';
import { cli, fakeGraphify, redirect } from './fixtures.js';

const TOKEN = 's3cret-token';
const graphify = fakeGraphify();
after(graphify.restore);

before(() => {
  const config = process.env.GIT_CONFIG_GLOBAL as string;
  const helper = `!f() { echo username=x; echo password=${TOKEN}; }; f`;
  gitIn(folder(), 'config', '--file', config, 'credential.helper', helper);
});

type Answer = (path: URL, response: ServerResponse) => void;

/** A web server that notes what it was asked and with which credential. */
async function web(t: TestContext, answer: Answer) {
  const seen: { path: string; authorization: string | undefined }[] = [];
  const listener = createServer((request, response) => {
    seen.push({ path: request.url ?? '', authorization: request.headers.authorization });
    answer(new URL(request.url ?? '', 'http://host'), response);
  });
  await new Promise<void>((done) => listener.listen(0, '127.0.0.1', done));
  t.after(() => listener.close());
  return { origin: `http://127.0.0.1:${(listener.address() as AddressInfo).port}`, seen };
}

const json = (response: ServerResponse, value: unknown, next?: string): void => {
  response.writeHead(200, {
    'content-type': 'application/json',
    ...(next ? { link: `<${next}>; rel="next"` } : {}),
  });
  response.end(JSON.stringify(value));
};

const status = (response: ServerResponse, code: number): void => {
  response.writeHead(code).end('{}');
};

test('the protected branches of GitHub Enterprise are read page by page', async (t) => {
  const host = await web(t, (url, response) => {
    if (url.pathname !== '/api/v3/repos/acme/app/branches') return status(response, 404);
    const page = url.searchParams.get('page') ?? '1';
    json(
      response,
      page === '1' ? [{ name: 'main' }] : [{ name: 'release/1.0' }],
      page === '1'
        ? `${host.origin}/api/v3/repos/acme/app/branches?protected=true&page=2`
        : undefined,
    );
  });
  const names = await protectedBranches(`${host.origin}/acme/app.git`, 'D:/store');
  assert.deepEqual(names, ['main', 'release/1.0']);
  const asked = host.seen.filter(({ path }) => path.startsWith('/api/v3'));
  assert.ok(asked.every(({ authorization }) => authorization === `Bearer ${TOKEN}`));
  assert.match(asked[0]?.path ?? '', /protected=true&per_page=100$/);
});

test('GitLab under a path of its host gives the protected ones', async (t) => {
  const host = await web(t, (url, response) => {
    if (url.pathname !== '/gitlab/api/v4/projects/group%2Fsub%2Fapp/repository/branches') {
      return status(response, 404);
    }
    json(response, [
      { name: 'main', protected: true },
      { name: 'work', protected: false },
    ]);
  });
  const names = await protectedBranches(`${host.origin}/gitlab/group/sub/app.git`, 'D:/store');
  assert.deepEqual(names, ['main']);
});

test('the read token of a job is sent to the host of the store only', async (t) => {
  const host = await web(t, (_url, response) => json(response, []));
  process.env.SHAREDGRAPH_READ_TOKEN = 'read-token';
  t.after(() => delete process.env.SHAREDGRAPH_READ_TOKEN);
  const url = `${host.origin}/acme/app.git`;
  await protectedBranches(url, `${host.origin}/acme/graphs.git`);
  await protectedBranches(url, 'https://elsewhere.invalid/acme/graphs.git');
  assert.deepEqual(
    host.seen.map(({ authorization }) => authorization),
    ['Bearer read-token', `Bearer ${TOKEN}`],
  );
});

test('failures of a host are told without the credential', async (t) => {
  let code = 401;
  const host = await web(t, (_url, response) => status(response, code));
  const url = `${host.origin}/acme/app.git`;
  for (const [answer, message] of [
    [401, /denied access/],
    [403, /denied access/],
    [404, /cannot be asked for/],
    [500, /answered 500/],
  ] as const) {
    code = answer;
    await assert.rejects(protectedBranches(url, 'D:/store'), (error: Error & { hint: string }) => {
      assert.match(error.message, message);
      assert.ok(!`${error.message} ${error.hint}`.includes(TOKEN));
      return true;
    });
  }
  await assert.rejects(protectedBranches('https://bitbucket.org/a/b', 'D:/s'), {
    hint: /by name or pattern/,
  });
  await assert.rejects(protectedBranches('http://example.invalid/a/b', 'D:/s'), /HTTPS/);
  await assert.rejects(protectedBranches('http://127.0.0.1:1/a/b', 'D:/s'), SharedgraphError);
});

test('a redirect or a next page on another host is not followed', async (t) => {
  const other = await web(t, (_url, response) => json(response, [{ name: 'main' }]));
  let next = false;
  const host = await web(t, (url, response) => {
    if (next) return json(response, [{ name: 'main' }], `${other.origin}/page2`);
    response.writeHead(302, { location: `${other.origin}${url.pathname}` }).end();
  });
  const url = `${host.origin}/acme/app.git`;
  await assert.rejects(protectedBranches(url, 'D:/s'), /redirected elsewhere/);
  next = true;
  await assert.rejects(protectedBranches(url, 'D:/s'), /whole list/);
  assert.deepEqual(other.seen, []);
});

test('github.com and gitlab.com are asked at their own addresses', async (t) => {
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    asked.push(url.href);
    const entries = [{ name: 'main', protected: true }];
    return new Response(JSON.stringify(entries), { status: 200 });
  });
  await protectedBranches('git@github.com:acme/app.git', 'D:/s');
  await protectedBranches('https://gitlab.com/a/b/c.git', 'D:/s');
  assert.deepEqual(asked, [
    'https://api.github.com/repos/acme/app/branches?protected=true&per_page=100',
    'https://gitlab.com/api/v4/projects/a%2Fb%2Fc/repository/branches?per_page=100',
  ]);
});

/** A repository served under `url`, with a main branch and a way to change branches. */
function repository(url: string) {
  const work = folder();
  const path = bare();
  gitIn(work, 'init', '--quiet', '--initial-branch=main');
  const commit = (file: string): void => {
    mkdirSync(dirname(join(work, file)), { recursive: true });
    writeFileSync(join(work, file), `${file}\n`);
    gitIn(work, 'add', file);
    gitIn(work, 'commit', '--quiet', '-m', file);
  };
  const push = (): void => void gitIn(work, 'push', '--quiet', '--force', '--all', path);
  commit('a.js');
  push();
  redirect(url, path);
  return {
    path,
    branch(name: string, file?: string): void {
      gitIn(work, 'checkout', '--quiet', '-b', name, 'main');
      if (file) commit(file);
      gitIn(work, 'checkout', '--quiet', 'main');
      push();
    },
    /** Makes a branch hold a README and nothing else, creating it when it is new. */
    strip(name: string): void {
      const exists = gitIn(work, 'branch', '--list', name) !== '';
      gitIn(work, 'checkout', '--quiet', ...(exists ? [name] : ['-b', name, 'main']));
      gitIn(work, 'rm', '--quiet', '-r', '.');
      commit('README.md');
      gitIn(work, 'checkout', '--quiet', 'main');
      push();
    },
    drop(name: string): void {
      gitIn(work, 'branch', '--quiet', '-D', name);
      gitIn(path, 'update-ref', '-d', `refs/heads/${name}`);
    },
  };
}

async function storeFor(url: string, extra: Partial<StoreConfig>) {
  const path = server();
  await prepareGitStore(path, folders({ app: url }, extra));
  const store = await openGitStore(path);
  const sync = async (...args: string[]) => {
    const result = await cli(['sync', path, '--json', ...args]);
    const data = JSON.parse(result.out) as { projects: SyncOutcome[] };
    return {
      ...result,
      outcomes: data.projects,
      states: Object.fromEntries(data.projects.map((o) => [o.branch ?? '-', o.state])),
    };
  };
  const published = async (): Promise<string[]> =>
    (await store.graphs('app')).map((graph) => graph.branch as string);
  return { path, store, sync, published };
}

test('sync keeps a graph for each selected branch and removes those that go', async () => {
  const url = 'https://example.invalid/b/app.git';
  const app = repository(url);
  app.branch('release/1.0', 'r.js');
  app.branch('release/Ñ', 'n.js');
  app.branch('release/same');
  app.branch('other', 'o.js');
  const { sync, published, store } = await storeFor(url, { branches: ['release/*'] });

  const planned = await sync('--dry-run');
  assert.equal(planned.code, 0, planned.err);
  assert.deepEqual(await published(), []);
  const runs = graphify.runs();
  const first = await sync();
  assert.equal(first.code, 0, first.out);
  assert.deepEqual(await published(), ['main', 'release/1.0', 'release/same', 'release/Ñ']);
  assert.equal(graphify.runs() - runs, 3, 'two branches at one commit are built once');
  assert.equal((await store.find('app', 'release/same'))?.meta?.branch, 'release/same');
  assert.equal(
    (await store.find('app', 'release/same'))?.meta?.commit,
    (await store.find('app'))?.meta?.commit,
  );
  assert.equal((await sync()).states['main'], 'current');
  assert.equal(graphify.runs() - runs, 3);

  app.drop('release/1.0');
  const dry = await sync('--dry-run');
  assert.equal(dry.states['release/1.0'], 'removable');
  assert.equal((await sync('--keep-removed')).states['release/1.0'], undefined);
  assert.equal((await published()).length, 4);
  const removed = await sync();
  assert.equal(removed.states['release/1.0'], 'removed');
  assert.deepEqual(await published(), ['main', 'release/same', 'release/Ñ']);

  const gone = await sync('--full');
  assert.equal(gone.code, 0);
  app.drop('release/same');
  app.drop('release/Ñ');
  await sync();
  assert.deepEqual(await published(), ['main']);
});

test('a branch with nothing to analyze is not a failure and loses its graph', async () => {
  const url = 'https://example.invalid/e/app.git';
  const app = repository(url);
  app.branch('release/1.0', 'r.js');
  app.strip('release/docs');
  const { sync, published, path } = await storeFor(url, { branches: ['release/*'] });

  const first = await sync();
  assert.equal(first.code, 0, first.out + first.err);
  assert.deepEqual(first.states, {
    main: 'published',
    'release/1.0': 'published',
    'release/docs': 'empty',
  });
  const head = gitIn(app.path, 'rev-parse', 'release/docs');
  assert.equal(first.outcomes.find(({ state }) => state === 'empty')?.commit, head);
  assert.deepEqual(await published(), ['main', 'release/1.0']);
  const text = await cli(['sync', path]);
  assert.equal(text.code, 0, text.err);
  assert.match(text.out, new RegExp(`^empty app release/docs ${head.slice(0, 10)}$`, 'm'));
  assert.match(text.out, /2 up to date, 1 empty, 0 failed$/);

  app.strip('release/1.0');
  assert.equal((await sync('--dry-run')).states['release/1.0'], 'available');
  assert.equal((await sync('--keep-removed')).states['release/1.0'], 'empty');
  assert.deepEqual(await published(), ['main', 'release/1.0']);
  const result = await sync();
  assert.equal(result.code, 0, result.out + result.err);
  assert.deepEqual(
    result.outcomes.filter(({ branch }) => branch === 'release/1.0').map(({ state }) => state),
    ['empty', 'removed'],
  );
  assert.deepEqual(await published(), ['main']);
});

test('the listed branch with nothing to analyze fails, a branch at its commit does not', async () => {
  const url = 'https://example.invalid/f/app.git';
  const app = repository(url);
  app.strip('release');
  gitIn(app.path, 'update-ref', 'refs/heads/main', 'refs/heads/release');
  const { sync, published } = await storeFor(url, { branches: ['release'] });
  const result = await sync();
  assert.equal(result.code, 1);
  assert.deepEqual(result.states, { main: 'failed', release: 'empty' });
  assert.match(result.outcomes[0]?.error ?? '', /^engine\.failed: .*graph is empty/);
  assert.deepEqual(await published(), []);
});

test('a branch the engine cannot build still fails and keeps its graph', async () => {
  const url = 'https://example.invalid/g/app.git';
  const app = repository(url);
  app.branch('release', 'r.js');
  const { sync, published } = await storeFor(url, { branches: ['release'] });
  await sync();
  app.drop('release');
  app.branch('release', 'broken');
  const result = await sync();
  assert.equal(result.code, 1);
  assert.equal(result.states['release'], 'failed');
  assert.deepEqual(await published(), ['main', 'release']);
});

test('the main branch is never removed, and its absence is told', async () => {
  const url = 'https://example.invalid/m/app.git';
  const app = repository(url);
  app.branch('release', 'r.js');
  const { sync, published } = await storeFor(url, { branches: ['release'] });
  await sync();
  gitIn(app.path, 'update-ref', '-d', 'refs/heads/main');
  const result = await sync();
  assert.equal(result.code, 0, result.out);
  assert.match(result.err, /no branch main any more/);
  assert.deepEqual(await published(), ['main', 'release']);
});

test('unprotecting removes a graph, but not when the host cannot be read', async (t) => {
  let names: string[] = ['main', 'release'];
  let code = 200;
  const host = await web(t, (url, response) => {
    if (!url.pathname.startsWith('/api/v3/')) return status(response, 404);
    if (code !== 200) return status(response, code);
    json(
      response,
      names.map((name) => ({ name })),
    );
  });
  const url = `${host.origin}/acme/app.git`;
  const app = repository(url);
  app.branch('release', 'r.js');
  app.branch('work', 'w.js');
  const { sync, published } = await storeFor(url, { branches: 'protected' });
  assert.equal((await sync()).code, 0);
  assert.deepEqual(await published(), ['main', 'release']);

  for (const failure of [401, 500, 404]) {
    code = failure;
    const result = await sync();
    assert.match(result.err, /no graph is removed/);
    assert.ok(!result.err.includes(TOKEN) && !result.out.includes(TOKEN));
  }
  code = 200;
  names = [];
  assert.match((await sync()).err, /no graph is removed/);
  assert.deepEqual(await published(), ['main', 'release']);

  names = ['main'];
  const result = await sync();
  assert.equal(result.states['release'], 'removed');
  assert.deepEqual(await published(), ['main']);
});

test('above the limit the main branch and the newest are taken', async () => {
  const url = 'https://example.invalid/l/app.git';
  const app = repository(url);
  process.env.GIT_COMMITTER_DATE = '2020-01-01T00:00:00Z';
  app.branch('v/old', 'o.js');
  process.env.GIT_COMMITTER_DATE = '2025-01-01T00:00:00Z';
  app.branch('v/new', 'n.js');
  delete process.env.GIT_COMMITTER_DATE;
  const { sync, published } = await storeFor(url, { branches: ['v/*'], maxBranches: 2 });
  const result = await sync();
  assert.match(result.err, /limit is 2/);
  assert.deepEqual(await published(), ['main', 'v/new']);
});

test('publish, pull, status, verify, remove and site name the branch', async () => {
  const url = 'https://example.invalid/n/app.git';
  const app = repository(url);
  app.branch('release', 'r.js');
  const { sync, path, published } = await storeFor(url, { branches: ['release'] });
  await sync();
  const root = folder();
  gitIn(root, 'clone', '--quiet', '--branch', 'main', app.path, '.');
  gitIn(root, 'remote', 'set-url', 'origin', 'git@example.invalid:n/app.git');
  const { writeUserConfig } = await import('../../src/core/config.js');
  await writeUserConfig({ version: 1, stores: { 'example.invalid/n': path } });
  const run = async (...argv: string[]) => {
    const result = await cli(argv, root);
    assert.equal(result.code, 0, `${argv.join(' ')}: ${result.err}`);
    return result.out;
  };

  assert.match(await run('pull', '--dry-run'), /and the graph of branch release/);
  const pulled = JSON.parse(await run('pull', '--json')) as { branches: { branch: string }[] };
  assert.deepEqual(
    pulled.branches.map(({ branch }) => branch),
    ['main', 'release'],
  );
  const state = JSON.parse(await run('status', '--json')) as {
    graph: { branch: string };
    store: { branches: unknown[] };
  };
  assert.equal(state.graph.branch, 'main');
  assert.equal(state.store.branches.length, 2);
  assert.match(await run('verify'), /ok app main \w+\nok app release/);
  assert.match(await run('verify', '--all'), /2 graphs: 0 with problems/);
  assert.match(await run('callers', 'a.js'), /^graph: branch main at/);
  const site = join(folder(), 'site');
  assert.match(await run('site', '--out', site), /published app/);

  assert.match(
    await run('remove', 'app', '--branch', 'release'),
    /Deleted the graph of app \(release\)/,
  );
  assert.deepEqual(await published(), ['main']);
  assert.match(
    await run('remove', 'app'),
    /Removed app from the list\nDeleted the graph of app \(main\)/,
  );
  assert.deepEqual(await published(), []);
  await writeUserConfig({ version: 1, stores: {} });
});
