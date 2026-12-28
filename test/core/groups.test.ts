import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { parse } from 'yaml';
import { formatStoreConfig, parseStoreConfig, readUserConfig } from '../../src/core/config.js';
import { writeUserConfig } from '../../src/core/config.js';
import '../support/sandbox.js';

const STORE = `version: 1
projects:
  api: { url: 'https://example.invalid/acme/api.git', branch: main }
  web: { url: 'https://example.invalid/acme/web.git', branch: main }
`;

test('a store without groups stays as it was', () => {
  assert.equal(parseStoreConfig(STORE).groups, undefined);
});

test('groups are checked and the entry that is wrong is named', () => {
  const read = (groups: string) => parseStoreConfig(`${STORE}groups:\n${groups}`);
  assert.deepEqual(read('  shop: [api, web]\n').groups, { shop: ['api', 'web'] });
  for (const [groups, problem] of [
    ['  "a b": [api]\n', /groups\.a b: a group name/],
    ['  shop: api\n', /groups\.shop: must be a list/],
    ['  shop: [api, other]\n', /groups\.shop: the store does not list other/],
    ['  shop: [api, api]\n', /groups\.shop: api is listed twice/],
    ['  shop: [api]\n  Shop: [web]\n', /groups\.Shop: two names differ only in case/],
  ] as const) {
    assert.throws(() => read(groups), problem);
  }
});

test('an edited document keeps its comments, order and empty maps grow as blocks', () => {
  const text = '# top\nversion: 1\nprojects: {} # none yet\n';
  const next = parseStoreConfig(text);
  next.projects['api'] = { url: 'https://example.invalid/acme/api.git', branch: 'main' };
  const edited = formatStoreConfig(next, text);
  assert.match(edited, /^# top\nversion: 1\nprojects:/);
  assert.match(edited, /\n {2}api:\n {4}url: /);
  assert.doesNotMatch(edited, /defaults/);
  assert.equal(formatStoreConfig(parseStoreConfig(edited), edited), edited);
});

test('a changed list keeps the comments of the entries that stay', () => {
  const text = `${STORE}groups:\n  shop:\n    - api # first\n    - web\n`;
  const next = parseStoreConfig(text);
  next.groups = { shop: ['api'] };
  assert.match(formatStoreConfig(next, text), / {4}- api # first\n$/);
});

test('the schema of sharedgraph.yml accepts groups', () => {
  const schema = JSON.parse(readFileSync('schemas/sharedgraph.schema.json', 'utf8')) as object;
  const valid = new Ajv2020({ strict: false }).compile(schema);
  assert.equal(valid(parse(`${STORE}groups:\n  shop: [api]\n`)), true);
  assert.equal(valid(parse(`${STORE}groups:\n  shop: [api, api]\n`)), false);
});

test('config.yml can turn the counts off', async () => {
  await writeUserConfig({ version: 1, stores: {}, stats: false });
  assert.equal((await readUserConfig()).stats, false);
  await assert.rejects(writeUserConfig({ version: 1, stores: {}, stats: 'no' as never }), {
    code: 'config.invalid',
  });
  await writeUserConfig({ version: 1, stores: {} });
});
