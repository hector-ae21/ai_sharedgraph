import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';

const CHUNK = 64 * 1024;

/**
 * Reads a regular file through one handle, so that what is checked is what is
 * read and a file that grows meanwhile never goes over the limit.
 *
 * @param path - The file.
 * @param limit - Largest accepted size in bytes.
 * @param options - With `followLinks` false, a path that is a symbolic link is
 * not read.
 * @returns The content, or `null` when it is not such a file or is too large.
 * @throws When it cannot be opened or read.
 */
export async function readBounded(
  path: string,
  limit: number,
  options: { followLinks?: boolean } = {},
): Promise<Buffer | null> {
  const follow = options.followLinks ?? true;
  const noFollow = follow ? 0 : (constants.O_NOFOLLOW ?? 0);
  const handle = await open(path, constants.O_RDONLY | noFollow | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile() || info.size > BigInt(limit)) return null;
    if (!follow) {
      const named = await lstat(path, { bigint: true });
      if (named.isSymbolicLink() || named.ino !== info.ino || named.dev !== info.dev) return null;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    for (;;) {
      const chunk = Buffer.allocUnsafe(CHUNK);
      const { bytesRead } = await handle.read(chunk, 0, CHUNK, null);
      if (bytesRead === 0) return Buffer.concat(chunks, total);
      total += bytesRead;
      if (total > limit) return null;
      chunks.push(chunk.subarray(0, bytesRead));
    }
  } finally {
    await handle.close();
  }
}
