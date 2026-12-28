import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { main } from '../../src/cli/main.js';
import { folder, terminal } from '../support/sandbox.js';
import { differences, explain } from './diff.js';
import type { Surface } from './diff.js';
import { surface } from './surface.js';

test('the public contract is the reviewed one', () => {
  const stored = JSON.parse(readFileSync('test/contract/contract.json', 'utf8')) as Surface;
  const current = JSON.parse(JSON.stringify(surface())) as Surface;
  const changes = differences(stored, current);
  assert.equal(changes.length, 0, explain(changes));
});

test('a change says what changed and the version step it needs', () => {
  const stored: Surface = {
    cli: { options: { only: 'string' }, list: ['a'] },
    files: { keys: { url: 'string' } },
    mcp: { required: ['name'] },
  };
  const step = (current: Surface) =>
    differences(stored, current).map((change) => `${change.step} ${change.path}: ${change.what}`);
  const next = structuredClone(stored) as Record<string, Record<string, Surface>>;
  assert.deepEqual(step(next), []);
  next['cli'] = { options: { project: 'string' }, list: ['a', 'b'] };
  next['files'] = { keys: { url: 'string', branch: 'string', 'note?': 'string' } };
  next['mcp'] = { required: ['name', 'group'] };
  assert.deepEqual(step(next), [
    'major cli > options > only: removed "string"',
    'minor cli > options > project: added "string"',
    'minor cli > list: added "b"',
    'major files > keys > branch: added "string"',
    'minor files > keys > note?: added "string"',
    'major mcp > required: added "group"',
  ]);
  assert.match(explain(differences(stored, next)), /needs a major version/);
});

test('the options every command line takes are accepted', async () => {
  for (const argv of [[], ['help'], ['--help'], ['-h'], ['--version'], ['-C', folder(), 'help']]) {
    assert.equal(await main(argv, terminal(), folder()), 0, argv.join(' '));
  }
  assert.equal(await main(['status', '-h'], terminal(), folder()), 0);
});

test('a failure with --json is also an answer on standard output', async () => {
  const io = terminal();
  assert.equal(await main(['status', '--json'], io, folder()), 1);
  const answer = JSON.parse(io.stdout.join('\n')) as { error: Record<string, string> };
  assert.deepEqual(Object.keys(answer.error), ['code', 'message', 'hint']);
  assert.equal(answer.error['code'], 'project.unknown');
  assert.match(io.stderr.join('\n'), /^project\.unknown: /);

  const usage = terminal();
  assert.equal(await main(['nothing', '--json'], usage, folder()), 2);
  assert.match(usage.stdout.join('\n'), /"usage\.invalid"/);
});
