import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { currentProject } from '../../src/core/project.js';
import { home } from '../../src/core/paths.js';
import { runMeasure } from '../../src/measure/index.js';
import { readQuestions } from '../../src/measure/questions.js';
import { score } from '../../src/measure/runner.js';
import { spread } from '../../src/measure/summary.js';
import type { MeasureMode, MeasurePlan, RunRecord } from '../../src/measure/types.js';
import { localCopy } from '../agents/fakes.js';
import { folder, project } from '../support/sandbox.js';
import { fakeClaude, fakeEngine, remoteRepository } from './fakes.js';

const claude = fakeClaude();
after(claude.restore);

interface Seen {
  args: string[];
  cwd: string;
  home: string;
}

const seen = (): Seen[] =>
  existsSync(claude.seen)
    ? readFileSync(claude.seen, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Seen)
    : [];
const reset = (): void => writeFileSync(claude.seen, '');
const given = (entry: Seen, option: string): string | undefined =>
  entry.args.includes(option) ? entry.args[entry.args.indexOf(option) + 1] : undefined;

function yaml(content: string): string {
  const file = join(folder(), 'questions.yml');
  writeFileSync(file, content);
  return file;
}

async function questions(): Promise<string> {
  const root = project('https://example.invalid/acme/measured.git');
  const found = await currentProject(root);
  assert.ok(found);
  localCopy(found.id, found.head);
  const target = JSON.stringify(root);
  return yaml(`questions:
  - { id: Q1, type: callers, held_out: true, project: ${target}, prompt: who calls it, expected: [createMany] }
  - { id: Q2, project: ${target}, prompt: fail please, expected: [createMany] }
`);
}

function options(
  file: string,
  confirm: (plan: MeasurePlan) => Promise<boolean> = async () => true,
) {
  const modes: MeasureMode[] = ['none', 'sharedgraph'];
  return { questions: file, out: folder(), model: 'haiku', repeat: 2, maxUsd: 4, modes, confirm };
}

const records = (file: string): RunRecord[] =>
  readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as RunRecord);

test('nothing runs until the number of runs and the limit are confirmed', async () => {
  reset();
  const plans: MeasurePlan[] = [];
  const summary = await runMeasure(
    options(await questions(), async (plan) => (plans.push(plan), false)),
  );
  assert.equal(summary.confirmed, false);
  assert.equal(summary.files, null);
  assert.deepEqual([plans[0]?.runs, plans[0]?.maxUsd, plans[0]?.maxUsdPerRun], [8, 4, 0.5]);
  assert.deepEqual(seen(), []);
});

test('every run is isolated and recorded, and failed runs are counted apart', async () => {
  reset();
  const summary = await runMeasure(options(await questions()));
  assert.deepEqual([summary.runs, summary.failed, summary.skipped], [4, 4, 0]);
  assert.ok(Math.abs(summary.spentUsd - 0.12) < 1e-9);
  assert.equal(summary.modes.none?.metrics.recall?.median, 1);
  assert.equal(summary.modes.none?.metrics.precision?.median, 0.5);
  assert.equal(summary.modes.sharedgraph?.failed, 2);
  assert.equal(summary.byType['callers']?.none?.runs, 2);
  assert.equal(summary.byType['untyped']?.none?.failed, 2);
  assert.equal(summary.byHeldOut.heldOut?.none?.runs, 2);
  assert.equal(summary.byHeldOut.other?.none?.failed, 2);
  assert.equal(Object.keys(summary.byProject).length, 1);
  assert.ok(summary.files);
  const all = records(summary.files.runs);
  assert.equal(all.length, 8);
  const good = all.find((record) => record.ok);
  assert.deepEqual(
    [good?.inputTokens, good?.cacheCreationTokens, good?.cacheReadTokens, good?.outputTokens],
    [1, 2, 3, 4],
  );
  assert.deepEqual([good?.toolCalls, good?.tools], [3, { Grep: 1, Read: 2 }]);
  assert.match(all.find((record) => !record.ok)?.error ?? '', /error_max_budget_usd/);
  assert.match(
    readFileSync(summary.files.summary, 'utf8'),
    /## By mode[\s\S]*## Held-out questions[\s\S]*## By type[\s\S]*## By project[\s\S]*## Failed runs/,
  );

  for (const entry of seen()) {
    assert.equal(given(entry, '--setting-sources'), '');
    assert.equal(given(entry, '--output-format'), 'stream-json');
    assert.ok(entry.args.includes('--verbose'));
    assert.ok(entry.args.includes('--strict-mcp-config'));
    assert.ok(entry.args.includes('--no-session-persistence'));
    assert.equal(given(entry, '--max-budget-usd'), '0.5000');
  }
  const equipped = seen().filter((entry) => given(entry, '--append-system-prompt'));
  assert.equal(equipped.length, 4);
  assert.equal(given(equipped[0] as Seen, '--allowedTools'), 'Read,Grep,Glob,Bash(sharedgraph:*)');
});

