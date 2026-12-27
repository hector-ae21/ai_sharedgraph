import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { folder } from '../support/sandbox.js';

function check(files: Record<string, string>): { status: number | null; stderr: string } {
  const root = folder();
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return spawnSync(process.execPath, [resolve('scripts/verify-source-policy.mjs'), root], {
    encoding: 'utf8',
  });
}

test('slashes inside strings, templates and regular expressions are not comments', () => {
  const result = check({
    'src/a.ts': [
      '/** Documented. */',
      'export const a = /^[a-z]+:\\/\\//i;',
      'export const b = `${a.source}://x // y`;',
      "export const c = '/* z */';",
      '',
    ].join('\n'),
  });
  assert.equal(result.status, 0, result.stderr);
});

test('comments, printing in commands and private references are refused', () => {
  const result = check({
    'src/a.ts': 'export const a = 1; // note\nexport function f() {\n  /* inside */\n}\n',
    'src/cli/commands/b.ts': 'console.log(1);\n',
    'docs/c.md': `see .${'codex'}/notes\n`,
  });
  assert.notEqual(result.status, 0);
  for (const expected of [
    'src/a.ts:1:21: only TSDoc',
    'src/a.ts:3:3: only TSDoc',
    '"console" is reserved',
    'docs/c.md: references private planning material',
  ]) {
    assert.ok(result.stderr.includes(expected), `${expected}\n${result.stderr}`);
  }
});
