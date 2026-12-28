import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { ciJob } from '../../src/ci/jobs.js';
import { packageVersion } from '../../src/core/version.js';
import { bare } from '../storage/fixtures.js';
import { folder, gitIn } from '../support/sandbox.js';
import { cli, refuse, storeOf } from '../sync/fixtures.js';

const PATHS = {
  github: '.github/workflows/sharedgraph.yml',
  gitea: '.gitea/workflows/sharedgraph.yml',
  gitlab: '.gitlab-ci.yml',
} as const;

const show = (store: string, path: string): string => gitIn(store, 'show', `main:${path}`);

test('init --ci writes the scheduled job of each platform in the store', async () => {
  const store = bare();
  for (const [platform, path] of Object.entries(PATHS)) {
    const written = await cli(['init', store, '--ci', platform]);
    assert.equal(written.code, 0, written.err);
    assert.match(written.out, new RegExp(`Wrote ${path.replaceAll('.', '\\.')}`));
    assert.match(written.out, /SHAREDGRAPH_READ_TOKEN/);
    const content = show(store, path);
    assert.ok(content.includes(`sharedgraph@${packageVersion()}`));
    assert.ok(content.includes('graphifyy==0.9.134'));
    assert.ok(content.includes('sharedgraph sync "$STORE_URL"'));
    assert.ok(parse(content));
    const commits = gitIn(store, 'rev-list', '--count', 'main');
    assert.match((await cli(['init', store, '--ci', platform])).out, /Already there/);
    assert.equal(gitIn(store, 'rev-list', '--count', 'main'), commits);
  }
  assert.ok(show(store, 'sharedgraph.yml'));
  assert.ok(show(store, PATHS.github), 'the other jobs are kept');
});

test('the GitHub job passes the workflow policy of this repository', () => {
  const root = folder();
  const { path, content } = ciJob('github', '0.2.0');
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
  const checked = spawnSync(process.execPath, [resolve('scripts/verify-workflows.mjs'), root], {
    encoding: 'utf8',
  });
  assert.equal(checked.status, 0, checked.stderr);
});

test('a dry run writes nothing and a file that is not ours is left alone', async () => {
  const store = bare();
  const planned = await cli(['init', store, '--ci', 'gitlab', '--dry-run', '--json']);
  assert.equal(planned.code, 0, planned.err);
  assert.equal(JSON.parse(planned.out).ci.state, 'created');
  assert.equal(gitIn(store, 'for-each-ref'), '');

  assert.equal((await cli(['init', store])).code, 0);
  const work = folder();
  gitIn(work, 'clone', '--quiet', store, '.');
  writeFileSync(join(work, '.gitlab-ci.yml'), 'mine: {}\n');
  gitIn(work, 'add', '.');
  gitIn(work, 'commit', '--quiet', '-m', 'own pipeline');
  gitIn(work, 'push', '--quiet', 'origin', 'main');
  for (const extra of [[], ['--dry-run']]) {
    const refused = await cli(['init', store, '--ci', 'gitlab', ...extra]);
    assert.equal(refused.code, 1);
    assert.match(refused.err, /^store\.conflict: .*did not write/);
  }
  assert.equal(show(store, '.gitlab-ci.yml'), 'mine: {}');
});

test('init --ci reports a refused push, a store out of reach and an unknown platform', async () => {
  const store = bare();
  assert.equal((await cli(['init', store])).code, 0);
  refuse(store, 'refs/heads/main');
  const denied = await cli(['init', store, '--ci', 'github']);
  assert.equal(denied.code, 1);
  assert.match(denied.err, /^store\.denied: /);
  const offline = await cli(['init', 'https://127.0.0.1:1/acme/graphs.git', '--ci', 'github']);
  assert.match(offline.err, /^store\.offline: /);
  assert.equal((await cli(['init', store, '--ci', 'jenkins'])).code, 2);
});

/**
 * Runs the sign-in lines of a generated job as they are, with `sync` replaced by
 * questions to Git about which token and address it would use. No network.
 */
function signedIn(server: string, repository: string) {
  const { content } = ciJob('gitlab', '0.2.0');
  const from = content.indexOf('export STORE_SERVER="${STORE_SERVER%/}"');
  const lines = content
    .slice(from)
    .split('\n')
    .map((line) => line.trim());
  const setup = lines.slice(0, lines.indexOf('sharedgraph sync "$STORE_URL"'));
  const dir = folder();
  writeFileSync(
    join(dir, 'job.sh'),
    ['set -euo pipefail', ...setup, 'eval "$QUESTION"', ''].join('\n'),
  );
  const ask = (question: string, input = ''): string =>
    spawnSync('git', ['-c', 'alias.job=!bash job.sh', 'job'], {
      cwd: dir,
      input,
      encoding: 'utf8',
      env: {
        ...process.env,
        STORE_SERVER: server,
        STORE_REPOSITORY: repository,
        STORE_TOKEN: 'write',
        SHAREDGRAPH_READ_TOKEN: 'read',
        QUESTION: question,
        GIT_TERMINAL_PROMPT: '0',
        GIT_ASKPASS: '',
      },
    }).stdout;
  return {
    token: (url: string): string =>
      /^password=(.*)$/m.exec(ask('git credential fill', `url=${url}\n\n`))?.[1] ?? '',
    address: (url: string): string => ask(`git ls-remote --get-url '${url}'`).trim(),
    store: (): string => ask('echo "$STORE_URL"').trim(),
  };
}

