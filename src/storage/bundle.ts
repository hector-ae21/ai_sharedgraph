import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { gunzip, gzipSync } from 'node:zlib';
import { isBranchName, MODEL_POLICIES } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { readBounded } from '../core/files.js';
import type { GraphFile, GraphMeta } from '../types/index.js';
import { PRIVATE_FOLDER } from '../core/paths.js';

const expand = promisify(gunzip);

/** Name of the signature of `meta.json` in a graph. */
export const SIGNATURE_FILE = 'meta.json.sig';

type BundleName = GraphFile['path'] | 'meta.json' | typeof SIGNATURE_FILE;

/** Largest accepted size of each file of a bundle, in bytes. */
export const MAX_FILE_BYTES: Readonly<Record<BundleName, number>> = {
  'meta.json': 64 * 1024,
  [SIGNATURE_FILE]: 16 * 1024,
  'graph.json.gz': 50 * 1024 * 1024,
  'report.md': 5 * 1024 * 1024,
};

/** Largest accepted size of the graph once decompressed, in bytes. */
export const MAX_EXPANDED_BYTES = 256 * 1024 * 1024;

const MAX_VALUES = 6_500_000;
const SPARE_VALUES = 100_000;
const VALUES_PER_ITEM = 40;

/** Most package names `meta.json` holds. */
export const MAX_PACKAGES = 100;

/** Longest package name `meta.json` holds. */
export const MAX_PACKAGE_NAME = 200;

const ENGINE_TEXT = /^[\w.+-]{1,64}$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Whether a name is one a bundle may hold.
 *
 * @param name - A file name.
 * @returns Whether it is accepted.
 */
export function isBundleFile(name: string): name is BundleName {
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
    typeof value.branch === 'string' &&
    isBranchName(value.branch) &&
    typeof value.commit === 'string' &&
    /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value.commit) &&
    isDate(value.builtAt) &&
    isDate(value.committedAt) &&
    isObject(engine) &&
    isEngineText(engine.id) &&
    isEngineText(engine.version) &&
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
    files.some((file: GraphFile) => file.path === 'graph.json.gz') &&
    (value.packages === undefined || isPackages(value.packages));
  if (!valid) throw corrupt('meta.json does not describe a graph');
  return value as unknown as GraphMeta;
}

/**
 * Checks the files of a bundle folder against its `meta.json`: size, SHA-256
 * and, for the graph, that it decompresses within the limit and holds as many
 * nodes and edges as the metadata says.
 *
 * @param dir - Folder of the bundle.
 * @param authenticate - Sees the metadata before any other file is read; when it
 * throws, nothing else is.
 * @returns The metadata.
 * @throws {@link SharedgraphError} `graph.version` or `graph.corrupt`.
 */
export async function verifyBundle(
  dir: string,
  authenticate?: (dir: string, meta: GraphMeta) => Promise<void>,
): Promise<GraphMeta> {
  const meta = parseMeta(await readFileOf(`${dir}/meta.json`, MAX_FILE_BYTES['meta.json']));
  await authenticate?.(dir, meta);
  for (const file of meta.files) {
    const content = await readFileOf(`${dir}/${file.path}`, MAX_FILE_BYTES[file.path]);
    if (content.length !== file.bytes || sha256(content) !== file.sha256) {
      throw new BundleError(`${file.path} does not match its checksum`, 'checksum');
    }
    if (file.path === 'graph.json.gz') await checkGraph(content, meta.counts);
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
  await mkdir(dirname(destination), PRIVATE_FOLDER);
  await mkdir(temporary, { mode: 0o700 });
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

async function readFileOf(path: string, limit: number): Promise<Buffer> {
  let content: Buffer | null;
  try {
    content = await readBounded(path, limit);
  } catch {
    throw corrupt('a file of the graph is missing');
  }
  if (!content) throw corrupt('a file is too large or not a file');
  return content;
}

/**
 * Whether a JSON text holds at most as many values as given, counted without
 * parsing it: each comma and each opening bracket or brace outside a string.
 */
function holdsAtMost(text: Buffer, limit: number): boolean {
  let values = 1;
  let quoted = false;
  for (let at = 0; at < text.length; at += 1) {
    const byte = text[at] as number;
    if (quoted) {
      if (byte === 0x5c) at += 1;
      else if (byte === 0x22) quoted = false;
    } else if (byte === 0x22) quoted = true;
    else if (byte === 0x2c || byte === 0x5b || byte === 0x7b) {
      values += 1;
      if (values > limit) return false;
    }
  }
  return true;
}

/**
 * Parses the JSON of a graph, refusing before that a text with more values than a
 * graph of its size holds, which would take much more memory than its bytes.
 *
 * @param text - The decompressed graph.
 * @param counts - Nodes and edges the metadata says it holds, when known.
 * @returns The parsed value.
 * @throws {@link SharedgraphError} `graph.corrupt`.
 */
export function parseGraphJson(text: Buffer, counts?: GraphMeta['counts']): unknown {
  const allowed = counts
    ? Math.min(MAX_VALUES, SPARE_VALUES + VALUES_PER_ITEM * (counts.nodes + counts.edges))
    : MAX_VALUES;
  if (!holdsAtMost(text, allowed)) throw corrupt('the graph holds too many values');
  try {
    return JSON.parse(text.toString('utf8'));
  } catch {
    throw corrupt('graph.json.gz does not hold JSON');
  }
}

async function checkGraph(packed: Buffer, counts: GraphMeta['counts']): Promise<void> {
  let text: Buffer;
  try {
    text = await expand(packed, { maxOutputLength: MAX_EXPANDED_BYTES });
  } catch (error) {
    const tooLarge = (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE';
    throw corrupt(
      tooLarge ? 'the graph expands beyond the limit' : 'graph.json.gz is not valid gzip',
    );
  }
  const data = parseGraphJson(text, counts);
  const nodes = isObject(data) ? data.nodes : null;
  const edges = isObject(data) ? (data.links ?? data.edges) : null;
  if (!hasLength(nodes, counts.nodes) || !hasLength(edges, counts.edges)) {
    throw new BundleError('the graph does not hold what meta.json counts', 'counts');
  }
}

function hasLength(value: unknown, length: number): boolean {
  return Array.isArray(value) && value.length === length;
}

/** A graph that is not valid, with the check it did not pass. */
export class BundleError extends SharedgraphError {
  /**
   * @param problem - What is wrong with the graph.
   * @param check - The check that failed.
   */
  constructor(
    problem: string,
    readonly check: 'format' | 'checksum' | 'counts',
  ) {
    super('graph.corrupt', `The graph is not valid: ${problem}.`);
  }
}

function corrupt(problem: string): SharedgraphError {
  return new BundleError(problem, 'format');
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isText(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0;
}

function isPackages(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length <= MAX_PACKAGES &&
    value.every((name) => isText(name) && (name as string).length <= MAX_PACKAGE_NAME)
  );
}

function isEngineText(value: unknown): boolean {
  return typeof value === 'string' && ENGINE_TEXT.test(value);
}

/** An ISO 8601 date and time of a day that exists. */
function isDate(value: unknown): boolean {
  const match = typeof value === 'string' ? DATE.exec(value) : null;
  if (!match || Number.isNaN(Date.parse(match[0]))) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return new Date(Date.UTC(year, month - 1, day)).getUTCDate() === day;
}

function isCount(value: unknown): boolean {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}
