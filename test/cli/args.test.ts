import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseArgs } from '../../src/cli/args.js';

const OPTIONS = {
  deep: { type: 'boolean' },
  limit: { type: 'string' },
  exclude: { type: 'string', multiple: true },
} as const;

test('positionals, flags and values are separated', () => {
  const args = parseArgs(
    ['a', '--deep', '--limit=5', '--exclude', 'x', '--exclude=y', '--', '--b'],
    OPTIONS,
  );
  assert.deepEqual(args.positionals, ['a', '--b']);
  assert.ok(args.flags.has('deep'));
  assert.deepEqual(args.values.get('limit'), ['5']);
  assert.deepEqual(args.values.get('exclude'), ['x', 'y']);
});

test('wrong options are usage errors', () => {
  for (const argv of [
    ['--nope'],
    ['-x'],
    ['--toString'],
    ['--deep=1'],
    ['--limit'],
    ['--limit', '--deep'],
    ['--limit='],
    ['--limit', '1', '--limit', '2'],
  ]) {
    assert.throws(() => parseArgs(argv, OPTIONS), { code: 'usage.invalid' }, argv.join(' '));
  }
});

test('an alias counts as the name of its option', () => {
  const options = { project: { type: 'string', multiple: true, aliases: ['only'] } } as const;
  const parsed = parseArgs(['--only', 'a', '--project=b'], { ...options });
  assert.deepEqual(parsed.values.get('project'), ['a', 'b']);
});
