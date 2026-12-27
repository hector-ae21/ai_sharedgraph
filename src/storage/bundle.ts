import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createGunzip, gzipSync } from 'node:zlib';
import { MODEL_POLICIES } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import type { GraphFile, GraphMeta } from '../types/index.js';

/** Largest accepted size of each file of a bundle, in bytes. */
export const MAX_FILE_BYTES: Readonly<Record<GraphFile['path'] | 'meta.json', number>> = {
  'meta.json': 64 * 1024,
  'graph.json.gz': 50 * 1024 * 1024,
  'report.md': 5 * 1024 * 1024,
};

/** Largest accepted size of the graph once decompressed, in bytes. */
export const MAX_EXPANDED_BYTES = 512 * 1024 * 1024;

/**
 * Whether a name is one a bundle may hold.
 *
 * @param name - A file name.
 * @returns Whether it is accepted.
 */
export function isBundleFile(name: string): name is GraphFile['path'] | 'meta.json' {
  return Object.hasOwn(MAX_FILE_BYTES, name);
}

/**
 * Reads and validates the content of `meta.json`.
 *
 * @param content - The bytes of the file.
 * @returns The metadata.
 * @throws {@link SharedgraphError} `graph.version` or `graph.corrupt`.
 */
export function parseMeta(content: Buffer): GraphMeta {
  if (content.length > MAX_FILE_BYTES['meta.json']) throw corrupt('meta.json is too large');
  let value: unknown;
  try {
    value = JSON.parse(content.toString('utf8'));
  } catch {
    throw corrupt('meta.json is not JSON');
  }
  if (!isObject(value)) throw corrupt('meta.json is not an object');
  if (typeof value.formatVersion === 'number' && value.formatVersion > 1) {
    throw new SharedgraphError('graph.version', 'The graph has a newer format version.', {
      hint: 'Update Sharedgraph.',
    });
  }
  if (value.formatVersion !== 1) throw corrupt('meta.json has no known format version');
  const { project, engine, files, counts } = value;
  const valid =
    isObject(project) &&
    [project.host, project.owner, project.name, project.key].every(isText) &&
    isText(value.branch) &&
    typeof value.commit === 'string' &&
    /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value.commit) &&
    isDate(value.builtAt) &&
    isDate(value.committedAt) &&
    isObject(engine) &&
    isText(engine.id) &&
    isText(engine.version) &&
    MODEL_POLICIES.some((policy) => policy === value.model) &&
    isObject(counts) &&
    isCount(counts.nodes) &&
    isCount(counts.edges) &&
    Array.isArray(files) &&
    files.every(
      (file) =>
        isObject(file) &&
        (file.path === 'graph.json.gz' || file.path === 'report.md') &&
        isCount(file.bytes) &&
        typeof file.sha256 === 'string' &&
        /^[0-9a-f]{64}$/.test(file.sha256),
    ) &&
    new Set(files.map((file: GraphFile) => file.path)).size === files.length &&
    files.some((file: GraphFile) => file.path === 'graph.json.gz');
  if (!valid) throw corrupt('meta.json does not describe a graph');
  return value as unknown as GraphMeta;
}

/**
 * Checks the files of a bundle folder against its `meta.json`: size, SHA-256
 * and, for the graph, that it decompresses within the limit.
 *
 * @param dir - Folder of the bundle.
 * @returns The metadata.
 * @throws {@link SharedgraphError} `graph.version` or `graph.corrupt`.
 */
export async function verifyBundle(dir: string): Promise<GraphMeta> {
  const meta = parseMeta(await readBounded(`${dir}/meta.json`, MAX_FILE_BYTES['meta.json']));
  for (const file of meta.files) {
    const content = await readBounded(`${dir}/${file.path}`, MAX_FILE_BYTES[file.path]);
    if (content.length !== file.bytes || sha256(content) !== file.sha256) {
      throw corrupt(`${file.path} does not match its checksum`);
    }
    if (file.path === 'graph.json.gz') await checkExpanded(`${dir}/${file.path}`);
  }
  return meta;
}

/**
 * SHA-256 of some bytes.
 *
 * @param content - The bytes.
 * @returns The digest in lower case hexadecimal.
 */
export function sha256(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

/**
 * Gzip without a time stamp and with a fixed operating system byte, so that the
 * same content and zlib give the same bytes on every system.
 *
 * @param content - The bytes to compress.
 * @returns The compressed bytes.
 */
export function compress(content: Buffer): Buffer {
  const packed = gzipSync(content, { level: 9 });
  packed.writeUInt32LE(0, 4);
  packed[9] = 255;
  return packed;
}

/**
 * Creates a folder whose content appears at once: it is filled under a temporary
 * name and then renamed. A folder already at `destination` is moved aside first,
 * because Windows cannot rename over it.
 *
 * @param destination - The final folder.
 * @param fill - Writes the content into the folder it receives.
 * @returns What `fill` returns.
 */
export async function installFolder<T>(
  destination: string,
  fill: (temporary: string) => Promise<T>,
): Promise<T> {
  const temporary = `${destination}.tmp-${randomUUID()}`;
  const previous = `${destination}.old-${randomUUID()}`;
  await mkdir(dirname(destination), { recursive: true });
  await mkdir(temporary);
  try {
    const result = await fill(temporary);
    const moved = await retry(() => rename(destination, previous)).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return false;
        throw error;
      },
    );
    try {
      await retry(() => rename(temporary, destination));
    } catch (error) {
      if (moved) await retry(() => rename(previous, destination));
      throw error;
    }
    return result;
  } finally {
    await rm(temporary, { recursive: true, force: true });
    await rm(previous, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Repeats a file operation that another process may block for a moment, as
 * Windows does while a file is open.
 *
 * @param task - The operation.
 * @returns What it returns.
 */
export async function retry<T>(task: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (attempt >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(code)) throw error;
      await delay(25 * (attempt + 1));
    }
  }
}

async function readBounded(path: string, limit: number): Promise<Buffer> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > limit) throw corrupt('a file is too large or not a file');
    return await readFile(path);
  } catch (error) {
    if (error instanceof SharedgraphError) throw error;
    throw corrupt('a file of the graph is missing');
  }
}

async function checkExpanded(path: string): Promise<void> {
  let total = 0;
  const counter = new Writable({
    write(chunk: Buffer, _encoding, done) {
      total += chunk.length;
      done(total > MAX_EXPANDED_BYTES ? corrupt('the graph expands beyond the limit') : null);
    },
  });
  try {
    await pipeline(createReadStream(path), createGunzip(), counter);
  } catch (error) {
    if (error instanceof SharedgraphError) throw error;
    throw corrupt('graph.json.gz is not valid gzip');
  }
}

function corrupt(problem: string): SharedgraphError {
  return new SharedgraphError('graph.corrupt', `The graph is not valid: ${problem}.`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isText(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0;
}

function isDate(value: unknown): boolean {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

function isCount(value: unknown): boolean {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}
