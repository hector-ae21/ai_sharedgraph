import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { callers, calls } from '../../src/query/calls.js';
import { callPath } from '../../src/query/path.js';
import { printAnswer } from '../../src/query/print.js';
import type { CallAnswer } from '../../src/query/types.js';
import { untouched } from '../support/untouched.js';
import { OPTIONS, commit, context, graph, lines } from './fixtures.js';

const found = (answer: CallAnswer): string[] =>
  answer.results.map((result) => `${result.name} ${result.at.file}:${result.at.line}`).sort();

const TS = {
  'src/limit.ts': lines(
    'export function batchSize(total: number): number {',
    '  return total;',
    '}',
  ),
  'src/write.ts': [
    "import { batchSize } from './limit.js';",
    '// batchSize(1) in a comment',
    "export const note = 'batchSize(2) in a string';",
    'export function createMany(): number {',
    '  return batchSize(3);',
    '}',
    'export function describe(): string {',
    '  return `size ${batchSize<number>(4)}`;',
    '}',
    '',
  ].join('\r\n'),
  'test/limit.test.ts': lines(
    "import { batchSize } from '../src/limit.js';",
    'export function checks() {',
    '  batchSize(5);',
    '}',
  ),
};
const TS_GRAPH = graph(
  [
    ['size', 'batchSize()', 'src/limit.ts', 1],
    ['create', 'createMany()', 'src/write.ts', 4],
    ['describe', 'describe()', 'src/write.ts', 7],
  ],
  [['create', 'size', 'calls', 'src/write.ts', 5]],
);

test('callers joins the graph with the text and leaves out comments, strings and tests', async () => {
  const ctx = await context(TS, TS_GRAPH);
  const answer = await untouched(ctx.project.root, () => callers(ctx, 'batchSize', OPTIONS));
  assert.deepEqual(found(answer), ['createMany src/write.ts:5', 'describe src/write.ts:8']);
  assert.equal(answer.graph.behind, 0);
  assert.deepEqual(answer.unresolved, []);
  assert.equal(answer.testsLeftOut, true);
});

test('tests are counted when asked', async () => {
  const ctx = await context(TS, TS_GRAPH);
  const answer = await callers(ctx, 'batchSize', { ...OPTIONS, tests: true });
  assert.ok(found(answer).includes('checks test/limit.test.ts:3'));
});

test('the text answer has one line for each result and says how many were left out', async () => {
  const ctx = await context(TS, TS_GRAPH);
  const answer = await callers(ctx, 'batchSize', { ...OPTIONS, limit: 1 });
  assert.equal(answer.omitted.results, 1);
  const text = printAnswer(answer).split('\n');
  assert.match(text[0] as string, /^callers of batchSize \(graph [0-9a-f]{10}, 0 behind\)$/);
  assert.equal(text[1], 'createMany src/write.ts:5');
  assert.match(text[2] as string, /^1 more results left out/);
});

test('files changed since the graph are read from the text and the answer says how far behind', async () => {
  const ctx = await context(TS, TS_GRAPH);
  commit(
    ctx.project.root,
    'src/write.ts',
    lines(
      "import { batchSize } from './limit.js';",
      '',
      '',
      'export function updateMany() {',
      '  batchSize(9);',
      '}',
    ),
  );
  writeFileSync(
    join(ctx.project.root, 'src/extra.ts'),
    lines(
      "import { batchSize } from './limit.js';",
      'export const later = async () => {',
      '  batchSize(1);',
      '};',
    ),
  );
  const answer = await callers(ctx, 'batchSize', OPTIONS);
  assert.deepEqual(found(answer), ['later src/extra.ts:3', 'updateMany src/write.ts:5']);
  assert.equal(answer.graph.behind, 1);
  assert.equal(answer.graph.changedFiles, 2);
  const added = await calls(ctx, 'updateMany', OPTIONS);
  assert.deepEqual(
    added.results.map((result) => result.name),
    ['batchSize'],
  );
});

test('calls of one name with several definitions are assigned by import and by file', async () => {
  const ctx = await context(
    {
      'src/a.ts': lines('export function parse() {}', 'export function own() {', '  parse();', '}'),
      'src/b.ts': lines('export function parse() {}'),
      'src/c.ts': lines(
        "import { parse } from './b.js';",
        'export function use(x: any) {',
        '  parse();',
        '  x.parse();',
        '}',
      ),
    },
    graph([
      ['a', 'parse()', 'src/a.ts', 1],
      ['own', 'own()', 'src/a.ts', 2],
      ['b', 'parse()', 'src/b.ts', 1],
      ['use', 'use()', 'src/c.ts', 2],
    ]),
  );
  const first = await callers(ctx, 'parse@src/a.ts', OPTIONS);
  assert.deepEqual(found(first), ['own src/a.ts:3']);
  const second = await callers(ctx, 'parse@src/b.ts', OPTIONS);
  assert.deepEqual(found(second), ['use src/c.ts:3']);
  assert.deepEqual(second.unresolved, [
    { callee: 'parse', name: 'use', file: 'src/c.ts', line: 4 },
  ]);
});

