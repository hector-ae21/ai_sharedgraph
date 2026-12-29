import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import type { run } from '../../src/core/exec.js';
import type { ModelPolicy } from '../../src/types/index.js';
import { getEngine } from '../../src/engines/index.js';
import { NothingToAnalyze } from '../../src/engines/common.js';
import { createGraphifyEngine } from '../../src/engines/graphify.js';
import { buildGraph } from '../../src/sync/build.js';
import { folder, project } from '../support/sandbox.js';
import { untouched } from '../support/untouched.js';

function fake(version = '0.9.134') {
  const calls: { args: string[]; env: Record<string, string | undefined> }[] = [];
  const exec: typeof run = async (_command, args, options = {}) => {
    calls.push({ args, env: { ...process.env, ...options.env } });
    if (args[0] === 'extract') {
      const output = join(args[args.indexOf('--out') + 1] as string, 'graphify-out');
      mkdirSync(output, { recursive: true });
      writeFileSync(join(output, 'graph.json'), '{"nodes":[{}],"links":[{},{}]}');
    }
    return { code: 0, stdout: Buffer.from(`graphify ${version}\n`), stderr: '' };
  };
  return { calls, engine: createGraphifyEngine({ exec }) };
}

const request = (model: string) => ({
  source: folder(),
  output: folder(),
  model: model as ModelPolicy,
  exclude: ['*.svg', 'dist/**', '-h'],
});

test('keys reach graphify only when the policy allows the model', async (t) => {
  const names = ['GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'GRAPHIFY_BACKEND', 'CUSTOM_API_KEY'];
  for (const name of names) process.env[name] = 'secret';
  t.after(() => names.forEach((name) => delete process.env[name]));
  const extract = async (model: 'none' | 'gemini') => {
    const { calls, engine } = fake();
    const result = await engine.build(request(model));
    assert.deepEqual(result.counts, { nodes: 1, edges: 2 });
    return calls.find((call) => call.args[0] === 'extract')!;
  };
  const local = await extract('none');
  assert.ok(local.args.includes('--code-only'));
  assert.deepEqual(local.args.slice(-3), ['--exclude=*.svg', '--exclude=dist/**', '--exclude=-h']);
  for (const name of names) assert.equal(local.env[name], undefined);
  const gemini = await extract('gemini');
  assert.deepEqual(gemini.args.slice(2, 4), ['--backend', 'gemini']);
  assert.equal(local.env.GRAPHIFY_NO_AUTO_REFRESH, '1');
  assert.equal(gemini.env.GEMINI_API_KEY, 'secret');
  assert.equal(gemini.env.ANTHROPIC_API_KEY, undefined);
});

test('claude gets its key and local stays on this computer', async (t) => {
  const names = ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'GEMINI_API_KEY', 'HTTPS_PROXY'];
  for (const name of names) process.env[name] = 'http://elsewhere.invalid';
  t.after(() => names.forEach((name) => delete process.env[name]));
  const extract = async (model: 'claude' | 'local') => {
    const { calls, engine } = fake();
    await engine.build(request(model));
    return calls.find((call) => call.args[0] === 'extract')!;
  };
  const claude = await extract('claude');
  assert.deepEqual(claude.args.slice(2, 4), ['--backend', 'claude']);
  assert.ok(claude.env.ANTHROPIC_API_KEY);
  assert.equal(claude.env.ANTHROPIC_BASE_URL, undefined);
  assert.equal(claude.env.GEMINI_API_KEY, undefined);
  const local = await extract('local');
  assert.deepEqual(local.args.slice(2, 4), ['--backend', 'ollama']);
  assert.equal(local.env.OLLAMA_BASE_URL, 'http://localhost:11434/v1');
  assert.equal(local.env.ANTHROPIC_API_KEY, undefined);
  assert.equal(local.env.HTTPS_PROXY, undefined);
  assert.equal(local.env.NO_PROXY, '*');
});

test('local is refused when Ollama would not be on this computer', async (t) => {
  const names = ['OLLAMA_BASE_URL', 'OLLAMA_HOST', 'OLLAMA_MODEL'];
  t.after(() => names.forEach((name) => delete process.env[name]));
  const address = async (variables: Record<string, string>): Promise<string | undefined> => {
    for (const name of names) delete process.env[name];
    Object.assign(process.env, variables);
    const { calls, engine } = fake();
    await engine.build(request('local'));
    return calls.find((call) => call.args[0] === 'extract')!.env.OLLAMA_BASE_URL;
  };
  assert.equal(await address({ OLLAMA_HOST: '0.0.0.0' }), 'http://127.0.0.1:11434/v1');
  assert.equal(await address({ OLLAMA_HOST: ':8080' }), 'http://localhost:8080/v1');
  assert.equal(await address({ OLLAMA_BASE_URL: 'http://[::1]:1/v1' }), 'http://[::1]:1/v1');
  const elsewhere: Record<string, string>[] = [
    { OLLAMA_BASE_URL: 'http://10.0.0.2:11434/v1' },
    { OLLAMA_BASE_URL: 'http://127.evil.invalid/v1' },
    { OLLAMA_HOST: 'models.invalid' },
    { OLLAMA_MODEL: 'gpt-oss:120b-cloud' },
  ];
  for (const variables of elsewhere) {
    await assert.rejects(address(variables), { code: 'model.denied' });
  }
});

