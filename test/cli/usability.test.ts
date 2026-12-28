import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { commands } from '../../src/cli/commands/index.js';
import { main } from '../../src/cli/main.js';
import { parseStoreConfig, writeUserConfig } from '../../src/core/config.js';
import { git } from '../../src/core/exec.js';
import { home } from '../../src/core/paths.js';
import { plural } from '../../src/core/text.js';
import { classify } from '../../src/storage/remote.js';
import { openGitStore } from '../../src/storage/git-store.js';
import { publishGraph } from '../../src/sync/publish.js';
import { buildGraph } from '../../src/sync/build.js';
import { currentProject } from '../../src/core/project.js';
import { CONFIG, fakeEngine, newStore } from '../storage/fixtures.js';
import { folder, project, terminal } from '../support/sandbox.js';

const SHORTER = /Set SHAREDGRAPH_HOME to a shorter folder/;

async function cli(argv: string[], cwd: string = folder()) {
  const io = terminal();
  const code = await main(argv, io, cwd);
  return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
}

test('a path too long for Git says to shorten the home folder', async () => {
  const failure = classify({
    code: 128,
    stdout: Buffer.alloc(0),
    stderr: "fatal: cannot create directory at 'x': Filename too long",
  });
  assert.equal(failure.code, 'git.failed');
  assert.match(failure.hint ?? '', SHORTER);
  await assert.rejects(git(['init', '--bare', join(folder(), 'x'.repeat(300))]), {
    hint: SHORTER,
  });
});

test('only the model policies that work are accepted', () => {
  for (const model of ['openai', 'claude-cli']) {
    const text = `version: 1
defaults: { engine: graphify, model: ${model}, exclude: [] }
projects: {}
`;
    assert.throws(() => parseStoreConfig(text), {
      code: 'config.invalid',
      message: /model must be one of none, local, gemini, claude/,
    });
  }
});

test('an invalid config.yml is named once, and status reports it without failing', async () => {
  const root = project('https://example.invalid/acme/broken.git');
  await writeUserConfig({ version: 1, stores: {} });
  writeFileSync(join(home(), 'config.yml'), 'version: 1\nstores: {nope: x}\n');
  try {
    const status = await cli(['status'], root);
    assert.equal(status.code, 3, status.err);
    assert.match(status.out, /^store: cannot be read \(config\.invalid\)$/m);
    assert.match(status.out, /^graph: none here; run sharedgraph doctor$/m);
    const doctor = await cli(['doctor'], root);
    assert.equal(doctor.code, 1);
    assert.equal(doctor.out.split('stores.nope').length, 2, doctor.out);
  } finally {
    await writeUserConfig({ version: 1, stores: {} });
  }
});

test('a questions file that is not there is named', async () => {
  const cwd = folder();
  const options = ['--out', 'results', '--model', 'haiku', '--max-usd', '1'];
  const { code, err } = await cli(['measure', 'absent.yml', ...options], cwd);
  assert.equal(code, 1);
  assert.ok(err.includes(`config.invalid: Cannot read ${join(cwd, 'absent.yml')}.`), err);
  assert.match(err, /^hint: Check that the file exists/m);
});

test('a graph published under an old address is rebuilt, not pulled', async () => {
  const renamedUrl = 'https://example.invalid/acme/after.git';
  const projects = { app: { url: renamedUrl, branch: 'main' } };
  const store = await newStore({ ...CONFIG, projects });
  await writeUserConfig({ version: 1, stores: { 'example.invalid/acme': store } });
  const build = async (url: string) => {
    const found = await currentProject(project(url));
    assert.ok(found);
    const settings = { engine: 'graphify', model: 'none' as const, exclude: [] };
    const source = { id: found.id, root: found.root, ref: 'main' };
    return { root: found.root, bundle: await buildGraph(source, settings, fakeEngine()) };
  };
  const old = await build('https://example.invalid/acme/before.git');
  await publishGraph(await openGitStore(store), 'app', old.bundle);
  const renamed = await build(renamedUrl);

  const status = await cli(['status'], renamed.root);
  assert.equal(status.code, 3, status.out + status.err);
  assert.match(status.out, /^graph: none here; run sharedgraph build$/m);
  assert.match(status.out, /old address example\.invalid\/acme\/before; build and publish/);
  assert.doesNotMatch(status.out, /sharedgraph pull/);
  for (const argv of [['pull'], ['pull', '--dry-run']]) {
    const pull = await cli(argv, renamed.root);
    assert.equal(pull.code, 3, pull.out + pull.err);
    assert.match(pull.err, /graph\.missing: .* old address example\.invalid\/acme\/before\./);
  }

  const published = await publishGraph(await openGitStore(store), 'app', renamed.bundle);
  assert.equal(published.skipped, undefined);
  assert.match(published.warnings.join(), /belonged to example\.invalid\/acme\/before/);
  assert.equal((await cli(['pull'], renamed.root)).code, 0);
  await writeUserConfig({ version: 1, stores: {} });
});

