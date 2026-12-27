import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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
