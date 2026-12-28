import { SharedgraphError } from '../core/errors.js';
import { git } from '../core/exec.js';

/**
 * Refuses a commit whose files are not all in the repository, as in a partial
 * clone. Nothing is fetched.
 *
 * @param root - Working tree of the repository.
 * @param ref - Commit, branch or tag.
 * @throws {@link SharedgraphError} `git.failed`.
 */
export async function assertComplete(root: string, ref: string): Promise<void> {
  const objects = await git(
    ['rev-list', '--objects', '--missing=print', '--no-walk', '--end-of-options', ref],
    { cwd: root },
  );
  if (!/^\?/m.test(objects)) return;
  throw new SharedgraphError('git.failed', 'The clone does not hold every file of the commit.', {
    hint: 'Fetch them with git fetch --refetch --no-filter origin, or use a full clone.',
  });
}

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
  await assertComplete(root, ref);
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
