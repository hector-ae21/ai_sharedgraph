import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { main } from '../../src/cli/main.js';
import { fakeCommand, onPath } from '../agents/fakes.js';
import { folder, gitIn, terminal } from '../support/sandbox.js';

const FIXTURES = resolve('test/migration/fixtures');
const PROJECT = 'https://example.invalid/acme/app.git';

const GRAPHIFY = `const fs = require('node:fs'), path = require('node:path');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('graphify 0.9.134'); process.exit(0); }
if (args[0] === 'cluster-only') process.exit(1);
const out = path.join(args[args.indexOf('--out') + 1], 'graphify-out');
const node = (id, file, line) => ({ id, label: id + '()', source_file: file, source_location: 'L' + line });
const nodes = [node('format', 'src/format.ts', 1), node('squeeze', 'src/format.ts', 5)];
const links = [{ source: 'format', target: 'squeeze', relation: 'calls', source_file: 'src/format.ts', source_location: 'L2' }];
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'graph.json'), JSON.stringify({ nodes, links }));
`;

/**
 * What versions published before wrote: a store, a fetched copy, the settings of
 * the user and of the coding agents. Paths are written as `{{NAME:n}}`, where `n`
 * counts how many times the text around them escapes them as JSON.
 */
function install(version: string) {
  const from = join(FIXTURES, version);
  const work = folder();
  const at = {
    home: join(work, 'home'),
    user: join(work, 'user'),
    store: join(work, 'store.git'),
    project: join(work, 'app'),
    former: join(work, 'former', 'bin', 'sharedgraph.js'),
  };
  gitIn(work, 'clone', '--quiet', '--mirror', join(from, 'store.bundle'), at.store);
  gitIn(
    work,
    'clone',
    '--quiet',
    '-c',
    'core.autocrlf=false',
    join(FIXTURES, 'project.bundle'),
    at.project,
  );
  gitIn(at.project, 'remote', 'set-url', 'origin', PROJECT);
  const values: Record<string, string> = {
    BIN: at.former,
    NODE: process.execPath,
    USER: at.user,
    STORE: at.store.replaceAll('\\', '/'),
    DOT: '.',
  };
  const filled = (text: string): string =>
    text.replace(/\{\{([A-Z]+):(\d)\}\}/g, (_, name: string, depth: string) => {
      let value = values[name] as string;
      for (let step = 0; step < Number(depth); step += 1)
        value = JSON.stringify(value).slice(1, -1);
      return value;
    });
  for (const part of ['home', 'user'] as const) {
    if (!existsSync(join(from, part))) continue;
    cpSync(join(from, part), at[part], { recursive: true });
    for (const name of readdirSync(at[part], { recursive: true, encoding: 'utf8' })) {
      if (!/\.(?:json|toml|yml)$/.test(name) || name.endsWith('meta.json')) continue;
      const file = join(at[part], name);
      writeFileSync(file, filled(readFileSync(file, 'utf8')));
    }
  }
  const noted = 'agents-setup.json';
  if (existsSync(join(from, 'home', noted))) {
    const file = join(at.home, noted);
    const records = JSON.parse(readFileSync(file, 'utf8')) as { file: string }[];
    for (const record of records) record.file = realpathSync.native(record.file);
    writeFileSync(file, JSON.stringify(records));
  }
  return at;
}

async function cli(cwd: string, ...argv: string[]) {
  const io = terminal();
  const code = await main(argv, io, cwd);
  return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
}

async function answer(cwd: string, ...argv: string[]) {
  const result = await cli(cwd, ...argv, '--json');
  assert.equal(result.code, 0, `${argv.join(' ')}: ${result.err}`);
  return JSON.parse(result.out) as Record<string, unknown>;
}

/** Sends the address of the project to a repository of this computer while `task` runs. */
async function reaching<T>(repository: string, task: () => Promise<T>): Promise<T> {
  process.env.GIT_CONFIG_COUNT = '1';
  process.env.GIT_CONFIG_KEY_0 = `url.${pathToFileURL(repository).href}.insteadOf`;
  process.env.GIT_CONFIG_VALUE_0 = PROJECT;
  try {
    return await task();
  } finally {
    delete process.env.GIT_CONFIG_COUNT;
    delete process.env.GIT_CONFIG_KEY_0;
    delete process.env.GIT_CONFIG_VALUE_0;
  }
}

