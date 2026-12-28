import assert from 'node:assert/strict';
import { test } from 'node:test';
import { main } from '../../src/cli/main.js';
import { callers, calls } from '../../src/query/calls.js';
import { callPath } from '../../src/query/path.js';
import { folder, terminal } from '../support/sandbox.js';
import { localCopy } from '../agents/fakes.js';
import { OPTIONS, context, graph, lines } from './fixtures.js';

const FILES = {
  'lib/core.js': lines('export function core() {}'),
  'lib/mid.js': lines("import { core } from './core.js';", 'export function mid() { core(); }'),
  'app/top.js': lines(
    "import { mid } from '../lib/mid.js';",
    "import { core } from '../lib/core.js';",
    'export function top() {',
    '  mid();',
    '  core();',
    '}',
  ),
};

const BUILT = graph(
  [
    ['core', 'core()', 'lib/core.js', 1],
    ['mid', 'mid()', 'lib/mid.js', 2],
    ['top', 'top()', 'app/top.js', 3],
  ],
  [
    ['mid', 'core', 'calls', 'lib/mid.js', 2],
    ['top', 'mid', 'calls', 'app/top.js', 4],
    ['top', 'core', 'calls', 'app/top.js', 5],
  ],
);

test('callers and calls are limited to a folder', async () => {
  const query = await context(FILES, BUILT);
  const names = (answer: { results: { name: string }[] }): string[] =>
    answer.results.map((result) => result.name).sort();
  assert.deepEqual(names(await callers(query, 'core', OPTIONS)), ['mid', 'top']);
  const scoped = await callers(query, 'core', { ...OPTIONS, within: 'app' });
  assert.deepEqual(names(scoped), ['top']);
  assert.equal(scoped.within, 'app');
  assert.deepEqual(names(await calls(query, 'top', { ...OPTIONS, within: 'lib' })), [
    'core',
    'mid',
  ]);
  assert.deepEqual(names(await calls(query, 'top', { ...OPTIONS, within: 'app' })), []);
});

test('a path stays inside the folder', async () => {
  const query = await context(FILES, BUILT);
  assert.equal((await callPath(query, 'top', 'core', undefined, 'app')).found, false);
  assert.equal((await callPath(query, 'mid', 'core', undefined, 'lib')).found, true);
});

test('--within takes a folder of the project, from where the command runs', async () => {
  const query = await context(FILES, BUILT);
  const { id, head, root } = query.project;
  localCopy(id, head, new Date(), BUILT);
  const run = async (argv: string[], cwd = root) => {
    const io = terminal();
    const code = await main(argv, io, cwd);
    return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
  };
  const scoped = await run(['callers', 'core', '--within', 'app']);
  assert.equal(scoped.code, 0, scoped.err);
  assert.match(scoped.out, /^callers of core within app /);
  assert.match(scoped.out, /= 1 result/);
  const nested = await run(['callers', 'core', '--within', '.'], `${root}/lib`);
  assert.match(nested.out, /within lib /);
  assert.match((await run(['path', 'top', 'core', '--within', 'app'])).out, /no call path/);
  assert.doesNotMatch((await run(['callers', 'core', '--within', '.'])).out, /within/);
  for (const wrong of ['absent', folder(), '..']) {
    const result = await run(['calls', 'core', '--within', wrong]);
    assert.equal(result.code, 2, `${wrong}: ${result.err}`);
  }
});
