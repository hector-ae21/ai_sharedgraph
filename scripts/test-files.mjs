import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = '.test-build/test';

/**
 * The compiled test files, in every folder below the tests.
 *
 * @returns Their paths, relative to the project.
 * @throws When there is none, which means the build step did not run.
 */
export function testFiles() {
  const files = readdirSync(dir, { recursive: true })
    .map(String)
    .filter((name) => name.endsWith('.test.js'))
    .map((name) => join(dir, name));
  if (files.length === 0) throw new Error(`No compiled test files found in ${dir}.`);
  return files;
}
