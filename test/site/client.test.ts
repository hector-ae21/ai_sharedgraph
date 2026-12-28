import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dataScript } from '../../src/site/escape.js';
import { siteGraph } from '../../src/site/graph.js';
import type { Graph, SiteGraph } from '../../src/types/index.js';
import { load, plain } from './client.js';

const client = load(['model', 'search', 'neighbors']);

function graph(labels: string[], edges: [number, number, string][], files: string[] = []): Graph {
  return {
    nodes: labels.map((label, at) => ({
      id: `n${at}`,
      label,
      source_file: files[at] ?? 'src/a.js',
      source_location: `L${at + 2}`,
    })),
    edges: edges.map(([source, target, relation]) => ({
      source: `n${source}`,
      target: `n${target}`,
      relation,
    })),
  };
}

const model = (of: Graph) => client.buildModel(siteGraph(of));

test('a search ignores accents and case, and ranks exact, prefix, substring and path', () => {
  const built = model(
    graph(
      ['recafe()', 'Cafetera', '.Café()', 'other()'],
      [],
      ['src/a.js', 'src/a.js', 'src/a.js', 'src/cafe/x.js'],
    ),
  );
  const index = client.searchIndex(built);
  const found = client.searchSymbols(built, index, 'CAFÉ', 10);
  assert.deepEqual(plain(found), { nodes: [2, 1, 0, 3], total: 4 });
  assert.deepEqual(plain(client.searchSymbols(built, index, 'cafe()', 2)).nodes, [2, 1]);
  assert.equal(client.searchSymbols(built, index, '   ', 10).total, 0);
});

test('equal matches are ordered by how connected they are', () => {
  const built = model(graph(['ab1()', 'ab2()', 'x()'], [[2, 1, 'calls']]));
  const found = client.searchSymbols(built, client.searchIndex(built), 'ab', 10);
  assert.deepEqual(plain(found).nodes, [1, 0]);
});

test('neighbors are grouped by relation and direction, each one once', () => {
  const built = model(
    graph(
      ['main()', 'b()', 'a()', 'Type'],
      [
        [1, 0, 'calls'],
        [2, 0, 'calls'],
        [2, 0, 'calls'],
        [3, 0, 'references'],
        [0, 0, 'calls'],
        [0, 3, 'references'],
      ],
    ),
  );
  const around = plain(client.neighborhood(built, 0));
  const named = (side: typeof around.incoming) =>
    side.map(({ relation, nodes }) => [
      built.graph.relations[relation],
      nodes.map((node) => client.nameOf(built, node)),
    ]);
  assert.deepEqual(named(around.incoming), [
    ['calls', ['a()', 'b()', 'main()']],
    ['references', ['Type']],
  ]);
  assert.deepEqual(named(around.outgoing), [
    ['calls', ['main()']],
    ['references', ['Type']],
  ]);
  assert.equal(client.degreeOf(built, 0), 7);
});

test('places are shared so that every group shows one before any shows two', () => {
  assert.deepEqual(plain(client.sharePlaces([50, 1, 3], 7)), [3, 1, 3]);
  assert.deepEqual(plain(client.sharePlaces([2], 9)), [2]);
  assert.deepEqual(plain(client.sharePlaces([4, 4, 4], 2)), [1, 1, 0]);
});

test('names that are keys of an object are names like any other', () => {
  const built = model(
    graph(
      ['__proto__', 'constructor()', 'toString'],
      [
        [0, 1, '__proto__'],
        [2, 1, 'constructor'],
      ],
    ),
  );
  const index = client.searchIndex(built);
  assert.deepEqual(plain(client.searchSymbols(built, index, '__proto__', 5)).nodes, [0]);
  assert.equal(client.neighborhood(built, 1).incoming.length, 2);
});

test('a data file cannot be broken out of, and gives back what was put in', () => {
  const hostile = '</script><!--<img src=x onerror=alert(1)>&\u2028\u2029';
  const data = siteGraph(graph(['__proto__', hostile], [[0, 1, 'constructor']]));
  const script = dataScript(1, data);
  assert.ok(!/[<>&\u2028\u2029]/.test(script));
  let received: SiteGraph | undefined;
  const run = new Function('sharedgraphData', script) as (
    register: (id: number, value: SiteGraph) => void,
  ) => void;
  run((_, value) => (received = value));
  assert.deepEqual(received, data);
  assert.ok(received?.strings.includes('__proto__'));
  assert.ok(received?.strings.includes('</script><!--<img src=x onerror=alert(1)>& '));
});

test('a page holds names and places, not the text of the sources', () => {
  const data = siteGraph({
    nodes: [
      { id: 'f', label: 'a.js', source_file: 'src\\a.js', source_location: 'L1', secret: 'x' },
      { id: 'm', label: '.run()', source_file: 'src/a.js', source_location: 'L4' },
      { id: 'c', label: 'Box', source_file: 'src/a.js', _callable_class: true },
      { id: 'd', label: 'Title\u202e', file_type: 'document' },
      { id: 'r', label: 'A comment from the sources', file_type: 'rationale' },
      { id: 'l', label: 'x'.repeat(1000) },
    ],
    edges: [
      { source: 'r', target: 'm', relation: 'rationale_for', context: 'source text' },
      { source: 'f', target: 'm', relation: 'contains' },
      { source: 'f', target: 'gone', relation: 'calls' },
    ],
  });
  assert.deepEqual(data.files, ['src/a.js']);
  assert.deepEqual(data.kinds, ['file', 'method', 'class', 'document']);
  assert.deepEqual(data.relations, ['contains']);
  assert.deepEqual(data.edges, [0, 1, 0]);
  assert.equal(data.strings.at(-1)?.length, 200);
  assert.ok(data.strings.includes('Title'));
  assert.doesNotMatch(JSON.stringify(data), /comment|source text|secret/);
});
