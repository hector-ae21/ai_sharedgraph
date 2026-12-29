import { ignoreCurrentFolderPrograms, runDetached } from '../core/exec.js';
import { selfCommand } from '../core/self.js';

/**
 * Updates the copy of a project graph in a process of its own, which outlives
 * this one.
 *
 * @param root - Root of the project.
 */
export function refreshInBackground(root: string): void {
  pull([root]);
}

/**
 * Updates the copies of every project below a folder, in the same way.
 *
 * @param folder - The folder.
 */
export function refreshBelowInBackground(folder: string): void {
  pull(['--under', folder]);
}

function pull(args: string[]): void {
  const { command, prefix } = selfCommand();
  ignoreCurrentFolderPrograms();
  runDetached(command, [...prefix, 'pull', ...args]);
}
