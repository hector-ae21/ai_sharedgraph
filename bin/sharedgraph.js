#!/usr/bin/env node
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The major version `engines` declares. npm only warns when it is not met. */
const MINIMUM_NODE_MAJOR = 24;

/**
 * End a run that cannot do its work. A hook stays silent and succeeds, so that
 * it never disturbs the agent that runs it.
 */
function refuse(message, exitCode) {
  const args = process.argv.slice(2);
  let command = 0;
  while (args[command] === '-C') command += 2;
  if (args[command] === 'hook') return;
  console.error(message);
  process.exitCode = exitCode;
}

/** The newest modification time below a directory. */
function newestMtime(dir) {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    const mtime = entry.isDirectory() ? newestMtime(path) : statSync(path).mtimeMs;
    if (mtime > newest) newest = mtime;
  }
  return newest;
}

/**
 * Whether the build is older than the source. This command runs `dist/`, so a
 * forgotten build would silently run the previous one. An installed package has
 * no `src/` and is never stale.
 */
function isStale() {
  try {
    const source = newestMtime(join(root, 'src'));
    const dist = join(root, 'dist');
    const built = existsSync(dist) ? newestMtime(dist) : 0;
    return source > built;
  } catch {
    return false;
  }
}

if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath = '1';

if (Number(process.versions.node.split('.')[0]) < MINIMUM_NODE_MAJOR) {
  refuse(
    `sharedgraph requires Node.js ${MINIMUM_NODE_MAJOR} or newer. This is Node.js ${process.versions.node}.`,
    2,
  );
} else if (isStale()) {
  refuse('src/ is newer than dist/, and this command runs dist/.\nRun `npm run build` first.', 2);
} else {
  import('../dist/cli/main.js')
    .then(({ main }) => main(process.argv.slice(2)))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      refuse(
        `${error instanceof Error ? error.message : String(error)}\nThis is an unexpected error.`,
        1,
      );
    });
}