test('only the held-out questions, or all but them, can be run', async () => {
  const file = await questions();
  for (const [heldOut, id] of [
    ['only', 'Q1'],
    ['exclude', 'Q2'],
  ] as const) {
    const summary = await runMeasure({ ...options(file), modes: ['none'], repeat: 1, heldOut });
    assert.ok(summary.files);
    assert.deepEqual(
      records(summary.files.runs).map((record) => record.id),
      [id],
    );
  }
});

test('pinned projects are cloned at their commit, built once and kept apart', async () => {
  reset();
  const remote = remoteRepository('pinned');
  try {
    const file = yaml(`projects:
  app: { url: "${remote.url}", commit: "${remote.commit}" }
questions:
  - { id: P1, project: app, prompt: who, expected: [createMany], evidence: ["a:1"], rejected: [] }
`);
    const run = (modes: MeasureMode[]) =>
      runMeasure({ ...options(file), modes, repeat: 1, engine: fakeEngine() });
    const first = await run(['none', 'engine', 'sharedgraph']);
    assert.equal(first.runs, 3);
    const [built] = first.graphs;
    assert.deepEqual(
      [built?.project, built?.commit, built?.nodes, (built?.bytes ?? 0) > 0],
      ['app', remote.commit, 1, true],
    );
    assert.deepEqual(Object.keys(first.byProject), ['app']);
    const cache = join(home(), 'measure', `app-${remote.commit.slice(0, 12)}`);
    for (const entry of seen()) {
      assert.ok(entry.cwd.endsWith(join(`app-${remote.commit.slice(0, 12)}`, 'repo')));
      assert.equal(entry.home, join(cache, 'home'));
    }
    const prompts = seen().map((entry) => given(entry, '--append-system-prompt') ?? '');
    assert.equal(prompts.filter((text) => text.includes('sharedgraph callers')).length, 1);
    assert.equal(prompts.filter((text) => /affected "<name>".*--graph/.test(text)).length, 1);

    const second = await run(['sharedgraph']);
    assert.deepEqual(second.graphs, first.graphs);
  } finally {
    remote.restore();
  }
});

test('questions that are not valid are refused', async () => {
  const bad = [
    'questions:\n  - { id: Q1 }\n',
    'projects:\n  a: { url: "-x", commit: abc }\nquestions: []\n',
    'projects:\n  a: { url: "https://h/o/n", commit: main }\nquestions:\n  - { id: Q, project: a, prompt: p, expected: [x] }\n',
    'questions:\n  - { id: Q, project: ".", prompt: p, expected: [x], held_out: maybe }\n',
  ];
  for (const content of bad) {
    await assert.rejects(readQuestions(yaml(content)), { code: 'config.invalid' });
  }
});

test('answers are scored by the names or the paths in their last list', () => {
  assert.deepEqual(score('[1] then ["a::b()", "c"]', ['b', 'd']), {
    answer: ['b', 'c'],
    precision: 0.5,
    recall: 0.5,
    f1: 0.5,
  });
  const paths = score(
    '["./src\\\\app.py", "app/lib/x.js:12", "/clone/repo/y.go", "z.rs"]',
    ['src/app.py', 'lib/x.js', 'y.go', 'other/z.rs'],
    ['/clone/repo', 'app'],
  );
  assert.deepEqual(paths.answer, ['src/app.py', 'lib/x.js', 'y.go', 'z.rs']);
  assert.equal(paths.recall, 0.75);
  assert.equal(score('no list', ['a']).f1, 0);
  assert.deepEqual(spread([4, 1, 3, 2]), { median: 2.5, min: 1, q1: 1.75, q3: 3.25, max: 4 });
});
