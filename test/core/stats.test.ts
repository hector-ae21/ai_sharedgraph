import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeUserConfig } from '../../src/core/config.js';
import { home } from '../../src/core/paths.js';
import { keepPrivate } from '../../src/core/private.js';
import { parseRemote } from '../../src/core/project.js';
import { countUse, readStats, statsFile } from '../../src/core/stats.js';
import { graphed } from '../mcp/fixtures.js';
import { meta, GRAPH } from '../storage/fixtures.js';
import { cli } from '../sync/fixtures.js';

const id = parseRemote('https://example.invalid/acme/app.git');
const used = meta({ 'graph.json.gz': GRAPH });

test('questions are counted by command and project, without what was asked', async () => {
  await cli(['stats', '--reset']);
  const root = await graphed('counted');
  assert.equal((await cli(['callers', 'helper'], root)).code, 0);
  assert.equal((await cli(['impact', 'helper'], root)).code, 0);
  assert.equal((await cli(['path', 'main', 'helper'], root)).code, 0);
  const text = readFileSync(statsFile(), 'utf8');
  assert.doesNotMatch(text, /helper|main\(|src\/app/);
  const shown = JSON.parse((await cli(['stats', '--json'])).out);
  assert.deepEqual(shown.commands, { callers: 1, impact: 1, path: 1 });
  assert.equal(shown.projects[0].key, 'example.invalid/acme/counted');
  assert.equal(shown.projects[0].graph.ageDays, 3);
  assert.equal(shown.projects[0].graph.nodes, 2);
  assert.match((await cli(['stats'])).out, /^3 questions \(.*impact 1.*\) since /);
  assert.equal(await keepPrivate(), 'private');

  assert.match((await cli(['stats', '--reset', '--dry-run'])).out, /^Would delete/);
  assert.equal(existsSync(statsFile()), true);
  await cli(['stats', '--reset']);
  assert.match((await cli(['stats'])).out, /^Nothing has been counted\./);
});

test('nothing is counted when config.yml turns it off', async () => {
  await writeUserConfig({ version: 1, stores: {}, stats: false });
  const root = await graphed('off');
  assert.equal((await cli(['callers', 'helper'], root)).code, 0);
  assert.equal(existsSync(statsFile()), false);
  assert.match((await cli(['stats'])).out, /^Counting is off/);
  assert.match((await cli(['doctor'], root)).out, /stats: off/);
  await writeUserConfig({ version: 1, stores: {} });
});

test('a damaged file starts over and a failure to count never fails a command', async () => {
  writeFileSync(statsFile(), 'not json');
  assert.equal(await readStats(), null);
  await countUse(id, used, 'callers');
  assert.equal((await readStats())?.projects[id.key]?.questions['callers'], 1);
  writeFileSync(join(home(), 'config.yml'), 'nope: [');
  await countUse(id, used, 'callers');
  assert.equal((await readStats())?.projects[id.key]?.questions['callers'], 1);
  await writeUserConfig({ version: 1, stores: {} });
});

test('the number of projects is bounded', async () => {
  const projects = Object.fromEntries(
    Array.from({ length: 250 }, (_, index) => [
      `example.invalid/acme/p${index}`,
      { questions: {}, last: new Date(index * 1000).toISOString(), graph: { commit: 'a' } },
    ]),
  );
  writeFileSync(statsFile(), JSON.stringify({ version: 1, since: '2026-01-01', projects }));
  await countUse(id, used, 'calls');
  const kept = Object.keys((await readStats())?.projects ?? {});
  assert.equal(kept.length, 200);
  assert.ok(kept.includes(id.key) && kept.includes('example.invalid/acme/p249'));
  assert.ok(!kept.includes('example.invalid/acme/p0'));
});

test('parallel processes lose no count', async () => {
  await cli(['stats', '--reset']);
  const module = new URL('../../src/core/stats.js', import.meta.url).href;
  const script = `const { countUse } = await import(${JSON.stringify(module)});
for (let i = 0; i < 5; i += 1) await countUse(${JSON.stringify(id)}, ${JSON.stringify(used)}, 'callers');`;
  const one = () =>
    new Promise<number | null>((done) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', script]);
      child.on('close', done);
    });
  const codes = await Promise.all(Array.from({ length: 6 }, one));
  assert.deepEqual(codes, [0, 0, 0, 0, 0, 0]);
  assert.equal((await readStats())?.projects[id.key]?.questions['callers'], 30);
});
