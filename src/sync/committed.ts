import { git } from '../core/exec.js';

/**
 * The files of a commit, before any exclude pattern: what a build reads.
 *
 * @param root - Working tree of the repository.
 * @param ref - Commit, branch or tag.
 * @returns Paths and their total size.
 */
export async function committedFiles(
  root: string,
  ref: string,
): Promise<{ files: string[]; bytes: number }> {
  const output = await git(['ls-tree', '-r', '-l', '-z', '--end-of-options', ref], { cwd: root });
  const files: string[] = [];
  let bytes = 0;
  for (const line of output.split('\0')) {
    const match = /^\d+ blob \S+\s+(\d+)\t([\s\S]+)$/.exec(line);
    if (!match) continue;
    files.push(match[2] as string);
    bytes += Number(match[1]);
  }
  return { files, bytes };
}
