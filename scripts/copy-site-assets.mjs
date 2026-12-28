import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(root, process.argv[2] ?? 'dist', 'site/client');

await mkdir(target, { recursive: true });
await copyFile(resolve(root, 'src/site/client/style.css'), resolve(target, 'style.css'));
