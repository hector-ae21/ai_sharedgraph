import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/** The official MCP inspector, at the version this check was written against. */
const INSPECTOR = '@modelcontextprotocol/inspector@2.21.0';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const workspace = await mkdtemp(join(tmpdir(), 'sharedgraph-inspector-'));
const project = join(workspace, 'app');
const env = {
  ...process.env,
  HOME: join(workspace, 'user'),
  USERPROFILE: join(workspace, 'user'),
  SHAREDGRAPH_HOME: join(workspace, 'sharedgraph'),
  GIT_CONFIG_GLOBAL: join(workspace, 'no-gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
};

try {
  await mkdir(env.HOME, { recursive: true });
  await fixture();
  for (const era of ['legacy', 'modern']) {
    const listed = inspect(era, 'tools/list', '--strict');
    const names = listed.tools.map((tool) => tool.name).join(' ');
    expect(names === 'callers calls path impact status', `${era}: tools/list gave ${names}`);
    expect(
      listed.tools.every((tool) => tool.annotations.readOnlyHint === true),
      `${era}: a tool is not marked read-only`,
    );
    answers(era, 'callers', ['name=helper'], /main src\/app\.js:3/);
    answers(era, 'calls', ['name=main'], /helper src\/app\.js:1/);
    answers(era, 'path', ['from=main', 'to=helper'], /path from main to helper/);
    answers(era, 'impact', ['name=helper'], /1 main src\/app\.js:3/);
    answers(era, 'status', [], /^project: example\.invalid\/acme\/app at /);
  }
  console.log(`The server passes ${INSPECTOR} with and without a handshake.`);
} finally {
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}

function answers(era, tool, args, expected) {
  const given = [...args, `cwd=${project}`].flatMap((arg) => ['--tool-arg', arg]);
  const result = inspect(era, 'tools/call', '--tool-name', tool, ...given);
  const text = result.content[0].text;
  expect(!result.isError && expected.test(text), `${era}: ${tool} answered ${text}`);
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

function inspect(era, method, ...rest) {
  if (!process.env.npm_execpath) throw new Error('npm_execpath is unavailable');
  const server = [process.execPath, join(root, 'bin', 'sharedgraph.js'), 'mcp'];
  const stdout = run(
    process.execPath,
    [
      process.env.npm_execpath,
      'exec',
      '--yes',
      `--package=${INSPECTOR}`,
      '--',
      'mcp-inspector',
      '--cli',
      ...server,
      '-e',
      `SHAREDGRAPH_HOME=${env.SHAREDGRAPH_HOME}`,
      '--protocol-era',
      era,
      '--method',
      method,
      ...rest,
    ],
    workspace,
  );
  return JSON.parse(stdout);
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: 300_000 });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${args.join(' ')} failed:\n${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

async function fixture() {
  await mkdir(join(project, 'src'), { recursive: true });
  await writeFile(
    join(project, 'src', 'app.js'),
    'export function helper() {}\nexport function main() {\n  helper();\n}\n',
  );
  const git = (...args) =>
    run('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], project);
  git('init', '--quiet');
  git('add', '.');
  git('commit', '--quiet', '-m', 'first');
  git('remote', 'add', 'origin', 'https://example.invalid/acme/app.git');
  await localGraph(git('rev-parse', 'HEAD').trim());
}

/** A copy of a graph as `pull` leaves it, saying that `main` calls `helper`. */
async function localGraph(commit) {
  const base = join(env.SHAREDGRAPH_HOME, 'graphs', 'example.invalid', 'acme', 'app');
  const revision = 'a'.repeat(40);
  const node = (id, line) => ({
    id,
    label: `${id}()`,
    source_file: 'src/app.js',
    source_location: `L${line}`,
    _callable: true,
  });
  const link = {
    source: 'main',
    target: 'helper',
    relation: 'calls',
    source_file: 'src/app.js',
    source_location: 'L3',
  };
  const graph = gzipSync(
    JSON.stringify({ nodes: [node('helper', 1), node('main', 2)], links: [link] }),
  );
  const now = new Date().toISOString();
  const meta = {
    formatVersion: 1,
    project: {
      host: 'example.invalid',
      owner: 'acme',
      name: 'app',
      key: 'example.invalid/acme/app',
    },
    branch: 'main',
    commit,
    committedAt: now,
    builtAt: now,
    engine: { id: 'graphify', version: '0.9.134' },
    model: 'none',
    files: [
      {
        path: 'graph.json.gz',
        bytes: graph.length,
        sha256: createHash('sha256').update(graph).digest('hex'),
      },
    ],
    counts: { nodes: 2, edges: 1 },
  };
  await mkdir(join(base, revision), { recursive: true });
  await writeFile(join(base, revision, 'graph.json.gz'), graph);
  await writeFile(join(base, revision, 'meta.json'), JSON.stringify(meta));
  await writeFile(join(base, 'current.json'), JSON.stringify({ revision, fetchedAt: now }));
}
