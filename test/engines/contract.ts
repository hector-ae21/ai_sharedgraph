import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { run } from '../../src/core/exec.js';
import { currentProject } from '../../src/core/project.js';
import { callers, calls } from '../../src/query/calls.js';
import { loadGraph } from '../../src/query/graph.js';
import { impact } from '../../src/query/impact.js';
import { callPath } from '../../src/query/path.js';
import { graphDefinitions } from '../../src/query/symbols.js';
import { openGitStore } from '../../src/storage/git-store.js';
import { buildGraph } from '../../src/sync/build.js';
import { publishGraph } from '../../src/sync/publish.js';
import type { Engine, ModelPolicy, QueryContext } from '../../src/types/index.js';
import { newStore } from '../storage/fixtures.js';
import { folder, project } from '../support/sandbox.js';
import { untouched } from '../support/untouched.js';
import { EXCLUDE, FIXTURE } from './fixture.js';

/** An engine adapter to check. */
export interface EngineUnderTest {
  /** Engine id. */
  id: string;
  /** The adapter, with the program or the process runner replaced. */
  create(options: { command?: string; exec?: typeof run }): Engine;
  /** The program to run, when it is not the one found on `PATH`. */
  command?: string;
  /** Model policies the engine cannot use. */
  refused: string[];
  /** Why the checks do not run here. */
  skip?: string | false;
}

const QUERY = { deep: false, tests: true, limit: 30 };

/** Calls of the fixture that every engine has to record, as caller and callee. */
const CALLS = [
  ['run', 'build'],
  ['build', 'format'],
  ['checkFormat', 'format'],
  ['format', 'squeeze'],
] as const;

function contents(root: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    result[relative(root, path)] = entry.isFile()
      ? createHash('sha256').update(readFileSync(path)).digest('hex')
      : 'folder';
  }
  return result;
}

function sources(): string {
  const root = folder();
  for (const [name, content] of Object.entries(FIXTURE)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return root;
}

/**
 * The checks every engine has to pass.
 *
 * @param under - The adapter.
 */
export function engineContract(under: EngineUnderTest): void {
  const { id, create, skip = false } = under;
  const options = under.command === undefined ? {} : { command: under.command };
  const request = (model = 'none') => ({
    source: sources(),
    output: folder(),
    model: model as ModelPolicy,
    exclude: EXCLUDE,
  });
  const faulty = (
    fault: (
      command: string,
      args: string[],
      given: Parameters<typeof run>[2],
    ) => ReturnType<typeof run>,
  ): Engine =>
    create({
      ...options,
      exec: (command, args, given) =>
        args.includes('--version') ? run(command, args, given) : fault(command, args, given),
    });

  test(`${id}: it is detected, and only its supported versions are taken`, { skip }, async () => {
    const engine = create(options);
    assert.equal(engine.id, id);
    const found = await engine.detect();
    assert.ok(found, `${id} was not found`);
    assert.ok(engine.supported(found.version), found.version);
    assert.ok(!engine.supported('999.0.0'));
    const absent = create({ command: join(folder(), 'absent') });
    assert.equal(await absent.detect(), null);
    await assert.rejects(absent.build(request()), { code: 'engine.missing' });
    const other = create({
      ...options,
      exec: async () => ({ code: 0, stdout: Buffer.from('engine 999.0.0\n'), stderr: '' }),
    });
    await assert.rejects(other.build(request()), { code: 'engine.unsupported' });
  });

  test(`${id}: a model it cannot use is refused by name`, { skip }, async () => {
    for (const model of ['openai', ...under.refused]) {
      await assert.rejects(create(options).build(request(model)), {
        code: 'model.denied',
        message: new RegExp(model),
      });
    }
  });

  test(`${id}: a failure and a timeout are engine errors`, { skip }, async () => {
    const failing = faulty(async () => ({
      code: 1,
      stdout: Buffer.alloc(0),
      stderr: 'it broke',
    }));
    await assert.rejects(failing.build(request()), { code: 'engine.failed', message: /it broke/ });
    const slow = faulty((command, args, given) => run(command, args, { ...given, timeoutMs: 1 }));
    await assert.rejects(slow.build(request()), { code: 'engine.failed' });
  });

  test(`${id}: the sources are not changed`, { skip }, async () => {
    const asked = request();
    const before = contents(asked.source);
    await create(options).build(asked);
    assert.deepEqual(contents(asked.source), before);
  });

  test(`${id}: its graph answers the queries and can be published`, { skip }, async () => {
    const root = project('https://example.invalid/acme/app.git', { ...FIXTURE });
    const found = await currentProject(root);
    assert.ok(found);
    const settings = { engine: id, model: 'none' as const, exclude: EXCLUDE };
    const build = () => buildGraph({ id: found.id, root, ref: 'HEAD' }, settings, create(options));
    const bundle = await untouched(root, build);
    assert.equal(bundle.meta.engine.id, id);
    const graph = await loadGraph(bundle.dir);
    assert.deepEqual(bundle.meta.counts, { nodes: graph.nodes.length, edges: graph.edges.length });
    assert.equal((await build()).meta.files[0]?.sha256, bundle.meta.files[0]?.sha256);

    for (const node of graph.nodes) {
      const file = node.source_file;
      if (file) assert.ok(!file.startsWith('generated') && !file.startsWith('/'), file);
    }
    const definitions = new Map(graphDefinitions(graph).map((item) => [item.key, item]));
    const named = (key: string): string => definitions.get(key)?.name ?? '';
    for (const [from, to] of CALLS) {
      const edge = graph.edges.find(
        (item) =>
          item.relation === 'calls' && named(item.source) === from && named(item.target) === to,
      );
      assert.ok(edge, `${from} calls ${to}`);
      assert.match(String(edge.source_location), /^L\d+$/);
      assert.ok(FIXTURE[String(edge.source_file)], 'the file of the call');
    }
    const owned = [...definitions.values()].filter((item) => item.owner === 'Greeter');
    assert.deepEqual(owned.map((item) => item.name).sort(), ['build', 'run']);
    assert.ok(graph.edges.some((edge) => edge.relation.startsWith('imports')));

    const context: QueryContext = { graph, meta: bundle.meta, project: found };
    const into = await callers(context, 'format', QUERY);
    assert.deepEqual(into.results.map((item) => item.name).sort(), ['build', 'checkFormat']);
    assert.ok(into.results.every((item) => item.source !== 'text'));
    const out = await calls(context, 'build', QUERY);
    assert.deepEqual(
      out.results.map((item) => item.name),
      ['format'],
    );
    const path = await callPath(context, 'main', 'squeeze');
    assert.deepEqual(
      path.steps.map((step) => step.name),
      ['main', 'run', 'build', 'format', 'squeeze'],
    );
    const affected = await impact(context, 'squeeze', { depth: 6, limit: 30 });
    assert.deepEqual(affected.callers.map((item) => item.name).sort(), [
      'build',
      'format',
      'main',
      'run',
    ]);
    assert.deepEqual(
      affected.tests.map((item) => item.name),
      ['checkFormat'],
    );

    const store = await openGitStore(
      await newStore({
        version: 1,
        defaults: { engine: id, model: 'none', exclude: [] },
        projects: { app: { url: 'https://example.invalid/acme/app.git', branch: 'main' } },
      }),
    );
    await publishGraph(store, 'app', bundle);
    assert.equal((await store.find('app'))?.meta?.engine.id, id);
  });
}
