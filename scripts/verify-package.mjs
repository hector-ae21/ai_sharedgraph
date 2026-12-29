import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = await mkdtemp(resolve(tmpdir(), 'sharedgraph-package-'));

try {
  const metadata = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
  const [packed] = JSON.parse(
    runNpm(['pack', '--json', '--pack-destination', workspace, '--ignore-scripts'], root),
  );
  if (!packed?.filename || !Array.isArray(packed.files)) {
    throw new Error('npm pack returned no artifact');
  }

  const packagedPaths = packed.files.map(({ path }) => path).sort();
  const required = [
    '.claude-plugin/marketplace.json',
    '.claude-plugin/plugin.json',
    'CHANGELOG.md',
    'LICENSE',
    'README.md',
    'bin/closed-pipe.js',
    'bin/refusal.js',
    'bin/sharedgraph.js',
    'dist/cli/main.js',
    'dist/index.d.ts',
    'dist/index.js',
    'dist/site/client/app.js',
    'dist/site/client/style.css',
    'dist/site/client/theme.js',
    'hooks/hooks.json',
    'package.json',
    'schemas/meta.schema.json',
    'schemas/sharedgraph.schema.json',
    'skills/sharedgraph/SKILL.md',
  ];
  const missing = required.filter((path) => !packagedPaths.includes(path));
  if (missing.length > 0) throw new Error(`Packed package is missing ${missing.join(', ')}`);

  const forbidden = packagedPaths.filter(
    (path) =>
      /^(?:\.(?!claude-plugin\/)[^/]*|build|chocolatey|directory|docs|python|scripts|src|test)(?:\/|$)/u.test(
        path,
      ) ||
      /(?:^|\/)[^/]+\.test\.(?:d\.ts|js|js\.map)$/u.test(path) ||
      /(?:^|\/)tsconfig(?:\.[^/]*)?\.json$/u.test(path),
  );
  if (forbidden.length > 0) {
    throw new Error(
      `Packed package contains private or development files: ${forbidden.join(', ')}`,
    );
  }

  const installRoot = resolve(workspace, 'install');
  runNpm(
    [
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--package-lock=false',
      '--prefix',
      installRoot,
      resolve(workspace, packed.filename),
    ],
    root,
  );

  const smokePath = resolve(installRoot, 'smoke.mjs');
  await writeFile(smokePath, smokeProgram(metadata.name), 'utf8');
  run(process.execPath, [smokePath], installRoot);

  const cli = resolve(installRoot, 'node_modules', metadata.name, 'bin/sharedgraph.js');
  const version = run(process.execPath, [cli, '--version'], installRoot).trim();
  if (version !== metadata.version) throw new Error(`Packed CLI reports version ${version}`);
  run(process.execPath, [cli, '--help'], installRoot);

  console.log(
    `Verified ${metadata.name}@${metadata.version}: ${packagedPaths.length} files, clean install, import and CLI.`,
  );
} finally {
  await rm(workspace, { recursive: true, force: true });
}

function smokeProgram(packageName) {
  return `import assert from 'node:assert/strict';
import { parseRemote } from ${JSON.stringify(packageName)};

assert.equal(parseRemote('git@github.com:acme/app.git').key, 'github.com/acme/app');
`;
}

function runNpm(args, cwd) {
  if (!process.env.npm_execpath) throw new Error('npm_execpath is unavailable');
  return run(process.execPath, [process.env.npm_execpath, ...args], cwd);
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed:\n${result.stderr || result.stdout}`);
  }
  return result.stdout;
}
