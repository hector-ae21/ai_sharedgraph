import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { loadGraph } from '../../src/query/graph.js';
import { maskSource } from '../../src/query/source.js';
import { findSymbols, parseQuery } from '../../src/query/symbols.js';
import { folder } from '../support/sandbox.js';
import { graph } from './fixtures.js';

function bundle(content: Buffer): string {
  const dir = folder();
  writeFileSync(join(dir, 'graph.json.gz'), content);
  return dir;
}

test('links are read as edges and directed ends win', async () => {
  const data = {
    nodes: [{ id: 'a', label: 'a()' }],
    links: [{ source: 'x', target: 'y', _src: 'y', _tgt: 'x', relation: 'calls' }],
  };
  const loaded = await loadGraph(bundle(gzipSync(JSON.stringify(data))));
  assert.equal(loaded.edges[0]?.source, 'y');
  assert.equal(loaded.edges[0]?.target, 'x');
});

test('a missing or broken graph has a stable code', async () => {
  await assert.rejects(loadGraph(folder()), { code: 'graph.missing' });
  for (const content of [
    Buffer.from('not gzip'),
    gzipSync('not json'),
    gzipSync('[]'),
    gzipSync('{"nodes":[{"id":1}],"edges":[]}'),
    gzipSync('{"nodes":[],"edges":[{"source":"a"}]}'),
  ]) {
    await assert.rejects(loadGraph(bundle(content)), { code: 'graph.corrupt' });
  }
});

test('queries are split into name, qualifier, file and construction', () => {
  const parsed = (query: string): unknown[] => {
    const { name, qualifier, file, construct } = parseQuery(query);
    return [name, qualifier, file, construct];
  };
  assert.deepEqual(parsed('plan@decision_planner'), ['plan', null, 'decision_planner', false]);
  assert.deepEqual(parsed('$this->planner->plan()'), ['plan', 'planner', null, false]);
  assert.deepEqual(parsed('Reader::parse::<Vec<u8>>'), ['parse', 'Reader', null, false]);
  assert.deepEqual(parsed('new Box<Map<string, number>>()'), ['Box', null, null, true]);
  assert.deepEqual(parsed('Box::__construct'), ['Box', null, null, true]);
  assert.deepEqual(parsed('$emit'), ['$emit', null, null, false]);
});

test('symbols are matched by name, leaving tests out unless asked', () => {
  const built = graph([
    ['a', 'run()', 'src/a.ts', 1],
    ['b', 'run()', 'tests/a.ts', 1],
    ['c', 'Run', 'src/c.ts', 1],
  ]);
  assert.deepEqual(
    findSymbols(built, 'run', { tests: false }).map((match) => match.key),
    ['a'],
  );
  assert.equal(findSymbols(built, 'run', { tests: true }).length, 2);
  assert.deepEqual(
    findSymbols(built, 'new Run', { tests: false }).map((match) => match.key),
    ['c'],
  );
});

test('masking keeps lines and columns and the code inside templates', () => {
  const source = "const a = 'x()'; // y()\nconst b = `z ${w({ k: '}' })} q()`;\n/* r()\n*/ s();";
  const masked = maskSource(source, 'js');
  assert.deepEqual(
    masked.map((line) => line.length),
    source.split('\n').map((line) => line.length),
  );
  assert.equal(
    masked
      .join('\n')
      .match(/\b[a-z]\(/g)
      ?.join(''),
    'w(s(',
  );
});
