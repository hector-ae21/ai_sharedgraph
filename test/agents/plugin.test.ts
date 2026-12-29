import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { folder } from '../support/sandbox.js';
import { fakeCommand } from './fakes.js';

const read = (file: string): string => readFileSync(resolve(file), 'utf8');
const json = (file: string): Record<string, unknown> =>
  JSON.parse(read(file)) as Record<string, unknown>;

function hook(
  path: string,
  home: string,
): { status: number | null; stdout: string; stderr: string } {
  const env: NodeJS.ProcessEnv = { ...process.env, SHAREDGRAPH_HOME: home };
  delete env['Path'];
  env['PATH'] = path;
  return spawnSync(process.execPath, [resolve('hooks/session-start.mjs')], {
    env,
    input: JSON.stringify({ cwd: home, hook_event_name: 'SessionStart' }),
    encoding: 'utf8',
  });
}

test('the manifests name one plugin of the version of the package', () => {
  const plugin = json('.claude-plugin/plugin.json');
  assert.equal(plugin['name'], 'sharedgraph');
  assert.equal(plugin['version'], json('package.json')['version']);
  const market = json('.claude-plugin/marketplace.json');
  assert.equal(market['name'], 'sharedgraph');
  assert.deepEqual(
    (market['plugins'] as { name: string; source: string }[]).map((entry) => [
      entry.name,
      entry.source,
    ]),
    [['sharedgraph', './']],
  );
  assert.ok(read('hooks/hooks.json').includes('${CLAUDE_PLUGIN_ROOT}/hooks/session-start.mjs'));
  assert.match(read('skills/sharedgraph/SKILL.md'), /^---\r?\nname: sharedgraph\r?\n/);
});

test('the edition for plugin directories holds the skill and no program', () => {
  const root = 'directory/sharedgraph';
  const files = readdirSync(resolve(root), { recursive: true, encoding: 'utf8' })
    .filter((file) => statSync(resolve(root, file)).isFile())
    .map((file) => file.replaceAll('\\', '/'))
    .sort();
  assert.deepEqual(files, [
    '.claude-plugin/icon.png',
    '.claude-plugin/plugin.json',
    'LICENSE',
    'README.md',
    'skills/sharedgraph/SKILL.md',
  ]);
  for (const file of files) {
    assert.match(file, /(?:\.(?:md|json|png)|(?:^|\/)LICENSE)$/);
    if (file.endsWith('.png')) continue;
    const text = read(`${root}/${file}`);
    assert.doesNotMatch(text, /^#!/, file);
    assert.doesNotMatch(text, /\$[A-Z_]*(KEY|TOKEN)|npm i|npm install|npx|curl/, file);
  }
  // The directory reads these as a credential and as a place to send it.
  assert.doesNotMatch(read(`${root}/skills/sharedgraph/SKILL.md`), /\bpass\b|https?:/);
  assert.doesNotMatch(
    read(`${root}/skills/sharedgraph/SKILL.md`),
    /sharedgraph (?:group (?:add|remove)|(?:setup|init|migrate|add|remove|build|publish|sync|pull|verify|doctor|stats|site|mcp|measure|hook|uninstall)\b)|--yes|MCP|hook/,
  );
  assert.doesNotMatch(read(`${root}/README.md`), /sharedgraph setup/);
  const plugin = json(`${root}/.claude-plugin/plugin.json`);
  assert.deepEqual(Object.keys(plugin), [
    'name',
    'version',
    'description',
    'author',
    'homepage',
    'repository',
    'license',
    'keywords',
  ]);
  assert.equal(plugin['name'], 'sharedgraph');
  assert.equal(plugin['version'], json('package.json')['version']);
  const icon = readFileSync(resolve(root, '.claude-plugin/icon.png'));
  assert.equal(icon.toString('latin1', 1, 4), 'PNG');
  const [width, height] = [icon.readUInt32BE(16), icon.readUInt32BE(20)];
  assert.equal(width, height);
  assert.ok(width >= 512 && width <= 2048, `the icon is ${width} px wide`);
});

test('without the command the hook says so once a day', () => {
  const home = folder();
  const empty = folder();
  const first = hook(empty, home);
  assert.equal(first.status, 0);
  assert.match(first.stdout, /npm install -g sharedgraph/);
  const second = hook(empty, home);
  assert.equal(second.status, 0);
  assert.equal(second.stdout, '');
});

test('the hook prints at most six lines of the command, and nothing when it fails', () => {
  const working = folder();
  fakeCommand(working, 'sharedgraph', "console.log('1\\n2\\n3\\n4\\n5\\n6\\n7\\n8');");
  assert.equal(hook(working, folder()).stdout, '1\n2\n3\n4\n5\n6\n');
  const failing = folder();
  fakeCommand(
    failing,
    'sharedgraph',
    "console.log('partial'); console.error('boom'); process.exit(1);",
  );
  const result = hook(failing, folder());
  assert.deepEqual([result.status, result.stdout, result.stderr], [0, '', '']);
});
