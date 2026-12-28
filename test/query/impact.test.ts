import assert from 'node:assert/strict';
import { test } from 'node:test';
import { impact } from '../../src/query/impact.js';
import { printAnswer } from '../../src/query/print.js';
import type { Graph, GraphEdge, GraphNode, GroupMember } from '../../src/types/index.js';
import { context, graph, lines } from './fixtures.js';

const FILES = {
  'src/a.js': lines('export function base() {}', 'export function mid() {', '  base();', '}'),
  'src/b.js': lines(
    "import { mid } from './a.js';",
    'export function top() {',
    '  mid();',
    '}',
    'export function other() {',
    '  mid();',
    '}',
  ),
  'test/a.test.js': lines(
    "import { base } from '../src/a.js';",
    'export function check() {',
    '  base();',
    '}',
  ),
};

const built = graph(
  [
    ['base', 'base()', 'src/a.js', 1],
    ['mid', 'mid()', 'src/a.js', 2],
    ['top', 'top()', 'src/b.js', 2],
    ['other', 'other()', 'src/b.js', 5],
    ['check', 'check()', 'test/a.test.js', 2],
  ],
  [
    ['mid', 'base', 'calls', 'src/a.js', 3],
    ['top', 'mid', 'calls', 'src/b.js', 3],
    ['other', 'mid', 'calls', 'src/b.js', 6],
    ['check', 'base', 'calls', 'test/a.test.js', 3],
  ],
);

