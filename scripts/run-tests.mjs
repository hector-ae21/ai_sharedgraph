import { spawnSync } from 'node:child_process';
import { testFiles } from './test-files.mjs';

const result = spawnSync(process.execPath, ['--test', ...testFiles()], { stdio: 'inherit' });
process.exit(result.status ?? 1);
