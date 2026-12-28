import { readFileSync } from 'node:fs';

/**
 * The version of this package.
 *
 * @returns The `version` of `package.json`.
 */
export function packageVersion(): string {
  let folder = new URL('.', import.meta.url);
  for (;;) {
    try {
      const manifest = JSON.parse(readFileSync(new URL('package.json', folder), 'utf8')) as {
        version: string;
      };
      return manifest.version;
    } catch (error) {
      const parent = new URL('..', folder);
      if (parent.href === folder.href) throw error;
      folder = parent;
    }
  }
}
