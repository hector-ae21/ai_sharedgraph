import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ARCHITECTURES = { X64: 'x64', Arm64: 'arm64' };

const [archives, baseUrl, output] = process.argv.slice(2);
if (!archives || !baseUrl || !output) {
  throw new Error('Usage: node chocolatey/fill.mjs <archives folder> <base url> <output folder>');
}
const source = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(await readFile(join(source, '..', 'package.json'), 'utf8'));
const values = { version: manifest.version, summary: manifest.description };

for (const [suffix, architecture] of Object.entries(ARCHITECTURES)) {
  const file = `${manifest.name}-${manifest.version}-windows-${architecture}.zip`;
  const content = await readFile(resolve(archives, file));
  values[`url${suffix}`] = `${baseUrl.replace(/\/+$/, '')}/${file}`;
  values[`checksum${suffix}`] = createHash('sha256').update(content).digest('hex');
}

await mkdir(join(output, 'tools'), { recursive: true });
for (const file of [`${manifest.name}.nuspec`, 'tools/chocolateyinstall.ps1']) {
  const template = await readFile(join(source, file), 'utf8');
  const filled = template.replace(/\{\{(\w+)\}\}/g, (_, name) => {
    if (!Object.hasOwn(values, name)) throw new Error(`${file} asks for ${name}`);
    return values[name];
  });
  await writeFile(join(output, file), filled);
}
console.log(`Filled the Chocolatey package of ${manifest.version} in ${output}`);
