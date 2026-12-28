import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseStoreConfig, writeUserConfig } from '../../src/core/config.js';
import { openGitStore } from '../../src/storage/git-store.js';
import { bare } from '../storage/fixtures.js';
import { cli } from '../sync/fixtures.js';
import { folder, gitIn, project } from '../support/sandbox.js';
import { untouched } from '../support/untouched.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DOCUMENT = `# Our projects
version: 1
defaults:
  exclude: ['*.svg'] # pictures
projects:
  # the service
  api:
    url: https://example.invalid/acme/api.git
    branch: main
  web:
    url: https://example.invalid/acme/web.git
    branch: main # the released one
  app:
    url: https://example.invalid/acme/app.git
    branch: main
`;

/** A store whose `sharedgraph.yml` is exactly this text. */
function written(text: string): string {
  const store = bare();
  const work = folder();
  gitIn(work, 'init', '--quiet', '--initial-branch=main');
  writeFileSync(join(work, 'sharedgraph.yml'), text);
  gitIn(work, 'add', '.');
  gitIn(work, 'commit', '--quiet', '-m', 'store');
  gitIn(work, 'push', '--quiet', store, 'main');
  return store;
}

const file = (store: string): string => `${gitIn(store, 'show', 'main:sharedgraph.yml')}\n`;

async function set() {
  const store = written(DOCUMENT);
  await writeUserConfig({ version: 1, stores: { 'example.invalid/acme': store } });
  const root = project();
  const run = (...argv: string[]) => untouched(root, () => cli(argv, root));
  return { store, run };
}

test('groups are added, listed and removed, and the file stays as written', async () => {
  const { store, run } = await set();
  assert.match((await run('group', 'list')).out, /^No group in /);

  const planned = await run('group', 'add', 'shop', 'api', 'web', '--dry-run');
  assert.equal(planned.out, 'Would add api, web to the group shop');
  assert.equal(file(store), DOCUMENT);

  const added = await run('group', 'add', 'shop', 'api', 'web', 'api', '--json');
  assert.equal(added.code, 0, added.err);
  assert.deepEqual(JSON.parse(added.out).added, ['api', 'web']);
  assert.equal(file(store), `${DOCUMENT}groups:\n  shop:\n    - api\n    - web\n`);
  assert.match((await run('group', 'add', 'SHOP', 'app')).out, /Added app to the group shop$/);
  assert.match((await run('group', 'add', 'shop', 'app')).out, /already has them/);
  await run('group', 'add', 'alone', 'web');
  assert.equal((await run('group', 'list')).out, 'shop: api, web, app\nalone: web');
  const listed = await run('group', 'list', '--json');
  assert.deepEqual(JSON.parse(listed.out).groups.alone, ['web']);

  assert.match((await run('group', 'remove', 'shop', 'app', '--dry-run')).out, /^Would remove app/);
  assert.equal(
    (await run('group', 'remove', 'shop', 'app')).out,
    'Removed app from the group shop',
  );
  assert.equal((await run('group', 'remove', 'shop', 'app')).code, 2);

  const removed = await run('remove', 'web');
  assert.equal(removed.code, 0, removed.err);
  const config = parseStoreConfig(file(store));
  assert.deepEqual(config.groups, { shop: ['api'] });
  assert.match(file(store), /# Our projects[^]*# pictures[^]*# the service/);
  assert.match(file(store), /exclude: \['\*\.svg'\]/);

  assert.equal((await run('group', 'remove', 'shop')).out, 'Removed the group shop');
  assert.doesNotMatch(file(store), /groups/);
  await writeUserConfig({ version: 1, stores: {} });
});

test('a group that cannot be saved is refused', async () => {
  const { store, run } = await set();
  assert.equal((await run('group', 'add', '../x', 'api')).code, 2);
  assert.match((await run('group', 'add', 'shop', 'none')).err, /^project\.unknown: /);
  assert.match((await run('group', 'remove', 'none')).err, /has no group none/);
  assert.equal((await run('group', 'add', 'shop')).code, 2);
  assert.equal(file(store), DOCUMENT);
  await writeUserConfig({ version: 1, stores: {} });
});

test('a group is not written over a file that changed meanwhile', async () => {
  const store = written(DOCUMENT);
  const first = await openGitStore(store);
  const second = await openGitStore(store);
  const config = await first.readConfig();
  await second.writeConfig({ ...(await second.readConfig()), allow: [] }, 'allow');
  await assert.rejects(first.writeConfig({ ...config, groups: { a: ['api'] } }, 'group'), {
    code: 'store.conflict',
  });
});
