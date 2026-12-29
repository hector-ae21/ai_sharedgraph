import { spawnSync } from 'node:child_process';
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { inject } from 'postject';
import { executableTarget, tar } from './executable-target.mjs';

const READS_ITS_URL_WITHOUT_AN_EXECUTABLE = new Set(['dist/core/self.js', 'dist/site/generate.js']);
/** The mark in the Node.js binary that says a program was injected into it. */
const SENTINEL_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const manifest = await json(join(root, 'package.json'));
const suffix = process.platform === 'linux' ? '-linux' : '';
const versionFile = join(root, `scripts/executable-node-version${suffix}`);
const nodeVersion = (await readFile(versionFile, 'utf8')).trim();
if (process.versions.node !== nodeVersion) {
  throw new Error(
    `Executables are built with Node.js ${nodeVersion}. This is Node.js ${process.versions.node}.`,
  );
}

const target = executableTarget(manifest);
const output = join(root, 'build', 'executables');
const workspace = await mkdtemp(join(tmpdir(), `${target.command}-executable-`));

try {
  const content = join(workspace, 'content');
  await mkdir(content);
  const bundle = join(workspace, 'bundle.cjs');
  const metafile = await bundleProgram(bundle);

  const executable = join(content, target.executable);
  await assemble(bundle, executable);

  await copyFile(join(root, 'LICENSE'), join(content, 'LICENSE'));
  await writeFile(join(content, 'THIRD_PARTY_LICENSES'), await thirdPartyLicenses(metafile));

  await mkdir(output, { recursive: true });
  const archive = join(output, target.archive);
  await rm(archive, { force: true });
  const format = process.platform === 'win32' ? ['-a', '-cf'] : ['-czf'];
  run(tar, [
    ...format,
    archive,
    '-C',
    content,
    target.executable,
    'LICENSE',
    'THIRD_PARTY_LICENSES',
  ]);
  console.log(`Built ${archive}`);
} finally {
  await rm(workspace, { recursive: true, force: true });
}

/**
 * Writes a copy of this Node.js with the program and its assets injected into
 * it, which builds a single executable with every version used here.
 */
async function assemble(main, executable) {
  const blob = join(workspace, 'sea.blob');
  const configuration = join(workspace, 'sea.json');
  await writeFile(
    configuration,
    JSON.stringify({
      main,
      output: blob,
      disableExperimentalSEAWarning: true,
      useCodeCache: true,
      execArgvExtension: 'none',
      assets: await siteAssets(),
    }),
  );
  run(process.execPath, ['--experimental-sea-config', configuration]);
  await copyFile(process.execPath, executable);
  await chmod(executable, 0o755);
  const mac = process.platform === 'darwin';
  if (mac) run('codesign', ['--remove-signature', executable]);
  await inject(executable, 'NODE_SEA_BLOB', await readFile(blob), {
    sentinelFuse: SENTINEL_FUSE,
    ...(mac ? { machoSegmentName: 'NODE_SEA' } : {}),
  });
  if (mac) run('codesign', ['--sign', '-', executable]);
}

/** The files of the static page, which `site` copies, under the names it asks for. */
async function siteAssets() {
  const { ASSETS } = await import(pathToFileURL(join(root, 'dist/site/page.js')).href);
  return Object.fromEntries(
    ASSETS.map((name) => [`site/${name}`, join(root, 'dist/site/client', name)]),
  );
}

/**
 * One CommonJS file with the whole program, which knows its version without
 * `package.json`. `import.meta.url` is empty in it, so only code that an
 * executable never runs may read it.
 */
async function bundleProgram(outfile) {
  let versioned = false;
  const packageVersion = {
    name: 'package-version',
    setup(bundler) {
      bundler.onLoad({ filter: /[\\/]dist[\\/]core[\\/]version\.js$/ }, () => {
        versioned = true;
        return {
          contents: `export const packageVersion = () => ${JSON.stringify(manifest.version)};`,
          loader: 'js',
        };
      });
    },
  };
  const result = await build({
    absWorkingDir: root,
    entryPoints: ['scripts/executable-entry.mjs'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: `node${nodeVersion}`,
    outfile,
    metafile: true,
    logLevel: 'silent',
    supported: { 'dynamic-import': false },
    plugins: [packageVersion],
  });
  const unexpected = result.warnings.filter(
    ({ id, location }) =>
      id !== 'empty-import-meta' || !READS_ITS_URL_WITHOUT_AN_EXECUTABLE.has(location?.file),
  );
  if (unexpected.length > 0) {
    const messages = unexpected.map(({ text, location }) => `${location?.file}: ${text}`);
    throw new Error(`The bundle has warnings:\n${messages.join('\n')}`);
  }
  if (!versioned) throw new Error('The version module was not found in the bundle');
  return result.metafile;
}

/** The license of Node.js and of every npm package the bundle holds. */
async function thirdPartyLicenses(metafile) {
  const folders = new Set(
    Object.keys(metafile.inputs).flatMap(
      (input) => /^.*node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/.exec(input)?.[0] ?? [],
    ),
  );
  const parts = [section(`Node.js ${nodeVersion}`, await nodeLicense())];
  for (const folder of [...folders].sort()) {
    const { name, version } = await json(join(root, folder, 'package.json'));
    const files = (await readdir(join(root, folder)))
      .filter((file) => /^(?:licen[sc]e|copying|notice)(?:[.-].*)?$/i.test(file))
      .sort();
    if (files.length === 0) throw new Error(`${name} ${version} has no license file`);
    const texts = await Promise.all(
      files.map((file) => readFile(join(root, folder, file), 'utf8')),
    );
    parts.push(section(`${name} ${version}`, texts.join('\n')));
  }
  return parts.join('\n');
}

/** The official distributions keep it beside `node.exe`, or one folder above `bin/node`. */
async function nodeLicense() {
  const beside = dirname(process.execPath);
  const folder = process.platform === 'win32' ? beside : dirname(beside);
  return readFile(join(folder, 'LICENSE'), 'utf8');
}

function section(title, text) {
  return `${'='.repeat(80)}\n${title}\n${'='.repeat(80)}\n\n${text.trim()}\n`;
}

async function json(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

function run(command, args) {
  const env = { ...process.env, COPYFILE_DISABLE: '1' };
  const result = spawnSync(command, args, { stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed`);
}
