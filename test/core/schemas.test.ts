import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { parse } from 'yaml';
import { DEFAULT_EXCLUDE, formatStoreConfig } from '../../src/core/config.js';
import { parseRemote } from '../../src/core/project.js';
import type { GraphMeta } from '../../src/types/index.js';

function validator(name: string): (value: unknown) => boolean {
  const schema = JSON.parse(readFileSync(`schemas/${name}.schema.json`, 'utf8')) as object;
  return new Ajv2020({ strict: false, validateFormats: false }).compile(schema);
}

test('the schema of sharedgraph.yml accepts what the loader writes', () => {
  const valid = validator('sharedgraph');
  const text = formatStoreConfig({
    version: 1,
    defaults: { engine: 'graphify', model: 'none', exclude: [...DEFAULT_EXCLUDE] },
    projects: { app: { url: 'git@github.com:acme/app.git', branch: 'main' } },
  });
  assert.equal(valid(parse(text)), true);
  assert.equal(valid({ version: 1, projects: { app: { branch: 'main' } } }), false);
  assert.equal(valid({ version: 1, extra: true }), false);
});

test('the schema of meta.json accepts the contract and nothing else', () => {
  const valid = validator('meta');
  const meta: GraphMeta = {
    formatVersion: 1,
    project: parseRemote('https://github.com/acme/app'),
    branch: 'main',
    commit: 'a'.repeat(40),
    committedAt: '2026-01-01T00:00:00+00:00',
    builtAt: '2026-01-01T00:00:00.000Z',
    engine: { id: 'graphify', version: '1.0.0' },
    model: 'none',
    files: [{ path: 'graph.json.gz', bytes: 1, sha256: 'b'.repeat(64) }],
    counts: { nodes: 0, edges: 0 },
  };
  assert.equal(valid(meta), true);
  assert.equal(valid({ ...meta, model: 'claude' }), true);
  assert.equal(valid({ ...meta, model: 'local' }), true);
  assert.equal(valid({ ...meta, formatVersion: 2 }), false);
  assert.equal(valid({ ...meta, files: [{ ...meta.files[0], path: '../x' }] }), false);
});