const versions = readdirSync(FIXTURES).filter((name) => /^0\.\d+\.\d+$/.test(name));

test('there are fixtures of every version before 1.0', () => {
  assert.deepEqual(versions, ['0.1.0', '0.2.0', '0.3.0', '0.4.0', '0.5.0', '0.6.0', '0.7.0']);
});

for (const version of versions) {
  const minor = Number(version.split('.')[1]);

  test(`what ${version} wrote keeps working`, async (t) => {
    const at = install(version);
    const path = onPath();
    const environment = { ...process.env };
    t.after(() => {
      path.restore();
      for (const name of ['SHAREDGRAPH_HOME', 'HOME', 'USERPROFILE']) {
        process.env[name] = environment[name];
      }
    });
    fakeCommand(path.dir, 'graphify', GRAPHIFY);
    fakeCommand(path.dir, 'claude', `if (process.argv.includes('--json')) console.log('[]');`);
    process.env.SHAREDGRAPH_HOME = at.home;
    process.env.HOME = at.user;
    process.env.USERPROFILE = at.user;
    const run = (...argv: string[]) => cli(at.project, ...argv);
    const data = (...argv: string[]) => answer(at.project, ...argv);

    const status = await data('status');
    assert.equal((status['graph'] as { behind: number }).behind, 0);
    if (minor >= 3) {
      const refused = await run('callers', 'format');
      assert.match(refused.err, /^signature\.missing: /);
      assert.equal((await data('pull'))['updated'], false);
    }
    const callers = await run('callers', 'format');
    assert.match(callers.out, /build src\/greeter\.ts/, callers.err);
    const verified = await data('verify', '--all');
    const [graph] = verified['graphs'] as { problems: unknown[]; signer: string }[];
    assert.deepEqual(graph?.problems, []);
    assert.equal(graph?.signer, minor >= 3 ? 'fixture' : 'unchecked');
    assert.equal((await data('pull'))['updated'], false);
    rmSync(join(at.home, 'graphs'), { recursive: true });
    assert.equal((await data('pull'))['updated'], true);
    assert.match((await run('hook', 'session-start')).out, /has a code graph/);
    assert.equal((await run('doctor')).code, 0);
    if (minor >= 5) {
      const stats = await data('stats');
      assert.ok((stats['commands'] as Record<string, number>)['callers']);
      assert.deepEqual((await data('group', 'list'))['groups'], { shop: ['app'] });
    }
    const page = await run('site', '--out', join(dirname(at.home), 'page'));
    assert.match(page.out, /^published app /, page.err);

    if (minor >= 2) {
      const job = () => gitIn(at.store, 'show', 'main:.github/workflows/sharedgraph.yml');
      assert.ok(job().includes(`sharedgraph@${version}`));
      assert.ok(job().includes('sharedgraph sync "$STORE_URL"'));
      const ci = await data('init', at.store, '--ci', 'github');
      assert.notEqual((ci['ci'] as { state: string }).state, 'created');
    }
    const current = await reaching(at.project, () => data('sync', at.store, '--only', 'app'));
    assert.equal((current['projects'] as { state: string }[])[0]?.state, 'current');

    assert.equal((await run('build')).code, 0);
    const published = await data('publish', '--force');
    assert.ok(published['revision']);
    assert.equal(published['project'], 'app');
    const full = await reaching(at.project, () => data('sync', at.store, '--full'));
    assert.equal((full['projects'] as { state: string }[])[0]?.state, 'published');
    assert.equal((await run('pull')).code, 0);

    if (minor >= 4) {
      const agents = ['setup', '--agent', 'codex', '--agent', 'cursor'];
      const moved = await run(...agents);
      assert.equal(moved.code, 0, moved.out);
      const config = readFileSync(join(at.user, '.codex', 'config.toml'), 'utf8');
      const bin = fileURLToPath(new URL('../../bin/sharedgraph.js', import.meta.url));
      assert.ok(config.includes(JSON.stringify(bin)), 'the entry names this installation');
      assert.equal((await run('uninstall')).code, 0);
      for (const file of [join('.codex', 'config.toml'), join('.cursor', 'mcp.json')]) {
        assert.equal(existsSync(join(at.user, file)), false, file);
      }
    }
  });
}
