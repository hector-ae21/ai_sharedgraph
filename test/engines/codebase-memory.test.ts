import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { run } from '../../src/core/exec.js';
import { getEngine } from '../../src/engines/index.js';
import { createCodebaseMemoryEngine } from '../../src/engines/codebase-memory.js';
import { folder, project } from '../support/sandbox.js';
import { cli, storeOf, urlOf } from '../sync/fixtures.js';

/** An engine that writes a small index, as the real one does, and notes what it was asked. */
function fake(status = 'indexed') {
  const seen: { args: string[]; env: Record<string, string | undefined> }[] = [];
  const staged: string[] = [];
  let ignored = '';
  const exec: typeof run = async (_command, args, options = {}) => {
    seen.push({ args, env: { ...process.env, ...options.env } });
    const value = (flag: string): string => args[args.indexOf(flag) + 1] as string;
    const answer = (text: string) => ({ code: 0, stdout: Buffer.from(text), stderr: '' });
    if (args.includes('--version')) return answer('codebase-memory-mcp 0.13.0\n');
    const cache = options.env?.CBM_CACHE_DIR as string;
    if (args.includes('delete_project')) return answer('{"status":"deleted"}');
    if (!args.includes('index_repository')) return answer('');
    const source = value('--repo-path');
    staged.push(...readdirSync(source, { recursive: true }).map(String));
    ignored = readFileSync(join(source, '.cbmignore'), 'utf8');
    const name = value('--name');
    mkdirSync(join(cache, 'logs'), { recursive: true });
    writeFileSync(join(cache, 'logs', `${name}-1.log`), '');
    const database = new DatabaseSync(join(cache, `${name}.db`));
    database.exec(
      'CREATE TABLE nodes (id INTEGER, project TEXT, label TEXT, name TEXT, qualified_name TEXT, file_path TEXT, start_line INTEGER);' +
        'CREATE TABLE edges (source_id INTEGER, project TEXT, target_id INTEGER, type TEXT, properties TEXT)',
    );
    const node = database.prepare('INSERT INTO nodes VALUES (?, ?, ?, ?, ?, ?, ?)');
    node.run(1, name, 'File', 'a.py', `${name}.a.__file__`, 'a.py', 0);
    node.run(2, name, 'Module', 'a.py', `${name}.a`, 'a.py', 1);
    node.run(3, name, 'Function', 'helper', `${name}.a.helper`, 'a.py', 3);
    node.run(4, name, 'Class', 'str', 'builtins.str', '<python-builtins>', 1);
    node.run(5, name, 'Variable', 'unused', `${name}.a.unused`, 'a.py', 9);
    const edge = database.prepare('INSERT INTO edges VALUES (?, ?, ?, ?, ?)');
    edge.run(2, name, 3, 'CALLS', '{"line":8}');
    edge.run(2, name, 3, 'CALLS', '{"line":7}');
    edge.run(3, name, 4, 'USAGE', '{}');
    database.close();
    return answer(JSON.stringify({ project: name, status }));
  };
  return {
    seen,
    staged,
    ignored: () => ignored,
    engine: createCodebaseMemoryEngine({ exec }),
  };
}

function request() {
  const source = folder();
  mkdirSync(join(source, 'lib'));
  mkdirSync(join(source, '.codebase-memory'));
  for (const file of ['a.py', '.gitignore', 'lib/.gitignore', '.codebase-memory/graph.db.zst']) {
    writeFileSync(join(source, file), 'x\n');
  }
  writeFileSync(join(source, '.cbmignore'), 'mine/\n');
  return { source, output: folder(), model: 'none' as const, exclude: ['dist/**', '*.svg'] };
}

test('the index becomes a graph, from a private cache that is left clean', async (t) => {
  process.env.CBM_ALLOWED_ROOT = '/elsewhere';
  t.after(() => delete process.env.CBM_ALLOWED_ROOT);
  const { engine, seen, staged, ignored } = fake();
  const asked = request();
  const result = await engine.build(asked);
  assert.deepEqual(JSON.parse(readFileSync(result.graphFile, 'utf8')), {
    nodes: [
      { id: 'a.__file__', label: 'a.py', source_file: 'a.py' },
      { id: 'a.helper', label: 'helper()', source_file: 'a.py', source_location: 'L3' },
    ],
    links: [
      {
        source: 'a.__file__',
        target: 'a.helper',
        relation: 'calls',
        source_file: 'a.py',
        source_location: 'L7',
      },
    ],
  });
  assert.deepEqual(result.counts, { nodes: 2, edges: 1 });
  assert.ok(staged.includes('a.py'));
  assert.ok(!staged.some((file) => /\.gitignore|graph\.db/.test(file)));
  assert.equal(ignored(), 'mine/\n\ndist/**\n*.svg\n');
  const cache = join(process.env.SHAREDGRAPH_HOME!, 'codebase-memory');
  for (const call of seen) {
    assert.equal(call.env.CBM_CACHE_DIR, cache);
    assert.equal(call.env.CBM_ALLOWED_ROOT, undefined);
  }
  assert.ok(seen.some((call) => call.args.join(' ') === 'config set ui_enabled false'));
  assert.ok(seen.some((call) => call.args.includes('delete_project')));
  assert.deepEqual(readdirSync(join(cache, 'logs')), []);
  assert.ok(!existsSync(join(asked.output, 'src')));
});

test('an index that did not finish, or a cache in use, is explained', async () => {
  await assert.rejects(fake('degraded').engine.build(request()), { code: 'engine.failed' });
  const busy = createCodebaseMemoryEngine({
    exec: async (_command, args) => ({
      code: args.includes('--version') ? 0 : 1,
      stdout: Buffer.from('codebase-memory-mcp 0.13.0\n'),
      stderr: 'the active account daemon uses a different cache directory',
    }),
  });
  await assert.rejects(busy.build(request()), { code: 'engine.failed', hint: /Close/ });
});

test('it is chosen by its id, and no other version is taken', async () => {
  assert.equal((await getEngine('codebase-memory-mcp')).id, 'codebase-memory-mcp');
  await assert.rejects(getEngine('constructor'), { code: 'engine.missing' });
  const { engine } = fake();
  assert.ok(!engine.supported('0.13.1'));
  assert.ok(!engine.supported('0.12.1'));
});

test('doctor checks the engine the store names for the project', async () => {
  const store = await storeOf(['app'], { engine: 'codebase-memory-mcp' });
  writeFileSync(
    join(process.env.SHAREDGRAPH_HOME!, 'config.yml'),
    `version: 1\nstores:\n  example.invalid/acme: ${JSON.stringify(store)}\nengines:\n  codebase-memory-mcp: ${JSON.stringify(join(folder(), 'absent'))}\n`,
  );
  const checked = await cli(['doctor'], project(urlOf('app')));
  assert.match(checked.out, /warn {2}engine: codebase-memory-mcp is not installed/);
});