test('status with no graph names the one next step', async () => {
  const url = 'https://example.invalid/acme/app.git';
  const root = project(url);
  const step = async (): Promise<string> => {
    const { out, code, err } = await cli(['status'], root);
    assert.equal(code, 3, out + err);
    assert.equal(out.match(/sharedgraph [a-z]+/g)?.length, 1, out);
    return /^graph: none here; run (.*)$/m.exec(out)?.[1] ?? out;
  };
  const settings = process.env.GIT_CONFIG_GLOBAL as string;
  const global = join(folder(), 'gitconfig');
  const absent = join(folder(), 'absent').replaceAll('\\', '/');
  writeFileSync(global, `[url "${absent}"]\n\tinsteadOf = https://example.invalid/acme/graphs\n`);
  process.env.GIT_CONFIG_GLOBAL = global;
  try {
    assert.equal(await step(), 'sharedgraph init <store-url>');
  } finally {
    process.env.GIT_CONFIG_GLOBAL = settings;
  }
  const unlisted = await newStore({ ...CONFIG, projects: {} });
  await writeUserConfig({ version: 1, stores: { 'example.invalid/acme': unlisted } });
  assert.equal(await step(), 'sharedgraph add <repo-url>');
  const listed = await newStore();
  await writeUserConfig({ version: 1, stores: { 'example.invalid/acme': listed } });
  assert.equal(await step(), 'sharedgraph build');
  const found = await currentProject(root);
  assert.ok(found);
  const bundle = await buildGraph(
    { id: found.id, root: found.root, ref: 'main' },
    { engine: 'graphify', model: 'none', exclude: [] },
    fakeEngine(),
  );
  await publishGraph(await openGitStore(listed), 'app', bundle);
  assert.equal(await step(), 'sharedgraph pull');
});

test('the help of a command explains its options and gives an example', async () => {
  for (const command of commands) {
    const { out } = await cli([...command.name.split(' '), '--help']);
    for (const [name, option] of Object.entries(command.options)) {
      assert.ok(option.help, `${command.name} --${name}`);
      assert.equal(option.type === 'string', option.value !== undefined, name);
      assert.ok(out.includes(`--${name}`) && out.includes(option.help), out);
    }
    assert.ok(command.example.startsWith(`sharedgraph ${command.name}`), command.name);
    assert.ok(out.endsWith(`Example:\n  ${command.example}`), out);
  }
});

test('one is singular and any other count is plural', () => {
  assert.equal(plural(1, 'result'), '1 result');
  assert.equal(plural(0, 'result'), '0 results');
  assert.equal(plural(2, 'graph'), '2 graphs');
  assert.equal(plural(1, 'file was', 'files were'), '1 file was');
});

test('a dry run of pull fails as pull does', async () => {
  const url = 'https://example.invalid/acme/unlisted.git';
  await writeUserConfig({ version: 1, stores: { 'example.invalid/acme': await newStore() } });
  const root = project(url);
  for (const argv of [['pull'], ['pull', '--dry-run']]) {
    const pull = await cli(argv, root);
    assert.equal(pull.code, 3, pull.out + pull.err);
    assert.match(pull.err, /^graph\.missing: No graph is published for /);
  }
  await writeUserConfig({ version: 1, stores: {} });
});
