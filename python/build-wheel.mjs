import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';
import { executableTarget, tar } from '../scripts/executable-target.mjs';

/** The size PyPI accepts for one file by default. */
const MAXIMUM_BYTES = 100 * 1000 * 1000;
const LINUX = { x64: 'x86_64', arm64: 'aarch64' };
const MACOS = { x64: 'x86_64', arm64: 'arm64' };
const WINDOWS = { x64: 'win_amd64', arm64: 'win_arm64' };
/** The load command of a Mach-O file that names the oldest system it runs on. */
const BUILD_VERSION = 0x32;

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const target = executableTarget(manifest);
const workspace = await mkdtemp(join(tmpdir(), `${target.command}-wheel-`));

try {
  const archive = join(root, 'build', 'executables', target.archive);
  const extraction = spawnSync(tar, ['-xf', archive, '-C', workspace], { encoding: 'utf8' });
  if (extraction.status !== 0) throw new Error(extraction.stderr || String(extraction.error));
  const executable = await readFile(join(workspace, target.executable));

  const { name, version } = manifest;
  const tag = `py3-none-${platformTag(executable)}`;
  const information = `${name}-${version}.dist-info`;
  const files = [
    [`${name}-${version}.data/scripts/${target.executable}`, executable, 0o755],
    [`${information}/METADATA`, await metadata()],
    [`${information}/WHEEL`, wheelFile(tag)],
    [`${information}/licenses/LICENSE`, await readFile(join(workspace, 'LICENSE'))],
    [
      `${information}/licenses/THIRD_PARTY_LICENSES`,
      await readFile(join(workspace, 'THIRD_PARTY_LICENSES')),
    ],
  ];
  files.push([`${information}/RECORD`, record(files, `${information}/RECORD`)]);

  const output = join(root, 'build', 'wheels');
  await mkdir(output, { recursive: true });
  const wheel = join(output, `${name}-${version}-${tag}.whl`);
  const bytes = zip(files);
  if (bytes.length > MAXIMUM_BYTES) {
    throw new Error(`The wheel has ${bytes.length} bytes, more than PyPI accepts for one file`);
  }
  await writeFile(wheel, bytes);
  console.log(`Built ${wheel} (${bytes.length} bytes)`);
} finally {
  await rm(workspace, { recursive: true, force: true });
}

/** The platform an executable runs on, read from what it asks of the system. */
function platformTag(executable) {
  if (process.platform === 'win32') return WINDOWS[process.arch];
  if (process.platform === 'darwin') {
    return `macosx_${macosMajor(executable)}_0_${MACOS[process.arch]}`;
  }
  return `manylinux_2_${glibcMinor(executable)}_${LINUX[process.arch]}`;
}

/** The newest glibc 2 symbol version the file refers to. */
function glibcMinor(executable) {
  const found = executable.toString('latin1').matchAll(/GLIBC_2\.(\d+)/g);
  const minors = [...found].map(([, minor]) => Number(minor));
  if (minors.length === 0) throw new Error('The executable names no glibc version');
  return minors.reduce((newest, minor) => Math.max(newest, minor));
}

/** The major version of the oldest macOS a 64-bit Mach-O file runs on. */
function macosMajor(executable) {
  const commands = executable.readUInt32LE(16);
  let offset = 32;
  for (let index = 0; index < commands; index += 1) {
    if (executable.readUInt32LE(offset) === BUILD_VERSION) {
      return executable.readUInt32LE(offset + 12) >>> 16;
    }
    offset += executable.readUInt32LE(offset + 4);
  }
  throw new Error('The executable names no macOS version');
}

/** The core metadata, with the README as the description and its links made absolute. */
async function metadata() {
  const repository = manifest.repository.url.replace(/^git\+|\.git$/g, '');
  const readme = (await readFile(join(root, 'README.md'), 'utf8'))
    .replaceAll('\r\n', '\n')
    .replace(/\]\((?![a-z]+:|#)([^)]+)\)/g, `](${repository}/blob/v${manifest.version}/$1)`);
  const headers = [
    'Metadata-Version: 2.4',
    `Name: ${manifest.name}`,
    `Version: ${manifest.version}`,
    `Summary: ${manifest.description}`,
    `Author: ${manifest.author.replace(/\s*[(<].*$/, '')}`,
    `License-Expression: ${manifest.license}`,
    'License-File: LICENSE',
    'License-File: THIRD_PARTY_LICENSES',
    `Keywords: ${manifest.keywords.join(',')}`,
    'Classifier: Environment :: Console',
    'Classifier: Intended Audience :: Developers',
    'Classifier: Topic :: Software Development',
    `Project-URL: Homepage, ${manifest.homepage}`,
    `Project-URL: Source, ${repository}`,
    `Project-URL: Issues, ${manifest.bugs.url}`,
    `Project-URL: Changelog, ${repository}/blob/v${manifest.version}/CHANGELOG.md`,
    'Description-Content-Type: text/markdown',
  ];
  return Buffer.from(`${headers.join('\n')}\n\n${readme}`);
}

function wheelFile(tag) {
  return Buffer.from(
    `Wheel-Version: 1.0\nGenerator: ${manifest.name}\nRoot-Is-Purelib: false\nTag: ${tag}\n`,
  );
}

function record(files, own) {
  const lines = files.map(
    ([path, content]) =>
      `${path},sha256=${createHash('sha256').update(content).digest('base64url')},${content.length}`,
  );
  return Buffer.from(`${[...lines, `${own},,`].join('\n')}\n`);
}

/**
 * A zip file of `[path, content, mode]` entries, with Unix modes so that the
 * executable stays one, and a fixed date so that the same input gives the same
 * bytes.
 */
function zip(files) {
  const body = [];
  const directory = [];
  let offset = 0;
  for (const [path, content, mode = 0o644] of files) {
    const name = Buffer.from(path);
    const packed = deflateRawSync(content, { level: 9 });
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(0x0800, 2);
    shared.writeUInt16LE(8, 4);
    shared.writeUInt16LE(0, 6);
    shared.writeUInt16LE(0x21, 8);
    shared.writeUInt32LE(crc32(content), 10);
    shared.writeUInt32LE(packed.length, 14);
    shared.writeUInt32LE(content.length, 18);
    shared.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([signature(0x04034b50), shared, name, packed]);
    const central = Buffer.alloc(14);
    central.writeUInt32LE((0o100000 | mode) * 0x10000, 6);
    central.writeUInt32LE(offset, 10);
    directory.push(signature(0x02014b50), Buffer.from([20, 3]), shared, central, name);
    body.push(local);
    offset += local.length;
  }
  const entries = Buffer.concat(directory);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4);
  end.writeUInt16LE(files.length, 6);
  end.writeUInt32LE(entries.length, 8);
  end.writeUInt32LE(offset, 12);
  return Buffer.concat([...body, entries, signature(0x06054b50), end]);
}

function signature(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}
