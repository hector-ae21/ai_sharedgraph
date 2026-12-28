import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { writeUserConfig } from '../../src/core/config.js';
import { cli, fakeGraphify, hosted, storeOf } from '../sync/fixtures.js';
import { forge, meta, newStore } from '../storage/fixtures.js';
import { project } from '../support/sandbox.js';

const ORIGIN = 'https://example.invalid/acme/app.git';

test('sync lists what a model would receive and sends nothing without --yes', async (t) => {
  const graphify = fakeGraphify();
  t.after(graphify.restore);
  hosted('sent', { 'docs/guide.md': '# Guide\n' });
  const store = await storeOf(['sent'], { model: 'claude' });
  const dry = await cli(['sync', store, '--dry-run', '--json']);
  assert.equal(dry.code, 0);
  assert.deepEqual(JSON.parse(dry.out).projects[0].sends, {
    model: 'claude',
    files: ['docs/guide.md'],
    bytes: 8,
  });
  const denied = await cli(['sync', store]);
  assert.equal(denied.code, 1);
  assert.match(denied.err, /sent: the claude model may receive 1 file .*docs\/guide\.md/);
  assert.match(denied.out, /model\.denied/);
  assert.equal(graphify.runs(), 0);
  const agreed = await cli(['sync', store, '--yes']);
  assert.equal(agreed.code, 0);
  assert.equal(graphify.runs(), 1);
});

test('verify reports each problem with its code and exits 1', async () => {
  const store = await newStore();
  const root = project(ORIGIN);
  await writeUserConfig({ version: 1, stores: { 'example.invalid/acme': store } });
  assert.equal((await cli(['verify'], root)).code, 3);
  const graph = (text: string): Buffer => gzipSync(text);
  const put = (content: Buffer, declared = content, counts = { nodes: 0, edges: 0 }): void => {
    const described = { ...meta({ 'graph.json.gz': declared }), counts };
    forge(store, 'app', [
      { name: 'meta.json', content: JSON.stringify(described) },
      { name: 'graph.json.gz', content },
    ]);
  };
  const codes = async (): Promise<string[]> => {
    const result = await cli(['verify', '--json'], root);
    const [verified] = JSON.parse(result.out).graphs;
    assert.equal(result.code, verified.problems.length ? 1 : 0);
    return verified.problems.map((problem: { code: string }) => problem.code);
  };
  const good = graph('{"nodes":[],"links":[]}');
  put(good);
  assert.deepEqual(await codes(), []);
  put(good, graph('{"nodes":[],"links":[] }'));
  assert.deepEqual(await codes(), ['graph.checksum']);
  put(good, good, { nodes: 2, edges: 0 });
  assert.deepEqual(await codes(), ['graph.counts']);
  forge(store, 'app', [{ name: 'meta.json', content: '{}' }]);
  assert.deepEqual(await codes(), ['graph.format']);
  forge(store, 'app', [{ name: 'meta.json', content: '{"formatVersion":2}' }]);
  assert.deepEqual(await codes(), ['graph.version']);
  const secret = `ghp_${'a1B2'.repeat(9)}`;
  put(graph(JSON.stringify({ nodes: [{ label: secret }], links: [] })), undefined, {
    nodes: 1,
    edges: 0,
  });
  assert.deepEqual(await codes(), ['secrets.found']);
  const all = await cli(['verify', '--all'], root);
  assert.equal(all.code, 1);
  assert.match(all.out, /failed app /);
  assert.match(all.out, /1 graph: 1 with problems/);
  assert.ok(!all.out.includes(secret));
});