test('other models and versions are refused', async () => {
  await assert.rejects(fake().engine.build(request('openai')), { code: 'model.denied' });
  await assert.rejects(fake().engine.build(request('claude-cli')), { code: 'model.denied' });
  for (const version of ['0.9.133', '0.10.0', '1.9.134']) {
    await assert.rejects(fake(version).engine.build(request('none')), {
      code: 'engine.unsupported',
    });
  }
  const absent = createGraphifyEngine({ command: join(folder(), 'graphify') });
  assert.equal(await absent.detect(), null);
  await assert.rejects(absent.build(request('none')), { code: 'engine.missing' });
  await assert.rejects(getEngine('other'), { code: 'engine.missing' });
});

const binary = process.env.SHAREDGRAPH_TEST_GRAPHIFY;

test(
  'graphify builds a graph without writing in the project',
  { skip: binary ? false : 'SHAREDGRAPH_TEST_GRAPHIFY is not set' },
  async () => {
    const root = project(undefined, {
      'src/app.ts':
        'export function main() { return helper(); }\nfunction helper() { return 1; }\n',
      'dist/app.js': 'export function built() {}\n',
    });
    const engine = createGraphifyEngine({ command: binary! });
    const id = {
      host: 'example.invalid',
      owner: 'acme',
      name: 'real',
      key: 'example.invalid/acme/real',
    };
    const settings = { engine: 'graphify', model: 'none' as const, exclude: ['dist/**', '-h'] };
    const build = () => buildGraph({ id, root, ref: 'HEAD' }, settings, engine);
    const first = await untouched(root, build);
    const graph = JSON.parse(
      gunzipSync(readFileSync(join(first.dir, 'graph.json.gz'))).toString(),
    ) as { nodes: { label: string; source_file: string }[]; links: { relation: string }[] };
    assert.ok(graph.links.some((edge) => edge.relation === 'calls'));
    assert.ok(graph.nodes.every((node) => !node.source_file.startsWith('dist')));
    assert.equal(first.meta.counts.nodes, graph.nodes.length);
    assert.ok(first.meta.files.some((file) => file.path === 'report.md'));
    assert.equal((await build()).meta.files[0]?.sha256, first.meta.files[0]?.sha256);
  },
);

test('sources with nothing to analyze are told apart from other failures', async () => {
  const empty = '[graphify extract] graph is empty \u2014 extraction produced no nodes.';
  const build = (code: number, stderr: string, graph?: string) => {
    const exec: typeof run = async (_command, args) => {
      if (args[0] === 'extract' && graph) {
        const output = join(args[args.indexOf('--out') + 1] as string, 'graphify-out');
        mkdirSync(output, { recursive: true });
        writeFileSync(join(output, 'graph.json'), graph);
      }
      const status = args[0] === 'extract' ? code : 0;
      return { code: status, stdout: Buffer.from('graphify 0.9.134\n'), stderr };
    };
    return createGraphifyEngine({ exec }).build(request('none'));
  };
  const nothing = (error: unknown) => error instanceof NothingToAnalyze;
  await assert.rejects(build(1, `scanning\n${empty}\n`), nothing);
  await assert.rejects(build(0, '', '{}'), nothing);
  for (const [code, stderr, graph] of [
    [1, 'Traceback: boom'],
    [1, `AST extraction failed\n${empty}`],
    [1, `all 3 semantic chunks failed\n${empty}`],
    [1, '2 dispatched file(s) produced no nodes'],
    [0, '', 'not json'],
  ] as const) {
    await assert.rejects(build(code, stderr, graph), (error) => {
      return !nothing(error) && (error as { code: string }).code === 'engine.failed';
    });
  }
});

test('a path that is too long is explained', async () => {
  for (const stderr of ['OSError: [WinError 206] too long', 'Error: ENAMETOOLONG: name too long']) {
    const exec: typeof run = async (_command, args) => ({
      code: args[0] === 'extract' ? 1 : 0,
      stdout: Buffer.from('graphify 0.9.134\n'),
      stderr,
    });
    await assert.rejects(createGraphifyEngine({ exec }).build(request('none')), {
      code: 'engine.failed',
      hint: /SHAREDGRAPH_HOME/,
    });
  }
});
