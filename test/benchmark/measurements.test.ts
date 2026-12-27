import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const load = (file: string) => import(pathToFileURL(resolve('benchmark', file)).href);

const run = (id: string, mode: string, repetition: number, tokens: number, f1 = 1) => ({
  id,
  project: 'app',
  type: 'callers',
  mode,
  repetition,
  ok: true,
  inputTokens: tokens - 30,
  cacheReadTokens: 10,
  cacheCreationTokens: 10,
  outputTokens: 10,
  toolCalls: mode === 'none' ? 3 : 1,
  costUsd: tokens / 1_000_000,
  f1,
  ms: 1234,
});

const RUNS = [
  run('a', 'none', 1, 1000),
  run('a', 'none', 2, 3000, 0.5),
  run('a', 'sharedgraph', 1, 1000),
  run('a', 'sharedgraph', 2, 1000),
  run('b', 'none', 1, 500),
  run('b', 'none', 2, 500),
  run('b', 'sharedgraph', 1, 600),
  { ...run('b', 'sharedgraph', 2, 600), ok: false },
];

test('totals count every run and take tokens from the finished ones', async () => {
  const { byMode } = await load('stats.mjs');
  const { none, sharedgraph, engine } = byMode(RUNS);
  assert.equal(engine, undefined);
  assert.deepEqual(none, {
    runs: 4,
    failed: 0,
    correct: 3,
    shellRuns: 0,
    meanTokens: 1250,
    medianTokens: 750,
    meanCostUsd: 0.00125,
    meanToolCalls: 3,
  });
  assert.equal(sharedgraph.failed, 1);
  assert.equal(sharedgraph.correct, 3);
  assert.equal(sharedgraph.meanTokens, 866.666667);
});

test('the difference pairs the rounds of each question and repeats with a seed', async () => {
  const { compare } = await load('stats.mjs');
  const found = compare(RUNS);
  assert.equal(found.questions, 2);
  assert.deepEqual(found.tokens, { value: -450, low: -1000, high: 100 });
  assert.equal(found.tokensRelative.value, -0.36);
  assert.equal(found.tokensRelative.low, -0.5);
  assert.equal(found.tokensRelative.high, 0.2);
  assert.deepEqual(compare(RUNS), found);
});

test('a published run has no response time and nothing local', async () => {
  const { publishable } = await load('stats.mjs');
  const published = publishable(run('a', 'none', 1, 100), 2);
  assert.equal(published.round, 2);
  assert.equal(published.ms, undefined);
  assert.throws(() => publishable({ ...run('a', 'none', 1, 100), answer: ['C:\\x\\y'] }, 1));
});

test('the summary, the charts and the tables match the raw runs', async () => {
  const { outputs } = await load('summary.mjs');
  for (const [path, expected] of await outputs()) {
    const found = (await readFile(resolve(path), 'utf8')).replaceAll('\r\n', '\n');
    assert.equal(found, expected, `${path} is out of date: run node benchmark/summary.mjs`);
  }
});