test('PHP calls through typed properties go to the class of the type', async () => {
  const ctx = await context(
    {
      'classes/planner.php': lines(
        '<?php',
        'class decision_planner {',
        '    public function plan(): void {',
        '    }',
        '}',
      ),
      'classes/other.php': lines(
        '<?php',
        'class calendar {',
        '    public function plan(): void {',
        '    }',
        '}',
      ),
      'classes/repo.php': lines(
        '<?php',
        'class repository {',
        '    public function __construct(private readonly decision_planner $planner) {}',
        '    public function ensure(): void {',
        '        # $this->planner->plan() once',
        '        $this->planner->plan();',
        '        $unknown->plan();',
        '    }',
        '}',
      ),
    },
    graph(
      [
        ['dp', 'decision_planner', 'classes/planner.php', 2],
        ['dpp', '.plan()', 'classes/planner.php', 3],
        ['cal', 'calendar', 'classes/other.php', 2],
        ['calp', '.plan()', 'classes/other.php', 3],
        ['repo', 'repository', 'classes/repo.php', 2],
        ['ensure', '.ensure()', 'classes/repo.php', 4],
      ],
      [
        ['dp', 'dpp', 'method'],
        ['cal', 'calp', 'method'],
        ['repo', 'ensure', 'method'],
      ],
    ),
  );
  const answer = await callers(ctx, 'decision_planner::plan', OPTIONS);
  assert.deepEqual(found(answer), ['ensure classes/repo.php:6']);
  assert.deepEqual(
    answer.unresolved.map((call) => call.line),
    [7],
  );
  const other = await callers(ctx, 'calendar->plan', OPTIONS);
  assert.deepEqual(other.results, []);
});

test('Rust turbofish, Self calls, type paths and test modules', async () => {
  const ctx = await context(
    {
      'src/lib.rs': lines(
        'pub struct Reader;',
        'impl Reader {',
        '    pub fn parse<T>(value: &str) -> T { todo!() }',
        '    pub fn read(&self) {',
        "        let quote = 'x';",
        '        Self::parse::<u8>("1");',
        '    }',
        '}',
        'fn main_entry() {',
        '    Reader::parse::<Vec<u8>>("2");',
        '}',
        '#[cfg(test)]',
        'mod tests {',
        '    fn checks() {',
        '        Reader::parse::<u8>("3");',
        '    }',
        '}',
      ),
    },
    graph(
      [
        ['reader', 'Reader', 'src/lib.rs', 1],
        ['parse', '.parse()', 'src/lib.rs', 3],
        ['read', '.read()', 'src/lib.rs', 4],
        ['main', 'main_entry()', 'src/lib.rs', 9],
      ],
      [
        ['reader', 'parse', 'method'],
        ['reader', 'read', 'method'],
      ],
    ),
  );
  const answer = await callers(ctx, 'Reader::parse::<u8>', OPTIONS);
  assert.deepEqual(found(answer), ['main_entry src/lib.rs:10', 'read src/lib.rs:6']);
});

test('Python calls, constructions and names with a dollar sign', async () => {
  const ctx = await context(
    {
      'app/shapes.py': lines('class Square:', '    def area(self):', '        return 1'),
      'app/main.py': lines(
        'from app.shapes import Square',
        '',
        'def total():',
        '    """Square() in a docstring"""',
        '    return Square().area()  # Square()',
      ),
      'web/dom.js': lines(
        'export function $find() {}',
        'export function start() {',
        '  $find();',
        '}',
      ),
    },
    graph(
      [
        ['square', 'Square', 'app/shapes.py', 1],
        ['area', '.area()', 'app/shapes.py', 2],
        ['total', 'total()', 'app/main.py', 3],
        ['find', '$find()', 'web/dom.js', 1],
        ['start', 'start()', 'web/dom.js', 2],
      ],
      [['square', 'area', 'method']],
    ),
  );
  const built = await callers(ctx, 'new Square', OPTIONS);
  assert.deepEqual(found(built), ['total app/main.py:5']);
  const dollar = await callers(ctx, '$find', OPTIONS);
  assert.deepEqual(found(dollar), ['start web/dom.js:3']);
  const odd = await callers(ctx, 'a(b|c)*[', OPTIONS);
  assert.equal(odd.found, false);
  assert.match(printAnswer(odd), /not in the graph .* Search the files/);
});

