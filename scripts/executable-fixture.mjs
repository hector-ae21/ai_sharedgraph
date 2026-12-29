import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, symlink, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { executablePath } from './release-metadata.mjs';

const host = 'https://example.invalid/acme';
export const APP_URL = `${host}/app.git`;
/** The same project, written so that Git does not rewrite it to the local repository. */
const ORIGIN = `${host}/app`;
export const STORE_URL = `${host}/graphs.git`;

/** Stands in for graphify: two functions, one of which calls the other. */
const graphify = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args[0] === '--version') console.log('graphify 0.9.134');
if (args[0] === 'extract') {
  const out = path.join(args[args.indexOf('--out') + 1], 'graphify-out');
  fs.mkdirSync(out, { recursive: true });
  const node = (id, line) => ({
    id, label: id + '()', source_file: 'src/app.js', source_location: 'L' + line, _callable: true,
  });
  const link = {
    source: 'main', target: 'helper', relation: 'calls',
    source_file: 'src/app.js', source_location: 'L2',
  };
  fs.writeFileSync(
    path.join(out, 'graph.json'),
    JSON.stringify({ nodes: [node('helper', 1), node('main', 2)], links: [link] }),
  );
}
`;

/**
 * Puts a command in a folder, installed as npm installs one: a shim on Windows
 * and a link to the script elsewhere.
 *
 * @param folder - The folder.
 * @param name - Name of the command.
 * @param source - Its JavaScript, starting with a `node` shebang.
 */
export async function installCommand(folder, name, source) {
  const script = join(folder, `${name}-cli.js`);
  await writeFile(script, source);
  await chmod(script, 0o755);
  if (process.platform === 'win32') {
    await writeFile(join(folder, `${name}.cmd`), `@node "%~dp0\\${name}-cli.js" %*\r\n`);
  } else {
    await symlink(script, join(folder, name));
  }
}

/**
 * A project and a store that hold its graph, both reached under the addresses
 * above through the Git configuration of the returned environment, which keeps
 * everything inside the workspace and has only Git, Node.js and a stand-in for
 * graphify on `PATH`.
 *
 * @param workspace - An existing empty folder, as its real path.
 * @param sharedgraph - Runs Sharedgraph with arguments, in a folder, with an environment.
 * @returns The environment, the folders of the repositories and a way to clone the project.
 */
export async function createFixture(workspace, sharedgraph) {
  const commands = join(workspace, 'commands');
  const user = join(workspace, 'user');
  const app = join(workspace, 'app.git');
  const store = join(workspace, 'graphs.git');
  const project = join(workspace, 'project');
  for (const folder of [commands, user]) await mkdir(folder);
  await installCommand(commands, 'graphify', graphify);

  const git = executablePath(process.platform === 'win32' ? 'git.exe' : 'git');
  const config = join(workspace, 'gitconfig');
  const env = {
    PATH: [commands, dirname(process.execPath), dirname(git)].join(delimiter),
    HOME: user,
    USERPROFILE: user,
    SHAREDGRAPH_HOME: join(workspace, 'home'),
    GIT_CONFIG_GLOBAL: config,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Verify',
    GIT_AUTHOR_EMAIL: 'verify@example.invalid',
    GIT_COMMITTER_NAME: 'Verify',
    GIT_COMMITTER_EMAIL: 'verify@example.invalid',
    ...Object.fromEntries(
      ['SystemRoot', 'TEMP', 'TMP', 'PATHEXT']
        .filter((name) => process.env[name])
        .map((name) => [name, process.env[name]]),
    ),
  };
  await writeFile(
    config,
    [
      [app, APP_URL],
      [store, STORE_URL],
    ]
      .map(([folder, url]) => `[url "${pathToFileURL(folder).href}"]\n\tinsteadOf = ${url}\n`)
      .join(''),
  );

  const runGit = (cwd, ...args) => {
    const result = spawnSync(git, args, { cwd, env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || String(result.error));
  };
  for (const bare of [app, store])
    runGit(workspace, 'init', '--quiet', '--bare', '--initial-branch=main', bare);
  const clone = (folder) => {
    runGit(workspace, 'clone', '--quiet', APP_URL, folder);
    runGit(folder, 'remote', 'set-url', 'origin', ORIGIN);
  };
  runGit(workspace, 'init', '--quiet', '--initial-branch=main', project);
  await mkdir(join(project, 'src'));
  await writeFile(
    join(project, 'src/app.js'),
    'export function helper() {}\nexport function main() { helper(); }\n',
  );
  runGit(project, 'add', '.');
  runGit(project, 'commit', '--quiet', '-m', 'first');
  runGit(project, 'remote', 'add', 'origin', ORIGIN);
  runGit(project, 'push', '--quiet', app, 'main');

  for (const args of [['init', STORE_URL], ['add', APP_URL], ['build'], ['publish']]) {
    const done = sharedgraph(args, project, env);
    assert.equal(done.status, 0, `${args.join(' ')}: ${done.stderr}${done.stdout}`);
  }
  return { env, app, store, project, clone, commands };
}
