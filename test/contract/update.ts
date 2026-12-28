import { readFileSync, writeFileSync } from 'node:fs';
import { format, resolveConfig } from 'prettier';
import { differences, explain } from './diff.js';
import type { Surface } from './diff.js';
import { surface } from './surface.js';

const FILE = 'test/contract/contract.json';

const current = surface();
try {
  const changes = differences(JSON.parse(readFileSync(FILE, 'utf8')) as Surface, current);
  console.log(changes.length ? explain(changes) : 'The contract did not change.');
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
}
const options = await resolveConfig(FILE);
writeFileSync(FILE, await format(JSON.stringify(current), { ...options, filepath: FILE }));
console.log(`Wrote ${FILE}`);