const CHAIN = {
  'src/chain.ts': lines(
    'export function first() {',
    '  second();',
    '}',
    'export function second() {',
    '  third();',
    '}',
    'export function third() {}',
    'export function alone() {}',
  ),
};
const CHAIN_GRAPH = graph([
  ['1', 'first()', 'src/chain.ts', 1],
  ['2', 'second()', 'src/chain.ts', 4],
  ['3', 'third()', 'src/chain.ts', 7],
  ['4', 'alone()', 'src/chain.ts', 8],
]);

test('deep follows callers and callees, and path shows the chain', async () => {
  const ctx = await context(CHAIN, CHAIN_GRAPH);
  const up = await callers(ctx, 'third', { ...OPTIONS, deep: true });
  assert.deepEqual(
    up.results.map((result) => [result.name, result.depth, result.via]),
    [
      ['second', 1, null],
      ['first', 2, 'second'],
    ],
  );
  const down = await calls(ctx, 'first', { ...OPTIONS, deep: true });
  assert.deepEqual(
    down.results.map((result) => result.name),
    ['second', 'third'],
  );
  const path = await callPath(ctx, 'first', 'third');
  assert.deepEqual(
    path.steps.map((step) => step.name),
    ['first', 'second', 'third'],
  );
  assert.equal(printAnswer(path).split('\n').length, 4);
  const none = await callPath(ctx, 'first', 'alone');
  assert.equal(none.found, false);
  assert.match(printAnswer(none), /no call path/);
  const unknown = await callPath(ctx, 'first', 'missing');
  assert.deepEqual(unknown.missing, ['missing']);
});

test('a very common name gives a bounded answer with a count of what was left out', async () => {
  const files: Record<string, string> = { 'src/get.ts': lines('export function fetchAll() {}') };
  const body = Array.from(
    { length: 60 },
    (_, i) => `export function use${i}(x: any) {\n  x.fetchAll();\n}`,
  );
  files['src/many.ts'] = lines(...body);
  const ctx = await context(files, graph([['g', 'fetchAll()', 'src/get.ts', 1]]));
  const answer = await callers(ctx, 'fetchAll', { ...OPTIONS, limit: 5 });
  assert.equal(answer.unresolved.length, 5);
  assert.equal(answer.omitted.unresolved, 55);
});

test('calls through a renamed import are found in every language', async () => {
  const cases: [string, string, string, string][] = [
    [
      'lib.ts',
      'export function open() {}',
      "import { open as start } from './lib.js';",
      'start();',
    ],
    [
      'lib.ts',
      'export function open() {}',
      "const { open: start } = require('./lib');",
      'start();',
    ],
    ['lib.py', 'def open():\n    pass', 'from lib import open as start', 'start()'],
    ['lib.py', 'def open():\n    pass', 'import lib as other', 'other.open()'],
    ['lib.rs', 'pub fn open() {}', 'use crate::lib::open as start;', 'start();'],
    ['lib.php', '<?php\nfunction open() {}', '<?php\nuse function lib\\open as start;', 'start();'],
  ];
  for (const [file, definition, importLine, call] of cases) {
    const extension = file.slice(file.indexOf('.') + 1);
    const user = `main.${extension}`;
    const head = {
      ts: ['export function main() {', `  ${call}`, '}'],
      py: ['def main():', `    ${call}`],
      rs: ['fn main() {', `    ${call}`, '}'],
      php: ['function main() {', `    ${call}`, '}'],
    }[extension as 'ts'];
    const ctx = await context(
      { [file]: lines(definition), [user]: lines(importLine, ...head) },
      graph([
        ['open', 'open()', file, extension === 'php' ? 2 : 1],
        ['main', 'main()', user, importLine.split('\n').length + 1],
      ]),
    );
    const answer = await callers(ctx, 'open', OPTIONS);
    assert.deepEqual(
      answer.results.map((result) => result.name),
      ['main'],
      importLine,
    );
    const down = await calls(ctx, 'main', OPTIONS);
    assert.deepEqual(
      down.results.map((result) => result.name),
      ['open'],
      importLine,
    );
  }
});

test('a renamed class is found where it is constructed', async () => {
  const ctx = await context(
    {
      'a.php': lines('<?php', 'class planner {', '    public function plan() {}', '}'),
      'b.php': lines(
        '<?php',
        'use a\\planner as scheduler;',
        'function main(scheduler $s) {',
        '    $s->plan();',
        '    new scheduler();',
        '}',
      ),
    },
    graph(
      [
        ['p', 'planner', 'a.php', 2],
        ['plan', '.plan()', 'a.php', 3],
        ['main', 'main()', 'b.php', 3],
      ],
      [['p', 'plan', 'method']],
    ),
  );
  assert.deepEqual(found(await callers(ctx, 'planner::plan', OPTIONS)), ['main b.php:4']);
  assert.deepEqual(found(await callers(ctx, 'new planner', OPTIONS)), ['main b.php:5']);
});
