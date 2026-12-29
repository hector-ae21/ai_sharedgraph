import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeUserConfig } from '../../src/core/config.js';
import { graphDir } from '../../src/core/paths.js';
import { effectivePolicy, signMeta } from '../../src/security/signatures.js';
import { openGitStore } from '../../src/storage/git-store.js';
import { localGraph } from '../../src/sync/local.js';
import { publishGraph } from '../../src/sync/publish.js';
import { pullGraph } from '../../src/sync/pull.js';
import { verifyGraph } from '../../src/sync/verify.js';
import type { SignaturePolicy, SigningConfig, UserConfig } from '../../src/types/index.js';
import { FOLDERS, copyGraph, CONFIG, newStore } from '../storage/fixtures.js';
import { folder, gitIn, project } from '../support/sandbox.js';
import { ID, buildWith, sshKey } from './fixtures.js';

const trusted = sshKey();
const stranger = sshKey();
const signers = { alice: trusted.public };

const user = (signing: SigningConfig): UserConfig => ({ version: 1, stores: {}, signing });
const configure = (signing: SigningConfig): Promise<void> => writeUserConfig(user(signing));
const build = () => buildWith(project(), [{ id: 'a', label: 'main' }]);
const forget = (): void => rmSync(graphDir(ID), { recursive: true, force: true });

async function setup(signatures?: SignaturePolicy) {
  const config = { ...CONFIG, ...(signatures ? { signatures } : {}) };
  const repository = await newStore(config);
  forget();
  return { repository, store: await openGitStore(repository) };
}

async function problems(repository: string, signing: SigningConfig): Promise<string[]> {
  const store = await openGitStore(repository);
  const found = await verifyGraph(store, await store.readConfig(), user(signing), 'app');
  return found!.problems.map(({ code }) => code);
}

test('the strictest of the policies of the user and of the store applies', () => {
  const own = user({ policy: 'require', policies: { 'example.invalid/acme': 'warn' } });
  assert.equal(effectivePolicy(own, ID, 'off'), 'warn');
  assert.equal(effectivePolicy(own, ID, 'require'), 'require');
  assert.equal(effectivePolicy(own, { ...ID, owner: 'other' }, 'off'), 'require');
  assert.equal(effectivePolicy(user({}), ID), 'off');
  assert.equal(effectivePolicy(user({ policy: 'require' }), ID, 'off'), 'require');
});

test('a signed graph is accepted from a trusted signer', async () => {
  const { repository, store } = await setup('require');
  await configure({ key: trusted.path, signers });
  await publishGraph(store, 'app', await build());
  const revision = (await store.find('app'))!;
  assert.equal(revision.signed, true);
  assert.equal((await pullGraph(ID, { store }))?.warning, undefined);
  assert.equal((await pullGraph(ID, { store }))?.updated, false);
  assert.deepEqual(await problems(repository, { signers }), []);
  assert.deepEqual(await problems(repository, {}), ['signature.untrusted']);
});

test('publishing signs with a key given from the home folder', async () => {
  const { store } = await setup('require');
  mkdirSync(homedir(), { recursive: true });
  copyFileSync(trusted.path, join(homedir(), 'signing-key'));
  await configure({ key: '~/signing-key', signers });
  await publishGraph(store, 'app', await build());
  assert.equal((await store.find('app'))!.signed, true);
  assert.equal((await pullGraph(ID, { store }))?.warning, undefined);
});

test('require keeps out unsigned and untrusted graphs, warn says so', async () => {
  const { repository, store } = await setup();
  await configure({ policy: 'require', signers });
  await publishGraph(store, 'app', await build());
  await assert.rejects(pullGraph(ID, { store }), { code: 'signature.missing' });
  assert.equal(await localGraph(ID), null);
  assert.deepEqual(await problems(repository, { policy: 'warn' }), ['signature.missing']);
  assert.deepEqual(await problems(repository, {}), []);

  await configure({ key: stranger.path, signers, policy: 'require' });
  await publishGraph(store, 'app', await build(), { force: true });
  await assert.rejects(pullGraph(ID, { store }), { code: 'signature.untrusted' });
  await configure({ signers, policy: 'warn' });
  const pulled = await pullGraph(ID, { store });
  assert.match(pulled!.warning!, /^signature\.untrusted: /);
  assert.ok(existsSync(join(pulled!.dir, 'meta.json.sig')));
  await configure({ signers, policy: 'require' });
  await assert.rejects(pullGraph(ID, { store }), { code: 'signature.untrusted' });
});

test('an older signed graph that is put back is noticed', async () => {
  const { repository, store } = await setup();
  await configure({ key: trusted.path, signers, policy: 'require' });
  await publishGraph(store, 'app', await build());
  const ref = FOLDERS ? 'refs/heads/graphs' : 'refs/heads/graph/app';
  const old = gitIn(repository, 'rev-parse', ref);
  await pullGraph(ID, { store });
  await publishGraph(store, 'app', await build(), { force: true });
  await pullGraph(ID, { store });
  const current = (await localGraph(ID))!.meta.builtAt;
  gitIn(repository, 'update-ref', ref, old);
  await assert.rejects(pullGraph(ID, { store }), { code: 'signature.replayed' });
  assert.equal((await localGraph(ID))!.meta.builtAt, current);
  assert.deepEqual(await problems(repository, { signers }), ['signature.replayed']);
});

test('a signed graph copied to another project is noticed', async () => {
  const other = { url: 'https://example.invalid/acme/web.git', branch: 'main' };
  const repository = await newStore({
    ...CONFIG,
    projects: { ...CONFIG.projects, web: other },
  });
  forget();
  const store = await openGitStore(repository);
  await configure({ key: trusted.path, signers, policy: 'require' });
  await publishGraph(store, 'app', await build());
  copyGraph(repository, 'app', 'web');
  const web = { ...ID, name: 'web', key: 'example.invalid/acme/web' };
  assert.equal(await pullGraph(web, { store }), null);
  const found = await verifyGraph(store, await store.readConfig(), user({ signers }), 'web');
  assert.deepEqual(
    found!.problems.map(({ code }) => code),
    ['graph.project', 'signature.invalid'],
  );
});

test('a store that requires signatures gets no unsigned graph', async () => {
  const { store } = await setup('require');
  await configure({});
  await assert.rejects(publishGraph(store, 'app', await build()), { code: 'signature.missing' });
  assert.equal(await store.find('app'), null);
});

test('a missing ssh-keygen or key is reported', async () => {
  await assert.rejects(signMeta(Buffer.from('{}'), join(folder(), 'absent')), {
    code: 'signature.unavailable',
  });
  const path = process.env.PATH;
  process.env.PATH = folder();
  try {
    await assert.rejects(signMeta(Buffer.from('{}'), trusted.path), {
      code: 'signature.unavailable',
      message: /could not be run/,
    });
  } finally {
    process.env.PATH = path;
  }
});

test('requiring signatures replaces an unsigned graph of the same commit', async () => {
  const { store } = await setup();
  await configure({});
  const bundle = await build();
  await publishGraph(store, 'app', bundle);
  await configure({ key: trusted.path });
  assert.equal((await publishGraph(store, 'app', bundle)).skipped, 'same');
  await store.writeConfig({ ...(await store.readConfig()), signatures: 'require' }, 'require');
  assert.equal((await publishGraph(store, 'app', bundle)).skipped, undefined);
  assert.equal((await store.find('app'))!.signed, true);
  assert.equal((await publishGraph(store, 'app', bundle)).skipped, 'same');
});
