import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeUserConfig } from '../../src/core/config.js';
import { parseRemote } from '../../src/core/project.js';
import { compress } from '../../src/storage/bundle.js';
import { openGitStore } from '../../src/storage/git-store.js';
import { graphed } from '../mcp/fixtures.js';
import { meta } from '../storage/fixtures.js';
import { cli, storeOf, urlOf } from '../sync/fixtures.js';
import { folder } from '../support/sandbox.js';
import { untouched } from '../support/untouched.js';

/** Publishes a graph whose file `src/x.js` calls something named `helper`. */
async function publish(store: string, name: string): Promise<void> {
  const dir = folder();
  mkdirSync(dir, { recursive: true });
  const content = compress(
    Buffer.from(
      JSON.stringify({
        nodes: [
          { id: 'go', label: 'go()', source_file: 'src/x.js', source_location: 'L1' },
          { id: 'stub', label: 'helper', source_file: '' },
        ],
        links: [{ source: 'go', target: 'stub', relation: 'calls', source_file: 'src/x.js' }],
      }),
    ),
  );
  writeFileSync(join(dir, 'graph.json.gz'), content);
  const described = {
    ...meta({ 'graph.json.gz': content }),
    project: parseRemote(urlOf(name)),
    counts: { nodes: 2, edges: 1 },
  };
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(described));
  await (await openGitStore(store)).publish(name, { meta: described, dir }, null);
}

async function grouped() {
  const store = await storeOf(['grouped', 'web', 'empty']);
  const opened = await openGitStore(store);
  const config = await opened.readConfig();
  await opened.writeConfig({ ...config, groups: { all: ['grouped', 'web', 'empty'] } }, 'group');
  await publish(store, 'web');
  await writeUserConfig({ version: 1, stores: { 'example.invalid/acme': store } });
  const root = await graphed('grouped');
  const run = (...argv: string[]) => untouched(root, () => cli(['impact', ...argv], root));
  return { run };
}

test('impact reads the other projects of a group and goes on without the missing', async () => {
  const { run } = await grouped();
  const answered = await run('helper', '--group', 'all');
  assert.equal(answered.code, 0, answered.err);
  assert.match(answered.out, /\n1 main src\/app\.js:3\n/);
  assert.match(answered.out, /name only [^\n]*\nweb: go src\/x\.js:1 calls helper\n/);
  assert.match(answered.out, /empty: not read, graph\.missing: There is no graph for /);
  assert.doesNotMatch(answered.out, /grouped: /);
  const data = JSON.parse((await run('helper', '--group', 'all', '--json')).out);
  assert.equal(data.group.nameOnly[0].project, 'web');
  assert.equal(data.callers[0].depth, 1);

  assert.equal((await run('helper', '--group', 'none')).code, 2);
  assert.equal((await run('helper', '--depth', '0')).code, 2);
  assert.equal((await run('helper', '--limit', 'x')).code, 2);
  await writeUserConfig({ version: 1, stores: {} });
});

test('a graph the signature policy refuses is named and not used', async () => {
  const store = await storeOf(['fresh', 'unsigned']);
  const opened = await openGitStore(store);
  await publish(store, 'unsigned');
  const config = await opened.readConfig();
  await opened.writeConfig(
    { ...config, signatures: 'require', groups: { all: ['fresh', 'unsigned'] } },
    'group',
  );
  await writeUserConfig({ version: 1, stores: { 'example.invalid/acme': store } });
  const root = await graphed('fresh');
  const answered = await cli(['impact', 'helper', '--group', 'all'], root);
  assert.equal(answered.code, 0, answered.err);
  assert.match(answered.out, /unsigned: not read, signature\.missing: /);
  assert.doesNotMatch(answered.out, /unsigned: go /);
  await writeUserConfig({ version: 1, stores: {} });
});
