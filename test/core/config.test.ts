import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import {
  formatStoreConfig,
  parseStoreConfig,
  readUserConfig,
  writeUserConfig,
} from '../../src/core/config.js';
import { home } from '../../src/core/paths.js';
import '../support/sandbox.js';
import type { SigningConfig } from '../../src/types/index.js';

const STORE = `version: 1
defaults: { engine: graphify, model: none, exclude: ['*.svg'] }
projects:
  app: { url: 'https://github.com/acme/app.git', branch: main, model: gemini }
`;

test('a store configuration survives a round trip', () => {
  const config = parseStoreConfig(STORE);
  assert.equal(config.projects.app?.model, 'gemini');
  assert.deepEqual(parseStoreConfig(formatStoreConfig(config)), config);
});

test('defaults are filled in', () => {
  assert.deepEqual(parseStoreConfig('version: 1\n'), {
    version: 1,
    defaults: { engine: 'graphify', model: 'none', exclude: [] },
    projects: {},
  });
});

test('mistakes are refused with the key that is wrong', () => {
  const project = (body: string): string => `version: 1\nprojects:\n  app: {${body}}\n`;
  const cases: [string, RegExp][] = [
    ['version: 2', /version must be 1/],
    ['- a', /must be a mapping/],
    ['version: 1\nextra: 1', /unknown key "extra"/],
    ['version: 1\nversion: 1', /invalid YAML/],
    ['version: 1\ndefaults: {model: gpt}', /model must be one of/],
    ['version: 1\ndefaults: {engine: "a b"}', /engine/],
    ['version: 1\ndefaults: {exclude: "*"}', /exclude/],
    ['version: 1\nprojects: {"../x": {url: a, branch: main}}', /project name/],
    ['version: 1\nprojects: {a: {url: a, branch: m}, A: {url: a, branch: m}}', /case/],
    [project('url: a, branch: "-x"'), /branch/],
    [project('url: a, branch: a..b'), /branch/],
    [project('branch: main'), /url/],
    [project('url: "--upload-pack=x", branch: main'), /not a URL/],
    [project('url: "https://u:s3cret@h/o/r", branch: main'), /credentials/],
    [project('url: a, branch: main, brach: x'), /unknown key "brach"/],
  ];
  for (const [text, expected] of cases) {
    assert.throws(
      () => parseStoreConfig(text),
      (error: Error & { code?: string }) =>
        error.code === 'config.invalid' &&
        expected.test(error.message) &&
        !error.message.includes('s3cret'),
      text,
    );
  }
});

test('the user configuration is empty, then written and read back', async () => {
  assert.deepEqual(await readUserConfig(), { version: 1, stores: {} });
  const config = {
    version: 1 as const,
    stores: { 'GitHub.com/Acme': '/srv/store.git' },
    engines: { graphify: '/opt/graphify' },
  };
  await writeUserConfig(config);
  const written = parse(readFileSync(join(home(), 'config.yml'), 'utf8')) as { stores: object };
  assert.deepEqual(Object.keys(written.stores), ['github.com/acme']);
  assert.deepEqual(await readUserConfig(), {
    ...config,
    stores: { 'github.com/acme': '/srv/store.git' },
  });
});

test('an invalid user configuration is refused', async () => {
  mkdirSync(home(), { recursive: true });
  for (const text of ['version: 1\nstores: {nope: x}', 'version: 1\nengines: {graphify: 3}']) {
    writeFileSync(join(home(), 'config.yml'), text);
    await assert.rejects(readUserConfig(), { code: 'config.invalid' });
  }
});

test('signature settings and allowed fingerprints are read and checked', async () => {
  const fingerprint = `sg1-${'a'.repeat(32)}`;
  const store = parseStoreConfig(
    `version: 1\nsignatures: require\nallow: [${fingerprint}]\nprojects: {}\n`,
  );
  assert.equal(store.signatures, 'require');
  assert.deepEqual(store.allow, [fingerprint]);
  for (const text of ['signatures: maybe', 'allow: [password]', 'signers: {}']) {
    assert.throws(() => parseStoreConfig(`version: 1\n${text}\n`), { code: 'config.invalid' });
  }
  const signing = {
    policy: 'warn' as const,
    policies: { 'GitHub.com/Acme': 'require' as const },
    signers: { alice: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5 alice@laptop' },
  };
  await writeUserConfig({ version: 1, stores: {}, signing });
  assert.deepEqual((await readUserConfig()).signing, {
    policy: 'warn',
    policies: { 'github.com/acme': 'require' },
    signers: { alice: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5' },
  });
  const invalidSettings: SigningConfig[] = [
    { key: 'relative/key' },
    { signers: { '*': 'ssh-ed25519 AAAA' } },
    { signers: { bob: 'ssh-ed25519 AAAA\nmallory ssh-ed25519 BBBB' } },
  ];
  for (const invalid of invalidSettings) {
    await assert.rejects(writeUserConfig({ version: 1, stores: {}, signing: invalid }), {
      code: 'config.invalid',
    });
  }
});

test('the signing key is an absolute path or one in the home folder', async () => {
  for (const key of ['~/.ssh/id_ed25519', '~\\.ssh\\id_ed25519']) {
    await writeUserConfig({ version: 1, stores: {}, signing: { key } });
    assert.equal((await readUserConfig()).signing?.key, key);
  }
  for (const key of ['~user/key', '~', 'key', './key', '~/key\nother', `${home()}/key\n`]) {
    await assert.rejects(writeUserConfig({ version: 1, stores: {}, signing: { key } }), {
      code: 'config.invalid',
      message:
        /signing\.key: must be an absolute path, or one that starts with ~\/, of an SSH key$/,
    });
  }
});
