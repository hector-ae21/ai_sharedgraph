import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { currentProject } from '../../src/core/project.js';
import { parseMeta } from '../../src/storage/bundle.js';
import { buildGraph } from '../../src/sync/build.js';
import { declaredPackages } from '../../src/sync/packages.js';
import { fakeEngine, GRAPH, meta } from '../storage/fixtures.js';
import { folder, project } from '../support/sandbox.js';

const FILES = {
  'package.json': '{"name":"@acme/core"}',
  'composer.json': '{"name":"acme/core","autoload":{"psr-4":{"Acme\\\\Core\\\\":"src/"}}}',
  'py/pyproject.toml': '[build-system]\nname = "no"\n[project]\nname = "acme-py"\n',
  'rs/Cargo.toml': '[package]\nname = "acme-rs"\n[dependencies]\nname = "no"\n',
  'go/go.mod': 'module example.com/acme/core\n',
  'broken/package.json': '{',
  'node_modules/dep/package.json': '{"name":"dep"}',
  'test/fixture/package.json': '{"name":"fixture"}',
};

const NAMES = [
  '@acme/core',
  'Acme\\Core\\',
  'acme-py',
  'acme-rs',
  'acme/core',
  'example.com/acme/core',
];

test('package names are read from the manifests, those of dependencies and tests aside', async () => {
  const source = folder();
  for (const [name, content] of Object.entries(FILES)) {
    mkdirSync(dirname(join(source, name)), { recursive: true });
    writeFileSync(join(source, name), content);
  }
  assert.deepEqual(await declaredPackages(source), NAMES);
});

test('a build writes the names in meta.json, and a project without them writes none', async () => {
  const build = async (files: Record<string, string>) => {
    const found = await currentProject(project('https://example.invalid/acme/app.git', files));
    assert.ok(found);
    const settings = { engine: 'graphify', model: 'none' as const, exclude: [] };
    return buildGraph({ id: found.id, root: found.root, ref: 'main' }, settings, fakeEngine());
  };
  const named = await build({ 'package.json': '{"name":"@acme/core"}' });
  assert.deepEqual(named.meta.packages, ['@acme/core']);
  const schema = JSON.parse(readFileSync('schemas/meta.schema.json', 'utf8')) as object;
  const valid = new Ajv2020({ strict: false, validateFormats: false }).compile(schema);
  assert.equal(valid(named.meta), true);
  assert.equal((await build({ 'a.js': '' })).meta.packages, undefined);
});

test('meta.json with names that are not a short list of text is refused', () => {
  const base = meta({ 'graph.json.gz': GRAPH });
  const read = (packages: unknown) => parseMeta(Buffer.from(JSON.stringify({ ...base, packages })));
  assert.deepEqual(read(['a']).packages, ['a']);
  assert.equal(read(undefined).packages, undefined);
  for (const bad of ['a', [1], [''], Array(101).fill('a'), ['a'.repeat(201)]]) {
    assert.throws(() => read(bad), { code: 'graph.corrupt' });
  }
});
