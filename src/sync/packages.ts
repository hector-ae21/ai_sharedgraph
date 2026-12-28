import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { readBounded } from '../core/files.js';
import { isTestPath } from '../query/source.js';
import { MAX_PACKAGES, MAX_PACKAGE_NAME } from '../storage/bundle.js';

const MANIFEST = /^(?:package\.json|composer\.json|pyproject\.toml|Cargo\.toml|go\.mod)$/;
const SKIPPED = new Set(['node_modules', 'vendor', 'dist', 'build']);
const MAX_MANIFEST = 256 * 1024;

/**
 * The package names the manifests of some sources declare: the names of
 * `package.json`, `composer.json`, `pyproject.toml`, `Cargo.toml` and `go.mod`,
 * and the PSR-4 prefixes of `composer.json`. Manifests of dependencies, build
 * output and tests are not read, and one that cannot be understood says nothing.
 *
 * @param source - Folder with the sources.
 * @returns At most {@link MAX_PACKAGES} names, sorted.
 */
export async function declaredPackages(source: string): Promise<string[]> {
  const found = new Set<string>();
  const folders = [''];
  for (let next = 0; next < folders.length; next += 1) {
    const folder = folders[next] as string;
    for (const entry of await readdir(join(source, folder), { withFileTypes: true })) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIPPED.has(entry.name) && !isTestPath(`${path}/`)) folders.push(path);
      } else if (entry.isFile() && MANIFEST.test(entry.name)) {
        const content = await readBounded(join(source, path), MAX_MANIFEST).catch(() => null);
        for (const name of content ? names(entry.name, content.toString('utf8')) : []) {
          if (name && name.length <= MAX_PACKAGE_NAME) found.add(name);
        }
      }
    }
  }
  return [...found].sort().slice(0, MAX_PACKAGES);
}

function names(file: string, text: string): string[] {
  if (file === 'go.mod') return one(/^module\s+"?([^\s"]+)/m.exec(text)?.[1]);
  if (file.endsWith('.toml')) {
    const sections = file === 'Cargo.toml' ? ['package'] : ['project', 'tool.poetry'];
    return tomlName(text, sections);
  }
  let manifest: unknown;
  try {
    manifest = JSON.parse(text);
  } catch {
    return [];
  }
  const { name, autoload } = (manifest ?? {}) as {
    name?: unknown;
    autoload?: { 'psr-4'?: unknown };
  };
  const prefixes = file === 'composer.json' ? autoload?.['psr-4'] : undefined;
  return [
    ...one(typeof name === 'string' ? name : undefined),
    ...(typeof prefixes === 'object' && prefixes !== null
      ? Object.keys(prefixes).filter((prefix) => prefix.endsWith('\\'))
      : []),
  ];
}

function tomlName(text: string, sections: string[]): string[] {
  let section = '';
  for (const line of text.split('\n')) {
    section = /^\s*\[+([^\]]+)\]+/.exec(line)?.[1]?.trim() ?? section;
    if (!sections.includes(section)) continue;
    const name = /^\s*name\s*=\s*["']([^"']+)["']/.exec(line)?.[1];
    if (name) return [name];
  }
  return [];
}

function one(name: string | undefined): string[] {
  return name ? [name] : [];
}
