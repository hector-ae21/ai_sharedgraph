import { spawnSync } from 'node:child_process';
import { testFiles } from './test-files.mjs';

const report = '.test-build/coverage.json';

run([
  '--enable-source-maps',
  '--test',
  '--experimental-test-coverage',
  '--test-reporter=dot',
  '--test-reporter-destination=stdout',
  '--test-reporter=./scripts/coverage-reporter.mjs',
  `--test-reporter-destination=${report}`,
  ...testFiles(),
]);
run(['scripts/check-coverage.mjs', report]);

/**
 * Run Node, and end this process with its status when it fails.
 *
 * @param args - Arguments to the Node executable.
 */
function run(args) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
