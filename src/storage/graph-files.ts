import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SharedgraphError } from '../core/errors.js';
import type { GraphBundle, GraphMeta, TreeEntry } from '../types/index.js';
import {
  BundleError,
  MAX_FILE_BYTES,
  SIGNATURE_FILE,
  installFolder,
  isBundleFile,
  verifyBundle,
} from './bundle.js';
import type { Remote } from './remote.js';

/**
 * The files of the tree of a graph, refusing anything a graph may not hold.
 *
 * @param entries - The entries of the tree.
 * @returns The entries by name.
 * @throws {@link SharedgraphError} `graph.corrupt`.
 */
export function graphEntries(entries: TreeEntry[]): Map<string, TreeEntry> {
  const found = new Map<string, TreeEntry>();
  for (const entry of entries) {
    const { mode, type, name } = entry;
    if (mode !== '100644' || type !== 'blob' || !isBundleFile(name) || found.has(name)) {
      throw new SharedgraphError('graph.corrupt', 'The graph holds an entry not allowed.');
    }
    found.set(name, entry);
  }
  return found;
}

/**
 * Stores the files of a bundle and their tree.
 *
 * @param remote - Where to store them.
 * @param bundle - A bundle that was verified.
 * @param meta - Its metadata.
 * @param signature - The signature of `meta.json`, when there is one.
 * @returns The tree.
 */
export async function writeGraphTree(
  remote: Remote,
  bundle: GraphBundle,
  meta: GraphMeta,
  signature?: Buffer,
): Promise<string> {
  const names = ['meta.json', ...meta.files.map((file) => file.path)].sort();
  const entries: TreeEntry[] = [];
  for (const name of names) {
    const sha = await remote.writeBlob(await readFile(join(bundle.dir, name)));
    entries.push({ mode: '100644', type: 'blob', sha, name });
  }
  if (signature) {
    const sha = await remote.writeBlob(signature);
    entries.push({ mode: '100644', type: 'blob', sha, name: SIGNATURE_FILE });
  }
  return remote.writeTree(entries);
}

/**
 * Writes the files of a graph held locally into a folder, verified.
 *
 * @param remote - Where the blobs are.
 * @param entries - The files by name.
 * @param destination - The folder to install.
 * @param hooks - `authenticate` sees the metadata before the graph is expanded
 * and `accept` the verified files; when either throws, nothing is installed.
 * @returns The metadata.
 * @throws {@link SharedgraphError} `graph.*`.
 */
export async function installGraph(
  remote: Remote,
  entries: Map<string, { sha: string; name: string }>,
  destination: string,
  hooks: {
    accept?: (dir: string, meta: GraphMeta) => Promise<void>;
    authenticate?: (dir: string, meta: GraphMeta) => Promise<void>;
  },
): Promise<GraphMeta> {
  return installFolder(destination, async (temporary) => {
    for (const { sha, name } of entries.values()) {
      const limit = isBundleFile(name) ? MAX_FILE_BYTES[name] : 0;
      if ((await remote.blobSize(sha)) > limit) {
        throw new BundleError('a file is too large', 'format');
      }
      await writeFile(join(temporary, name), await remote.blob(sha, limit), { flag: 'wx' });
    }
    const verified = await verifyBundle(temporary, hooks.authenticate);
    if (verified.files.length + 1 + Number(entries.has(SIGNATURE_FILE)) !== entries.size) {
      throw new BundleError('it holds files that meta.json omits', 'format');
    }
    await hooks.accept?.(temporary, verified);
    return verified;
  });
}
