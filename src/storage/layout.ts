import { isBranchName } from '../core/config.js';
import { safeSegment } from '../core/paths.js';
import { parseRemote } from '../core/project.js';
import type { ProjectId, StoreConfig } from '../types/index.js';

/** Branch of a store with folders that holds every graph. */
export const GRAPHS_BRANCH = 'graphs';

const LONGEST_BRANCH_FOLDER = 240;
const ROOT_FILE = 'readme.md';

/**
 * The `host/owner` a store serves by being there, when its URL names one.
 *
 * @param url - URL of the store.
 * @returns The owner in lower case, or `undefined` for a local path.
 */
export function ownerOfStore(url: string): string | undefined {
  try {
    const id = parseRemote(url);
    return `${id.host}/${id.owner}`.toLowerCase();
  } catch {
    return undefined;
  }
}

/**
 * The folder of a project in the branch `graphs`: the groups of the project
 * below the owner of the store, or `host/owner` for a project of another owner,
 * followed by the name the store gives it. It depends on `sharedgraph.yml` alone.
 * Every segment is in lower case and valid on Windows, and since names are unique
 * without case, so are the folders.
 *
 * @param owner - The `owner` of the store, when it has one.
 * @param id - The project.
 * @param name - Name of the project inside the store.
 * @returns The segments of the folder.
 */
export function projectFolder(owner: string | undefined, id: ProjectId, name: string): string[] {
  const full = [id.host, ...id.owner.split('/')];
  const base = owner?.toLowerCase().split('/') ?? [];
  const below = base.length > 0 && base.every((part, index) => full[index]?.toLowerCase() === part);
  const segments = [...(below ? full.slice(base.length) : full), name].map(safeSegment);
  if (segments[0] === ROOT_FILE) segments[0] = `~72${ROOT_FILE.slice(1)}`;
  return segments;
}

/**
 * The folder of a listed project.
 *
 * @param config - The store configuration.
 * @param name - Name of the project inside the store.
 * @returns The segments of the folder, or `null` when the store does not list the
 * project or its URL names none.
 */
export function listedFolder(config: StoreConfig, name: string): string[] | null {
  const entry = Object.hasOwn(config.projects, name) ? config.projects[name] : undefined;
  if (!entry) return null;
  try {
    return projectFolder(config.owner, parseRemote(entry.url), name);
  } catch {
    return null;
  }
}

/**
 * The name of the folder of a branch: `@`, the branch with every byte outside
 * `A-Z a-z 0-9 . _ + -` written as `~` and two hex digits and, when it has capital
 * letters, `^`, followed by a hex bit mask of the letters that are capitals unless
 * all of them are. `@main`, `@release~2f1.0.0` and `@MOODLE_405_STABLE^` are
 * examples. It is reversible, no two branches give names that differ only in case,
 * and no project folder starts with `@`.
 *
 * @param branch - A branch name.
 * @returns The folder name, or `null` when the branch is too long to have one.
 */
export function encodeBranch(branch: string): string | null {
  const body = branch.replace(/[^A-Za-z0-9._+-]+/g, (text) =>
    [...Buffer.from(text, 'utf8')].map((byte) => `~${byte.toString(16).padStart(2, '0')}`).join(''),
  );
  const letters = branch.match(/[A-Za-z]/g) ?? [];
  let mask = 0n;
  let capitals = 0;
  letters.forEach((letter, index) => {
    if (letter >= 'a') return;
    mask |= 1n << BigInt(index);
    capitals += 1;
  });
  const suffix = !capitals ? '' : capitals === letters.length ? '^' : `^${mask.toString(16)}`;
  const folder = `@${body}${suffix}`;
  return folder.length > LONGEST_BRANCH_FOLDER ? null : folder;
}

/**
 * The branch a folder name stands for.
 *
 * @param folder - Name of a folder.
 * @returns The branch, or `null` when {@link encodeBranch} gives no such name.
 */
export function decodeBranch(folder: string): string | null {
  const match = /^@([A-Za-z0-9._+~-]+)(?:\^[0-9a-f]*)?$/.exec(folder);
  if (!match) return null;
  const branch = (match[1] as string).replace(/(?:~[0-9a-f]{2})+/g, (text) =>
    Buffer.from(text.replaceAll('~', ''), 'hex').toString('utf8'),
  );
  return isBranchName(branch) && encodeBranch(branch) === folder ? branch : null;
}
