import { DEFAULT_MAX_BRANCHES } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { clean, escapePattern, plural, redact } from '../core/text.js';
import type { BranchPlan, BranchSelection, ProjectEntry, StoreConfig } from '../types/index.js';

/**
 * Whether a branch matches a name or a pattern, where `*` stands for any
 * characters, `/` included.
 *
 * @param branch - The branch.
 * @param patterns - Names and patterns.
 * @returns Whether one of them matches it.
 */
export function matches(branch: string, patterns: string[]): boolean {
  return patterns.some((pattern) =>
    new RegExp(`^${pattern.split('*').map(escapePattern).join('.*')}$`).test(branch),
  );
}

/**
 * Which branches of a project the store selects besides its main one.
 *
 * @param config - The store configuration.
 * @param entry - The entry of the project.
 * @returns The selection, or `undefined` for the main branch alone.
 */
export function selectionOf(config: StoreConfig, entry: ProjectEntry): BranchSelection | undefined {
  return entry.branches ?? config.branches;
}

/**
 * Whether the store keeps a graph of a branch of a project.
 *
 * @param config - The store configuration.
 * @param entry - The entry of the project.
 * @param branch - The branch.
 * @param ask - Asks the host for the protected branches.
 * @returns Whether it is the main one or is selected.
 * @throws {@link SharedgraphError} when the host cannot be asked.
 */
export async function isSelected(
  config: StoreConfig,
  entry: ProjectEntry,
  branch: string,
  ask: () => Promise<string[]>,
): Promise<boolean> {
  if (branch === entry.branch) return true;
  const selection = selectionOf(config, entry);
  if (selection === 'protected') return (await ask()).includes(branch);
  return selection !== undefined && matches(branch, selection);
}

/**
 * The branches of a project that have a graph, out of those its repository has.
 * The main branch is one whenever it exists. Above the limit of branches, the
 * main one and the most recently committed are taken.
 *
 * @param config - The store configuration.
 * @param entry - The entry of the project.
 * @param heads - Every branch of the repository, with its commit.
 * @param ask - `protected` asks the host for its protected branches and `dates`
 * gives the commit time of the tip of each branch.
 * @returns The plan. `complete` is `false` when the branches could not be read in
 * full, and then no graph may be removed.
 */
export async function planBranches(
  config: StoreConfig,
  entry: ProjectEntry,
  heads: Map<string, string>,
  ask: {
    protected: () => Promise<string[]>;
    dates: (branches: string[]) => Promise<Map<string, number>>;
  },
): Promise<BranchPlan> {
  const warnings: string[] = [];
  const main = entry.branch;
  const selection = selectionOf(config, entry);
  let complete = heads.size > 0;
  let chosen: string[] = [];
  if (selection === 'protected') {
    try {
      const names = await ask.protected();
      chosen = names.filter((name) => heads.has(name));
      if (!names.length) {
        complete = false;
        warnings.push('The host names no protected branch, so no graph is removed.');
      }
    } catch (error) {
      complete = false;
      const reason = error instanceof SharedgraphError ? `${error.message} ${error.hint}` : '';
      warnings.push(
        `The protected branches could not be read, so no graph is removed. ${redact(clean(reason))}`.trim(),
      );
    }
  } else if (selection) {
    chosen = [...heads.keys()].filter((name) => matches(name, selection));
  }
  if (!heads.has(main)) warnings.push(`The repository has no branch ${clean(main)} any more.`);
  let others = [...new Set(chosen)].filter((name) => name !== main).sort();
  const limit = entry.maxBranches ?? config.maxBranches ?? DEFAULT_MAX_BRANCHES;
  if (others.length + 1 > limit) {
    const total = others.length + 1;
    try {
      const dates = await ask.dates(others);
      others.sort((a, b) => (dates.get(b) ?? 0) - (dates.get(a) ?? 0));
    } catch {
      complete = false;
    }
    others = others.slice(0, limit - 1);
    warnings.push(
      `${plural(total, 'branch', 'branches')} are selected and the limit is ${limit}: the main one and the most recently committed are taken.`,
    );
  }
  return { branches: [...(heads.has(main) ? [main] : []), ...others], complete, warnings };
}
