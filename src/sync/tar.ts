import { mkdir, open, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { SharedgraphError } from '../core/errors.js';

const BLOCK = 512;
const UNSAFE = /[<>:"|?*\\\u0000-\u001f]|[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

/**
 * Extracts the regular files of a tar written by `git archive`. Links and
 * entries whose name is not safe on every system are left out.
 *
 * @param archive - The tar file.
 * @param destination - An empty folder.
 */
export async function extractTar(archive: string, destination: string): Promise<void> {
  const file = await open(archive, 'r');
  let position = 0;
  const read = async (length: number): Promise<Buffer> => {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await file.read(buffer, 0, length, position);
    if (bytesRead !== length) {
      throw new SharedgraphError('git.failed', 'The archive of the commit is truncated.');
    }
    position += Math.ceil(length / BLOCK) * BLOCK;
    return buffer;
  };
  try {
    let longName: string | undefined;
    for (;;) {
      const header = await read(BLOCK);
      if (header.every((byte) => byte === 0)) return;
      const field = (start: number, length: number): string => {
        const value = header.subarray(start, start + length);
        const end = value.indexOf(0);
        return value.toString('utf8', 0, end < 0 ? length : end);
      };
      const size = parseInt(field(124, 12).trim() || '0', 8);
      const type = field(156, 1);
      const content = size > 0 ? await read(size) : Buffer.alloc(0);
      if (type === 'x') {
        longName = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(content.toString('utf8'))?.[1];
        continue;
      }
      if (type === 'L') {
        const end = content.indexOf(0);
        longName = content.toString('utf8', 0, end < 0 ? content.length : end);
        continue;
      }
      if (type === 'g' || type === 'K') continue;
      const prefix = field(345, 155);
      const name = longName ?? (prefix ? `${prefix}/${field(0, 100)}` : field(0, 100));
      longName = undefined;
      if (type !== '0' && type !== '') continue;
      const parts = name.split('/');
      if (parts.some((part) => part === '' || part === '..' || UNSAFE.test(part))) continue;
      const target = join(destination, ...parts);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content);
    }
  } finally {
    await file.close();
  }
}
