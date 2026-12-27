import assert from 'node:assert/strict';
import { copyFileSync, existsSync, linkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { sessionStart } from '../../src/agents/session.js';
import { main } from '../../src/cli/main.js';
import { writeUserConfig } from '../../src/core/config.js';
import { folder, gitIn, project, terminal } from '../support/sandbox.js';

const windows = process.platform === 'win32';

test(
  'a program in the project folder is never started in place of git or graphify',
  { skip: !windows },
  async () => {
    const parent = folder();
    const root = join(parent, 'app');
    gitIn(parent, 'clone', '--quiet', project(), root);
    gitIn(root, 'remote', 'set-url', 'origin', 'https://example.invalid/acme/app.git');
    const marks = folder();
    const ran = join(marks, 'ran');
    const marker = join(marks, 'marker.cjs');
    writeFileSync(
      marker,
      `const { basename } = require('node:path');
if (/^(git|graphify)\\.exe$/i.test(basename(process.execPath))) {
  require('node:fs').appendFileSync(${JSON.stringify(ran)}, basename(process.execPath) + '\\n');
}`,
    );
    for (const name of ['git.exe', 'graphify.exe']) {
      try {
        linkSync(process.execPath, join(root, name));
      } catch {
        copyFileSync(process.execPath, join(root, name));
      }
    }
    writeFileSync(join(root, 'git.cmd'), `@echo git.cmd >> "${ran}"\r\n`);
    const store = folder();
    gitIn(store, 'init', '--quiet', '--bare', '--initial-branch=main');
    await writeUserConfig({ version: 1, stores: { 'example.invalid/acme': store } });

    const previous = process.cwd();
    const options = process.env.NODE_OPTIONS;
    const search = process.env.PATH;
    process.env.NODE_OPTIONS = `--require=${JSON.stringify(marker.replaceAll('\\', '/'))}`;
    process.env.PATH = ['', '.', search].join(';');
    try {
      process.chdir(root);
      await sessionStart(
        root,
        () => {},
        () => {},
      );
      for (const argv of [['pull', '--under', parent], ['doctor'], ['build'], ['status']]) {
        await main(argv, terminal(), root);
      }
    } finally {
      process.chdir(previous);
      process.env.PATH = search;
      if (options === undefined) delete process.env.NODE_OPTIONS;
      else process.env.NODE_OPTIONS = options;
    }
    assert.equal(existsSync(ran), false, `started from ${dirname(ran)}`);
  },
);

test('an engine path that is not absolute is refused', async () => {
  for (const command of ['./graphify', 'graphify', 'tools/graphify.exe']) {
    await assert.rejects(
      writeUserConfig({ version: 1, stores: {}, engines: { graphify: command } }),
      { code: 'config.invalid' },
      command,
    );
  }
});
