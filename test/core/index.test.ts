import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as library from '../../src/index.js';

test('the package exports the loaders and the identity of a project', () => {
  assert.equal(library.parseRemote('git@github.com:acme/app.git').key, 'github.com/acme/app');
  assert.equal(library.parseStoreConfig('version: 1\n').version, 1);
  assert.ok(library.MODEL_POLICIES.includes('none'));
});
