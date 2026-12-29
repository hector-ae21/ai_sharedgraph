import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatStoreConfig } from '../../src/core/config.js';
import { notAllowed, scanBundle } from '../../src/security/secrets.js';
import { openGitStore } from '../../src/storage/git-store.js';
import { publishGraph } from '../../src/sync/publish.js';
import type { SecretFinding } from '../../src/types/index.js';
import { FOLDERS, CONFIG, newStore } from '../storage/fixtures.js';
import { gitIn, project } from '../support/sandbox.js';
import { buildWith } from './fixtures.js';

const RANDOM = 'q7Rz2mXv9Lp4Tn8K';
const WEAK = 'hunter2!';
const TOKENS: Record<string, string> = {
  'private-key': `-----BEGIN ${'OPENSSH'} PRIVATE KEY-----\n${'b3BlbnNzaC1rZXktdjEA'.repeat(3)}`,
  'aws-access-key': `AKIA${'Q3EGZ7WRT2NB5KXD'}`,
  'github-token': `ghp_${'a1B2'.repeat(9)}`,
  'gitlab-token': `glpat-${'a1B2c3D4e5'.repeat(2)}`,
  'slack-token': `xoxb-${'1234567890-'.repeat(2)}abcdEFGH`,
  'google-api-key': `AIza${'Sy8_'.repeat(8)}abc`,
  'anthropic-api-key': `sk-ant-${'api03-a1B2'.repeat(4)}`,
  'openai-api-key': `sk-proj-${'a1B2c3D4'.repeat(6)}`,
  'stripe-key': `sk_live_${'a1B2c3D4'.repeat(3)}`,
  'npm-token': `npm_${'a1B2c3'.repeat(6)}`,
};

const nodes = (...labels: string[]) =>
  labels.map((label, index) => ({ id: `n${index}`, label, source_file: 'src/app.js' }));

async function scan(list: Record<string, unknown>[], report?: string): Promise<SecretFinding[]> {
  return scanBundle((await buildWith(project(), list, report)).dir, 'app');
}

test('known keys and tokens are found by kind and cannot be allowed', async () => {
  const found = await scan(nodes(...Object.values(TOKENS)));
  assert.deepEqual(found.map(({ kind }) => kind).sort(), Object.keys(TOKENS).sort());
  assert.ok(found.every((finding) => finding.fingerprint === undefined));
  assert.equal(found[0]?.source, 'src/app.js');
  assert.equal(notAllowed(found, ['sg1-' + '0'.repeat(32)]).length, found.length);
  const text = JSON.stringify(found);
  for (const token of Object.values(TOKENS)) assert.ok(!text.includes(token.slice(8)));
});

test('passwords in URLs and random values under sensitive names are found', async () => {
  const list = [
    ...nodes(
      `Connect to postgres://admin:${WEAK}@db.internal/app`,
      `const apiKey = "${RANDOM}";`,
      `DB_PASSWORD=${RANDOM}`,
    ),
    { id: 'j', label: 'settings', client_secret: RANDOM },
  ];
  const found = await scan(list, `# Report\n\ntoken: '${RANDOM}'\n`);
  assert.deepEqual(found.map(({ file, kind }) => `${file} ${kind}`).sort(), [
    'graph.json.gz assigned-secret',
    'graph.json.gz assigned-secret',
    'graph.json.gz assigned-secret',
    'graph.json.gz url-credentials',
    'report.md assigned-secret',
  ]);
  assert.ok(found.every(({ fingerprint }) => /^sg1-[0-9a-f]{32}$/.test(fingerprint!)));
  assert.ok(!JSON.stringify(found).includes(RANDOM) && !JSON.stringify(found).includes(WEAK));
});

test('names, placeholders and code are not taken for secrets', async () => {
  const found = await scan(
    nodes(
      'password: string',
      'use crate::tokens::sample_values2;',
      'auth::Token::new_v4',
      'const token = await readToken();',
      'token = "${SHAREDGRAPH_READ_TOKEN}"',
      'apiKey: process.env.OPENAI_API_KEY',
      'secret: SHAREDGRAPH_STORE_TOKEN',
      'password = "your_password_here"',
      'https://user:password@example.com',
      'https://x-access-token:${TOKEN}@github.com/acme/app',
      'tokenizer: "bert-base-uncased"',
      'max_tokens = 16384',
      'AKIAIOSFODNN7EXAMPLE',
      '-----BEGIN PRIVATE KEY----- is the header of a PEM file',
      'sk-learn-compatible-estimator-interface-for-everything',
    ),
  );
  assert.deepEqual(found, []);
});

test('a fingerprint holds nothing of the value and names the place', async () => {
  const at = (value: string, name = 'password') => scan(nodes(`${name} = "${value}"`));
  const [first] = await at(RANDOM);
  const [changed] = await at('Zx81-kQm4!vB7wYd');
  const [moved] = await at(RANDOM, 'db_password');
  assert.equal(first!.fingerprint, changed!.fingerprint);
  assert.notEqual(first!.fingerprint, moved!.fingerprint);
});

test('a graph with a secret is not published until the place is allowed', async () => {
  const repository = await newStore();
  const store = await openGitStore(repository);
  const branches = (): string => gitIn(repository, 'for-each-ref', '--format=%(refname)');
  const token = await buildWith(project(), nodes(TOKENS['github-token']!));
  await assert.rejects(publishGraph(store, 'app', token, { force: true }), (error: Error) => {
    assert.match(error.message, /github-token in graph\.json\.gz \(src\/app\.js\)/);
    assert.ok(!error.message.includes('a1B2a1B2'));
    return (error as Error & { code: string }).code === 'secrets.found';
  });
  const assigned = await buildWith(project(), nodes(`password = "${RANDOM}"`));
  await assert.rejects(publishGraph(store, 'app', assigned), { code: 'secrets.found' });
  assert.equal(branches(), 'refs/heads/main');
  const [finding] = await scanBundle(assigned.dir, 'app');
  const config = await store.readConfig();
  await store.writeConfig({ ...config, allow: [finding!.fingerprint!] }, 'allow');
  assert.match(formatStoreConfig({ ...CONFIG, allow: [finding!.fingerprint!] }), /allow:/);
  await publishGraph(store, 'app', assigned);
  assert.match(branches(), new RegExp(FOLDERS ? 'refs/heads/graphs' : 'refs/heads/graph/app'));
});
