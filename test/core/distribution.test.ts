import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { folder } from '../support/sandbox.js';

const json = (path: string): Record<string, unknown> =>
  JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;

test('server.json names the published package and its version', () => {
  const manifest = json('package.json');
  const server = json('server.json');
  const [published] = server['packages'] as Record<string, unknown>[];
  assert.equal(server['name'], manifest['mcpName']);
  assert.equal(server['version'], manifest['version']);
  assert.equal(published?.['identifier'], manifest['name']);
  assert.equal(published?.['version'], manifest['version']);
});

test('an image takes the tags of the lines its version is the highest of', async () => {
  const script = pathToFileURL(resolve('scripts/release-metadata.mjs')).href;
  const { imageTags } = (await import(script)) as {
    imageTags: (version: string, published: string[]) => string[];
  };
  const published = ['1.1.2', '1.2.0', '1.10.0', '2.0.0', '3.0.0-beta.1'];
  const cases: [string, string[]][] = [
    ['2.1.0', ['2.1.0', '2.1', '2', 'latest']],
    ['1.11.0', ['1.11.0', '1.11', '1']],
    ['1.2.1', ['1.2.1', '1.2']],
    ['1.1.1', ['1.1.1']],
  ];
  for (const [version, tags] of cases) assert.deepEqual(imageTags(version, published), tags);
});

/** The violations the workflow policy finds in a release workflow with these jobs. */
function policy(jobs: Record<string, object>): string {
  const root = folder();
  mkdirSync(join(root, '.github', 'workflows'), { recursive: true });
  const workflow = { permissions: {}, concurrency: { group: 'release' }, jobs };
  writeFileSync(join(root, '.github', 'workflows', 'release.yml'), JSON.stringify(workflow));
  const checked = spawnSync(process.execPath, [resolve('scripts/verify-workflows.mjs'), root], {
    encoding: 'utf8',
  });
  return checked.status === 0 ? '' : checked.stderr;
}

const job = (permissions: object, run?: string, environment?: string): object => ({
  'timeout-minutes': 5,
  permissions,
  ...(environment ? { environment } : {}),
  steps: run ? [{ run }] : [],
});
const TOKEN = { 'id-token': 'write' };
const publish = job({ ...TOKEN, contents: 'write' }, 'npm publish --ignore-scripts');
const registry = job(TOKEN, 'sha256sum --check');
const pypi = job(TOKEN, undefined, 'pypi');

test('only the publishing jobs may ask for an OIDC token', () => {
  assert.equal(policy({ publish, registry, pypi }), '');
  assert.match(policy({ registry }), /the job publish must have id-token: write/);
  assert.match(policy({ publish, other: job(TOKEN) }), /other: only publish, registry, pypi may/);
});

test('a job with an OIDC token publishes to one place and runs nothing else', () => {
  const writes = job({ ...TOKEN, packages: 'write' }, 'sha256sum --check');
  assert.match(policy({ publish, registry: writes }), /registry: must not also write packages/);
  const unchecked = job(TOKEN, 'curl https://example.invalid');
  assert.match(policy({ publish, registry: unchecked }), /must check the checksum/);
  const installs = job(TOKEN, 'sha256sum --check\nnpm ci');
  assert.match(policy({ publish, registry: installs }), /must not run: npm ci/);
  const twice = job(TOKEN, 'sha256sum --check\nnpm publish --ignore-scripts');
  assert.match(policy({ publish, registry: twice }), /only the job publish may run npm publish/);
  assert.match(policy({ publish, pypi: job(TOKEN, 'echo', 'pypi') }), /pypi: must run no script/);
  assert.match(policy({ publish, pypi: job(TOKEN) }), /must use the environment pypi/);
});

test('a job that can write packages installs no dependencies', () => {
  const image = job({ packages: 'write' }, 'npm ci --ignore-scripts');
  assert.match(policy({ publish, image }), /image: a job with packages: write must not run/);
});

test('a job may call a pinned workflow that only reads and receives no secrets', () => {
  const uses = `owner/repository/.github/workflows/check.yml@${'a'.repeat(40)}`;
  const call = { uses, permissions: { contents: 'read' } };
  assert.equal(policy({ publish, call }), '');
  const cases: [object, RegExp][] = [
    [{ ...call, uses: uses.replace(/@.*/, '@main') }, /must use a complete commit SHA/],
    [{ ...call, steps: [] }, /must not have steps/],
    [{ uses }, /permissions must be an explicit mapping/],
    [{ ...call, permissions: { contents: 'write' } }, /may only read/],
    [{ ...call, secrets: 'inherit' }, /must not pass secrets/],
  ];
  for (const [rejected, expected] of cases) {
    assert.match(policy({ publish, call: rejected }), expected);
  }
});
