import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import type { ProjectId } from '../types/index.js';
import { SharedgraphError } from './errors.js';

const RESERVED = /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/;
const MAX_SEGMENT = 100;

/**
 * Turns one part of a name into a folder name that is valid on every system.
 * Different lower case inputs give different names.
 *
 * @param value - One part of a path, without separators.
 * @returns The name in lower case, with unsafe characters written as `~` and two hex digits.
 */
export function safeSegment(value: string): string {
  const escape = (text: string): string =>
    [...Buffer.from(text, 'utf8')].map((byte) => `~${byte.toString(16).padStart(2, '0')}`).join('');
  let segment = value.toLowerCase().replace(/[^a-z0-9._-]+/g, escape);
  if (RESERVED.test(segment)) segment = escape(segment.charAt(0)) + segment.slice(1);
  segment = segment.replace(/(?<!\.)\.+$/, escape);
  if (segment.length <= MAX_SEGMENT) return segment;
  const digest = createHash('sha256').update(value.toLowerCase()).digest('hex').slice(0, 16);
  return `${segment.slice(0, MAX_SEGMENT - digest.length - 1)}~${digest}`;
}

/**
 * The file a configured key names. A value that starts with `~/` or `~\` is in
 * the home folder of the user.
 *
 * @param value - The configured value.
 * @returns An absolute path, or `undefined` when the value is another relative
 * path or holds a line break.
 */
export function keyPath(value: string): string | undefined {
  const path = /^~[\\/]/.test(value) ? join(homedir(), value.slice(2)) : value;
  return isAbsolute(path) && !/[\r\n]/.test(path) ? path : undefined;
}

/** How folders of Sharedgraph are made: with their parents, for their user only. */
export const PRIVATE_FOLDER = { recursive: true, mode: 0o700 } as const;

/**
 * The folder of Sharedgraph on this computer: `SHAREDGRAPH_HOME`, or
 * `.sharedgraph` in the home folder of the user.
 *
 * @returns An absolute path.
 */
export function home(): string {
  const configured = process.env.SHAREDGRAPH_HOME;
  return resolve(configured ? configured : join(homedir(), '.sharedgraph'));
}

/**
 * Where the copy of a project graph is kept.
 *
 * @param id - The project.
 * @returns An absolute path under {@link home}.
 */
export function graphDir(id: ProjectId): string {
  return join(home(), 'graphs', ...keyParts(id));
}

/**
 * Where the bare repository of a store is kept.
 *
 * @param url - The URL of the store. Credentials in it do not change the path.
 * @returns An absolute path under {@link home}.
 */
export function storeDir(url: string): string {
  const bare = url
    .replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/]*@/i, '$1')
    .replace(/(?<![\\/])[\\/]+$/, '')
    .replace(/\.git$/i, '');
  const digest = createHash('sha256').update(bare).digest('hex').slice(0, 16);
  const last = safeSegment(bare.split(/[\\/:]/).pop() ?? '').slice(0, 40);
  return join(home(), 'stores', `${last || 'store'}-${digest}`);
}

/**
 * Where the temporary files of a build are kept.
 *
 * @param id - The project.
 * @returns An absolute path under {@link home}.
 */
export function workDir(id: ProjectId): string {
  return join(home(), 'work', ...keyParts(id));
}

/**
 * The file of a lock.
 *
 * @param name - Name of the lock. It may hold any character.
 * @returns An absolute path under {@link home}.
 */
export function lockFile(name: string): string {
  return join(home(), 'locks', `${safeSegment(name) || 'lock'}.lock`);
}

function keyParts(id: ProjectId): string[] {
  const parts = id.key.split('/');
  const unsafe = parts.some(
    (part) => !/^[a-z0-9._~-]+$/.test(part) || part.endsWith('.') || RESERVED.test(part),
  );
  if (unsafe) {
    throw new SharedgraphError('project.unknown', 'The project key is not a safe relative path.');
  }
  return parts;
}
