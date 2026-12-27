import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calls, callers } from '../../src/query/calls.js';
import { context, graph, lines, OPTIONS } from './fixtures.js';
import type { Edge } from './fixtures.js';

interface Case {
  language: string;
  files: Record<string, string>;
  definition: [string, string, string, number];
  /** Functions that call the definition. */
  real: string[];
  /** Lines whose call cannot be attributed, as they are made on what a foreign function returns. */
  unknown?: number[];
  /** Functions of the same file whose edge to the definition the graph holds wrongly. */
  wrong?: [string, number];
  /** Functions of that file that only the graph knows, as `name` and line. */
  methods?: [string, number][];
}

const CASES: Case[] = [
  {
    language: 'Go',
    files: {
      'go.mod': 'module example.com/app\n',
      'engine/engine.go': lines(
        'package engine',
        'type Engine struct{}',
        'func (e *Engine) ServeHTTP() {}',
      ),
      'web.go': lines(
        'package web',
        'import (',
        '\t"net/http"',
        '\t"example.com/app/engine"',
        ')',
        'func static(fs http.FileSystem) {',
        '\tfileServer := http.StripPrefix("/", http.FileServer(fs))',
        '\tfileServer.ServeHTTP()',
        '}',
        'func wrap(h http.Handler) {',
        '\th.ServeHTTP()',
        '}',
        'func inline(fs http.FileSystem) {',
        '\thttp.FileServer(fs).ServeHTTP()',
        '}',
        'func ours(e *engine.Engine) {',
        '\te.ServeHTTP()',
        '}',
        'func built() {',
        '\te := engine.New()',
        '\te.ServeHTTP()',
        '}',
      ),
    },
    definition: ['ServeHTTP()', 'Engine', 'engine/engine.go', 3],
    real: ['built', 'ours'],
    unknown: [8, 14],
    wrong: ['static', 8],
  },
  {
    language: 'TypeScript',
    files: {
      'package.json': '{ "name": "app", "dependencies": { "left": "1.0.0" } }',
      'src/store.ts': lines('export class Store {', '  flush(): void {}', '}'),
      'src/use.ts': lines(
        "import { createReadStream } from 'node:fs';",
        "import { Client } from 'left';",
        "import { Store } from './store';",
        'export function stream() {',
        "  const out = createReadStream('a');",
        '  out.flush();',
        '}',
        'export function client(remote: Client) {',
        '  remote.flush();',
        '}',
        'export function built() {',
        '  const made = new Client();',
        '  made.flush();',
        '}',
        'export function ours(store: Store) {',
        '  store.flush();',
        '}',
      ),
    },
    definition: ['flush()', 'Store', 'src/store.ts', 2],
    real: ['ours'],
    unknown: [6],
    wrong: ['client', 9],
  },
  {
    language: 'Python',
    files: {
      'app/store.py': lines('class Store:', '    def update(self):', '        pass'),
      'app/use.py': lines(
        'from hashlib import md5',
        'from app.store import Store',
        'def digest():',
        '    ctx = md5()',
        '    ctx.update()',
        'def ours(store: Store):',
        '    store.update()',
        'def cloned(store):',
        '    made = copy.deepcopy(store)',
        '    made.update()',
        'def inline(store):',
        '    copy.deepcopy(store).update()',
        'import copy',
      ),
    },
    definition: ['update()', 'Store', 'app/store.py', 2],
    real: ['ours'],
    unknown: [5, 10, 12],
  },
  {
    language: 'PHP',
    files: {
      'composer.json': '{ "autoload": { "psr-4": { "App\\\\": "src/" } } }',
      'src/Store.php': lines(
        '<?php',
        'namespace App;',
        'class Store {',
        '  public function disconnect() {}',
        '}',
      ),
      'src/Use.php': lines(
        '<?php',
        'namespace App;',
        'use Vendor\\Redis\\Client;',
        'use App\\Store;',
        'class Uses {',
        '  private Client $client;',
        '  public function member() {',
        '    $this->client->disconnect();',
        '  }',
        '  public function built() {',
        '    $made = new Client();',
        '    $made->disconnect();',
        '  }',
        '  public function ours(Store $store) {',
        '    $store->disconnect();',
        '  }',
        '}',
      ),
    },
    definition: ['disconnect()', 'Store', 'src/Store.php', 4],
    real: ['ours'],
  },
  {
    language: 'Rust',
    files: {
      'Cargo.toml': '[package]\nname = "app"\n[dependencies]\nserde = "1"\n',
      'src/store.rs': lines('pub struct Store;', 'impl Store {', '    pub fn flush(&self) {}', '}'),
      'src/main.rs': lines(
        'use std::io::Stdout;',
        'use crate::store::Store;',
        'fn out(writer: &mut Stdout) {',
        '    writer.flush();',
        '}',
        'fn path() {',
        '    let made = std::io::stdout();',
        '    made.flush();',
        '}',
        'fn ours(store: &Store) {',
        '    store.flush();',
        '}',
      ),
    },
    definition: ['flush()', 'Store', 'src/store.rs', 3],
    real: ['ours'],
    unknown: [8],
  },
  {
    language: 'Java',
    files: {
      'src/com/acme/Store.java': lines(
        'package com.acme;',
        'public class Store {',
        '  public void flush() {}',
        '}',
      ),
      'src/com/acme/Use.java': lines(
        'package com.acme;',
        'import java.io.PrintStream;',
        'import com.acme.Store;',
        'public class Use {',
        '  public void out(PrintStream stream) {',
        '    stream.flush();',
        '  }',
        '  public void ours(Store store) {',
        '    store.flush();',
        '  }',
        '}',
      ),
    },
    definition: ['flush()', 'Store', 'src/com/acme/Store.java', 3],
    real: ['ours'],
    methods: [
      ['out', 5],
      ['ours', 8],
    ],
  },
];

for (const item of CASES) {
  const { language, files, definition, real, unknown = [], wrong, methods = [] } = item;
  test(`${language}: a call on an imported package is not one of the project`, async () => {
    const [label, owner, file, line] = definition;
    const user = Object.keys(files).at(-1) as string;
    const edges: Edge[] = [['type', 'target', 'method']];
    if (wrong) edges.push(['other', 'target', 'calls', user, wrong[1]]);
    const built = graph(
      [
        ['target', label, file, line],
        ['type', owner, file, line - 1],
        ...methods.map(([name, at]) => [name, `${name}()`, user, at] as const),
        ...(wrong ? [['other', `${wrong[0]}()`, user, wrong[1] - 2] as const] : []),
      ] as [string, string, string, number][],
      edges,
    );
    const query = await context(files, built);
    const answer = await callers(query, label.slice(0, -2), { ...OPTIONS, deep: true });
    assert.deepEqual(answer.results.map((result) => result.name).sort(), real);
    assert.deepEqual(
      answer.unresolved.map((call) => call.line).sort((a, b) => a - b),
      unknown,
    );
    if (wrong) {
      const made = await calls(query, wrong[0], OPTIONS);
      assert.deepEqual(made.results, []);
    }
  });
}