test('callers come by distance, with tests apart', async () => {
  const answer = await impact(await context(FILES, built), 'base', { depth: 5, limit: 30 });
  assert.deepEqual(
    answer.callers.map((result) => [result.depth, result.name]),
    [
      [1, 'mid'],
      [2, 'top'],
      [2, 'other'],
    ],
  );
  assert.deepEqual(
    answer.tests.map((result) => result.name),
    ['check'],
  );
  const text = printAnswer(answer);
  assert.match(text, /^impact of base \(graph /);
  assert.match(text, /\n2 top src\/b\.js:3 via mid\n/);
  assert.match(text, /\ntests:\n1 check test\/a\.test\.js:3\n/);
  assert.match(text, /= 3 callers within 5 steps, 1 in tests$/);
});

test('depth, limit and within bound the answer', async () => {
  const read = await context(FILES, built);
  const near = await impact(read, 'base', { depth: 1, limit: 30 });
  assert.deepEqual(
    near.callers.map((result) => result.name),
    ['mid'],
  );
  const one = await impact(read, 'base', { depth: 5, limit: 1 });
  assert.equal(one.callers.length, 1);
  assert.equal(one.omitted.callers, 2);
  assert.match(printAnswer(one), /2 more callers left out; raise --limit\./);
  const inside = await impact(read, 'base', { depth: 5, limit: 30, within: 'src' });
  assert.equal(inside.tests.length, 0);
  assert.equal(inside.callers.length, 3);
});

test('several definitions are told apart and a missing name is said', async () => {
  const files = {
    'src/a.js': 'export function go() {}\n',
    'src/b.js': 'export function go() {}\n',
  };
  const two = graph([
    ['a', 'go()', 'src/a.js', 1],
    ['b', 'go()', 'src/b.js', 1],
  ]);
  const read = await context(files, two);
  const both = await impact(read, 'go', { depth: 5, limit: 30 });
  assert.equal(both.targets.length, 2);
  assert.match(printAnswer(both), /# go src\/a\.js:1/);
  assert.equal((await impact(read, 'go@b.js', { depth: 5, limit: 30 })).targets.length, 1);
  const none = await impact(read, 'gone', { depth: 5, limit: 30, group: group([]) });
  assert.equal(none.group, undefined);
  assert.match(printAnswer(none), /^gone: not in the graph/);
});

const group = (members: GroupMember[]) => ({ name: 'all', members });

/** A node the graph of a project holds no file for, as the engine writes it. */
const outside = (id: string, label: string): GraphNode => ({
  id,
  label,
  source_file: '',
  file_type: 'concept',
  external: true,
});

const edge = (source: string, target: string, relation: string, file: string): GraphEdge => ({
  source,
  target,
  relation,
  source_file: file,
  source_location: 'L3',
});

async function member(project: string, other: Graph, symbols: string): Promise<GroupMember> {
  const { meta } = await context({ 'x.txt': 'x\n' }, other);
  return { project: project + symbols, meta, graph: other };
}

async function linked(
  files: Record<string, string>,
  own: Graph,
  packages: string[],
  query: string,
  other: Graph,
) {
  const read = await context(files, own);
  read.meta.packages = packages;
  const members = [await member('web', other, '')];
  const answer = await impact(read, query, { depth: 5, limit: 30, group: group(members) });
  assert.ok(answer.group);
  return { answer, group: answer.group };
}

test('a PHP class imported under a prefix of the project is proven and followed', async () => {
  const own = graph([['parser', 'Parser', 'src/Sub/Parser.php', 3]]);
  const other = graph(
    [
      ['mine', 'Mine', 'src/Mine.php', 5],
      ['run', 'run()', 'src/Mine.php', 8],
    ],
    [['run', 'mine', 'calls', 'src/Mine.php', 9]],
  );
  other.nodes.push(outside('fqn', 'Acme\\Core\\Sub\\Parser'), outside('far', 'Other\\Parser'));
  other.edges.push(
    edge('src', 'fqn', 'imports', 'src/Mine.php'),
    edge('mine', 'fqn', 'inherits', 'src/Mine.php'),
    edge('src', 'far', 'imports', 'src/Far.php'),
  );
  const { group: found } = await linked(
    { 'src/Sub/Parser.php': '<?php\nnamespace Acme\\Core\\Sub;\nclass Parser {}\n' },
    own,
    ['Acme\\Core\\'],
    'Parser',
    other,
  );
  assert.deepEqual(
    found.proven.map((link) => [link.depth, link.name, link.relation]),
    [
      [1, 'Mine.php', 'imports'],
      [1, 'Mine', 'inherits'],
      [2, 'run', 'calls'],
    ],
  );
  assert.deepEqual(
    found.nameOnly.map((link) => link.file),
    ['src/Far.php'],
  );
});

test('a Java class and a Rust use path are proven, through callers too', async () => {
  const java = graph([['loader', 'Loader', 'src/com/acme/Loader.java', 2]]);
  const uses = graph([['main', 'Main', 'src/Main.java', 2]]);
  uses.nodes.push(outside('fqn', 'com.acme.Loader'));
  uses.edges.push(edge('main', 'fqn', 'inherits', 'src/Main.java'));
  const first = await linked(
    { 'src/com/acme/Loader.java': 'package com.acme;\npublic class Loader {}\n' },
    java,
    [],
    'Loader',
    uses,
  );
  assert.equal(first.group.proven.length, 1);
  assert.equal(first.group.packagesKnown, false);

  const own = graph(
    [
      ['inner', 'inner()', 'src/config.rs', 1],
      ['outer', 'outer()', 'src/config.rs', 2],
    ],
    [['outer', 'inner', 'calls', 'src/config.rs', 3]],
  );
  const rust = graph([]);
  rust.nodes.push(outside('outer', 'outer'));
  rust.edges.push({
    ...edge('src', 'outer', 'imports_from', 'src/main.rs'),
    _rust_use_module_path: { segments: ['acme_core', 'config', 'outer'] },
  });
  const second = await linked(
    { 'src/config.rs': lines('pub fn inner() {}', 'pub fn outer() {', '    inner();', '}') },
    own,
    ['acme-core'],
    'inner',
    rust,
  );
  assert.deepEqual(
    second.group.proven.map((link) => [link.depth, link.symbol]),
    [[2, 'outer']],
  );
});

test('the same name alone stays apart, is not followed, and package imports are said', async () => {
  const own = graph([['read', 'read()', 'src/a.js', 1]]);
  const other = graph(
    [
      ['go', 'go()', 'src/main.js', 1],
      ['up', 'up()', 'src/main.js', 5],
    ],
    [['up', 'go', 'calls', 'src/main.js', 6]],
  );
  other.nodes.push(outside('stub', 'read'), outside('ref_acme_core', '@acme/core'));
  other.edges.push(
    edge('go', 'stub', 'calls', 'src/main.js'),
    edge('file', 'ref_acme_core', 'imports_from', 'src/main.js'),
    edge('file', 'ref_acme_core', 'imports', 'package.json'),
  );
  const { answer, group: found } = await linked(
    { 'src/a.js': 'export function read() {}\n' },
    own,
    ['@acme/core'],
    'read',
    other,
  );
  assert.deepEqual(found.proven, []);
  assert.deepEqual(
    found.nameOnly.map((link) => link.name),
    ['go'],
  );
  assert.deepEqual(found.projects[0]?.imports, ['src/main.js']);
  const text = printAnswer(answer);
  assert.match(text, /proven links: none found in the graphs\./);
  assert.match(text, /name only \(same name, no proven link; not followed\):\nweb: go /);
  assert.match(text, /1 file imports this project, without saying which names: src\/main\.js/);
});

test('a project without a graph is named', async () => {
  const problem = { code: 'graph.missing' as const, message: 'There is no graph.' };
  const read = await context(FILES, built);
  const members = [{ project: 'gone', problem }];
  const answer = await impact(read, 'base', { depth: 5, limit: 30, group: group(members) });
  assert.match(printAnswer(answer), /gone: not read, graph\.missing: There is no graph\./);
});
