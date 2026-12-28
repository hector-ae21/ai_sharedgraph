import { chmod, mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { run } from './exec.js';
import { PRIVATE_FOLDER, home } from './paths.js';

const OWN =
  /^(?:(?:config\.yml|roots\.json|claude-setup\.json|agents-setup\.json|stats\.json)(?:\..+)?|backups|locks|stores|graphs|work|refreshed|measure|codebase-memory|plugin-notice|\.private|\.DS_Store)$/;
const MARKER = '.private';
const SYSTEM = '*S-1-5-18';
const ADMINISTRATORS = '*S-1-5-32-544';

/** Lets only the user, the system and administrators into a folder and all below it. */
async function restrictOnWindows(folder: string): Promise<void> {
  const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  const who = await run(join(system, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh']);
  const sid = /"(S-1-[0-9-]+)"/.exec(who.stdout.toString('utf8'))?.[1];
  if (who.code !== 0 || !sid) throw new Error('the user could not be identified');
  const grants = [`*${sid}`, SYSTEM, ADMINISTRATORS].map((who) => `${who}:(OI)(CI)F`);
  const result = await run(
    join(system, 'icacls.exe'),
    [folder, '/inheritance:r', '/grant:r', ...grants, '/q'],
    { timeoutMs: 60_000 },
  );
  if (result.code !== 0) throw new Error('the permissions could not be set');
}

/**
 * Makes the home folder of Sharedgraph, with everything in it, private to its
 * user: mode `0700`, or on Windows an access list without inherited entries. A
 * folder that holds anything Sharedgraph does not write is left as it is, since
 * `SHAREDGRAPH_HOME` may name a folder that is used for something else.
 *
 * @param options - `create` makes the folder when it does not exist.
 * @returns `private`; `shared` for a folder that holds other things; `failed`
 * when the permissions cannot be set; `absent` when there is no folder.
 */
export async function keepPrivate(
  options: { create?: boolean } = {},
): Promise<'private' | 'shared' | 'failed' | 'absent'> {
  const folder = home();
  try {
    if (options.create) await mkdir(folder, PRIVATE_FOLDER);
    const names = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!names) return 'absent';
    if (!names.every((name) => OWN.test(name))) return 'shared';
    if (process.platform === 'win32') {
      if (names.includes(MARKER)) return 'private';
      await restrictOnWindows(folder);
      await writeFile(join(folder, MARKER), '');
    } else if ((await stat(folder)).mode & 0o077) {
      await chmod(folder, 0o700);
    }
    return 'private';
  } catch {
    return 'failed';
  }
}
