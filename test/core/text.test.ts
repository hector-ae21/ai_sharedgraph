import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean, redact } from '../../src/core/text.js';

test('escape sequences and control characters are removed', () => {
  assert.equal(clean('\u001b[31mred\u001b[0m'), 'red');
  assert.equal(clean('\u001b]0;title\u0007name'), 'name');
  assert.equal(clean('a\r\nb\tc\u0000d\u202ee\u009b2Jf'), 'a b cdef');
});

test('credentials and queries leave every URL', () => {
  assert.equal(
    redact("fatal: 'https://u:p%40@host/a.git?t=1' and ssh://git@host/b"),
    "fatal: 'https://host/a.git' and ssh://host/b",
  );
});
