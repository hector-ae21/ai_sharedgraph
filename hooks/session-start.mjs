import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';

const MAX_LINES = 6;

/** Returns the folder of the session, from the hook input when it has one. */
function folder() {
  let input;
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    input = null;
  }
  if (typeof input?.cwd === 'string' && input.cwd) return input.cwd;
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}

/** Returns whether a path is a file. */
function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Returns how to start the installed command without a shell, or null. */
function installed() {
  for (const entry of (process.env.PATH ?? process.env.Path ?? '').split(delimiter)) {
    if (!isAbsolute(entry)) continue;
    if (process.platform === 'win32') {
      const native = join(entry, 'sharedgraph.exe');
      if (isFile(native)) return [native];
      if (!isFile(join(entry, 'sharedgraph.cmd'))) continue;
      const shim = readFileSync(join(entry, 'sharedgraph.cmd'), 'utf8');
      const target = /"%(?:~dp0|dp0%)\\?([^"%]+\.[cm]?js)"/i.exec(shim)?.[1];
      if (target && isFile(join(entry, target))) return [process.execPath, join(entry, target)];
    } else {
      const path = join(entry, 'sharedgraph');
      if (!isFile(path)) continue;
      const real = realpathSync(path);
      return /\.[cm]?js$/.test(real) ? [process.execPath, real] : [path];
    }
  }
  return null;
}

/** Says once a day that the command is missing. */
function suggestInstall() {
  const home = resolve(process.env.SHAREDGRAPH_HOME || join(homedir(), '.sharedgraph'));
  const marker = join(home, 'plugin-notice');
  const today = new Date().toISOString().slice(0, 10);
  if (isFile(marker) && readFileSync(marker, 'utf8') === today) return;
  mkdirSync(home, { recursive: true, mode: 0o700 });
  writeFileSync(marker, today);
  process.stdout.write(
    'The sharedgraph plugin needs the sharedgraph command: npm install -g sharedgraph\n',
  );
}

if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath = '1';

try {
  const cwd = folder();
  const command = installed();
  if (!command) {
    suggestInstall();
  } else {
    const [program, ...prefix] = command;
    const result = spawnSync(program, [...prefix, 'hook', 'session-start'], {
      cwd,
      encoding: 'utf8',
      timeout: 10_000,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const text = result.status === 0 ? result.stdout.trimEnd() : '';
    if (text) process.stdout.write(`${text.split(/\r?\n/).slice(0, MAX_LINES).join('\n')}\n`);
  }
} catch {
  process.exitCode = 0;
}