test('each token is only given to its repository on the server of the store', () => {
  const server = 'https://git.example.invalid';
  const job = signedIn(server, 'acme/graphs');
  assert.equal(job.store(), `${server}/acme/graphs.git`);
  assert.equal(job.token(`${server}/acme/graphs.git`), 'write');
  assert.equal(job.token(`${server}/acme/graphs`), 'write');
  assert.equal(job.token(`${server}/acme/app.git`), 'read');
  assert.equal(job.token(`${server}/other/graphs.git`), 'read');
  assert.equal(job.token('https://other.example.invalid/acme/graphs.git'), '');
  assert.equal(job.address('git@git.example.invalid:acme/app.git'), `${server}/acme/app.git`);
  assert.equal(job.address('ssh://git@git.example.invalid/acme/app.git'), `${server}/acme/app.git`);
});

test('a server under a path of its host gets the same tokens', () => {
  const server = 'https://example.invalid:8443/tools/git';
  const job = signedIn(`${server}/`, 'group/sub/graphs');
  assert.equal(job.store(), `${server}/group/sub/graphs.git`);
  assert.equal(job.token(`${server}/group/sub/graphs.git`), 'write');
  assert.equal(job.token(`${server}/group/sub/graphs`), 'write');
  assert.equal(job.token(`${server}/group/sub/app.git`), 'read');
  assert.equal(job.token('https://example.invalid:8443/group/sub/graphs.git'), '');
  assert.equal(job.token('https://example.invalid:8443/elsewhere/app.git'), '');
  assert.equal(job.address('git@example.invalid:group/sub/app.git'), `${server}/group/sub/app.git`);
});

test('the job writes the signing key to a file only when it is given one', () => {
  const { content } = ciJob('github', '0.3.0');
  assert.match(content, /SIGNING_KEY: \$\{\{ secrets\.SHAREDGRAPH_SIGNING_KEY \}\}/);
  const lines = content.split('\n').map((line) => line.trim());
  const start = lines.indexOf('if [ -n "${SIGNING_KEY:-}" ]; then');
  const script = [
    'set -euo pipefail',
    ...lines.slice(start, lines.indexOf('fi', start) + 1),
    'if [ -n "${SHAREDGRAPH_SIGNING_KEY:-}" ]; then od -An -c "$SHAREDGRAPH_SIGNING_KEY"; rm "$SHAREDGRAPH_SIGNING_KEY"; fi',
    '',
  ];
  const dir = folder();
  writeFileSync(join(dir, 'job.sh'), script.join('\n'));
  const written = (key: string): string => {
    const env: NodeJS.ProcessEnv = { ...process.env, SIGNING_KEY: key };
    delete env.SHAREDGRAPH_SIGNING_KEY;
    const result = spawnSync('git', ['-c', 'alias.job=!bash job.sh', 'job'], {
      cwd: dir,
      encoding: 'utf8',
      env,
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.replace(/\s+/g, ' ').trim();
  };
  assert.equal(written('a\r\nb'), 'a \\n b \\n');
  assert.equal(written(''), '');
});

test('the job installs the engines the store uses', async () => {
  const store = await storeOf(['app'], { engine: 'codebase-memory-mcp' });
  assert.equal((await cli(['init', store, '--ci', 'github'])).code, 0);
  const both = show(store, PATHS.github);
  assert.match(both, /Install codebase-memory-mcp, graphify and Sharedgraph/);
  assert.match(both, /sha256sum -c -/);
  assert.match(both, />> "\$GITHUB_PATH"/);
  assert.ok(both.includes('graphifyy==0.9.134'));
  assert.ok(parse(both));
  for (const platform of ['github', 'gitlab', 'gitea'] as const) {
    const { content } = ciJob(platform, '0.6.0', ['codebase-memory-mcp']);
    assert.ok(content.includes('/releases/download/v0.13.0/'));
    assert.doesNotMatch(content, /graphifyy|setup-python|python/);
    assert.ok(parse(content));
  }
  assert.throws(() => ciJob('github', '0.6.0', ['other']), { code: 'engine.missing' });
});
