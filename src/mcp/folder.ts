import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SharedgraphError } from '../core/errors.js';
import { currentProject } from '../core/project.js';

/** The local folders among the roots a client sent. */
function folders(roots: unknown): string[] {
  if (!Array.isArray(roots)) return [];
  return roots.flatMap((root: unknown) => {
    try {
      return [fileURLToPath(String((root as { uri?: unknown } | null)?.uri))];
    } catch {
      return [];
    }
  });
}

/**
 * The folder a tool call asks about: its `cwd` argument, otherwise the root of
 * the client that is a project, otherwise the folder of the server.
 *
 * @param given - The `cwd` argument.
 * @param roots - Asks the client for its roots; `null` when it has none to give.
 * @param base - Folder of the server.
 * @returns The folder.
 * @throws `project.unknown` when several roots are projects.
 */
export async function projectFolder(
  given: unknown,
  roots: () => Promise<unknown>,
  base: string,
): Promise<string> {
  if (typeof given === 'string') return resolve(base, given);
  const found = folders(await roots());
  if (found.length < 2) return found[0] ?? base;
  const projects = [];
  for (const folder of found.slice(0, 20)) {
    if (await currentProject(folder)) projects.push(folder);
  }
  if (projects.length > 1) {
    throw new SharedgraphError('project.unknown', 'Several roots of the client are projects.', {
      hint: 'Pass cwd with the folder of the project.',
    });
  }
  return projects[0] ?? (found[0] as string);
}
