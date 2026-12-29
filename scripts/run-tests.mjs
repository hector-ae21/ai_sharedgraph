import { spawnSync } from 'node:child_process';
import { testFiles } from './test-files.mjs';

/** The suites of the store, run again against a store with folders. */
const STORE_SUITES =
  /\/(storage\/git-store|security\/\w+|sync\/(store|sync)|cli\/(remove|trial))\.test\.js$/;
const files = testFiles();
run(files, {});
run(
  files.filter((name) => STORE_SUITES.test(name.replaceAll('\\', '/'))),
  { SHAREDGRAPH_TEST_LAYOUT: 'folders' },
);

/**
 * Run test files, and end this process with their status when they fail.
 *
 * @param selected - The compiled test files.
 * @param env - Variables added to the environment.
 */
function run(selected, env) {
  const result = spawnSync(process.execPath, ['--test', ...selected], {
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
