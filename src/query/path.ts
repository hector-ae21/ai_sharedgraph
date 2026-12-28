import { clean } from '../core/text.js';
import type { QueryContext } from '../types/index.js';
import type { Repository } from './repo.js';
import { Search, toRef } from './search.js';
import type { Link } from './search.js';
import type { Definition, PathAnswer, PathStep } from './types.js';

const MAX_VISITED = 3_000;

/**
 * The shortest chain of calls from one function to another. Calls that cannot
 * be assigned to a definition are not followed, and neither are functions outside
 * `within`, when it is given.
 *
 * @param context - The graph and the project.
 * @param from - Start, written as for `callers`.
 * @param to - End, written the same way.
 * @param within - Folder of the project every step has to be in.
 * @returns The path, or why there is none.
 */
export async function callPath(
  context: QueryContext,
  from: string,
  to: string,
  opened?: Promise<Repository>,
  within?: string,
): Promise<PathAnswer> {
  const search = await Search.create(context, false, opened, within);
  const starts = search.find(from);
  const ends = search.find(to);
  const missing = [...(starts.length ? [] : [clean(from)]), ...(ends.length ? [] : [clean(to)])];
  const inside = (definition: Definition): boolean => search.inside(definition.file);
  const steps = missing.length
    ? []
    : await walk(search, starts.filter(inside), ends.filter(inside));
  return {
    kind: 'path',
    from: clean(from),
    to: clean(to),
    ...(within ? { within: clean(within) } : {}),
    graph: search.state(),
    found: steps.length > 0,
    missing,
    steps,
    truncated: search.truncated,
  };
}

async function walk(search: Search, starts: Definition[], ends: Definition[]): Promise<PathStep[]> {
  const wanted = new Set(ends.map((definition) => definition.key));
  const reached = new Map<string, Link | null>(starts.map((start) => [start.key, null]));
  const queue = [...starts];
  let goal = starts.find((start) => wanted.has(start.key));
  for (let next = 0; !goal && next < queue.length && !search.expired(); next++) {
    if (next >= MAX_VISITED) {
      search.truncated = true;
      break;
    }
    const { links } = await search.calledBy(queue[next] as Definition);
    for (const link of links) {
      if (reached.has(link.to.key)) continue;
      reached.set(link.to.key, link);
      queue.push(link.to);
      if (wanted.has(link.to.key)) {
        goal = link.to;
        break;
      }
    }
  }
  const steps: PathStep[] = [];
  for (let current = goal; current;) {
    const link: Link | null = reached.get(current.key) ?? null;
    const at = link ? { file: clean(link.at.file), line: link.at.line } : null;
    steps.unshift({ ...toRef(current, current), at });
    current = link?.from ?? undefined;
  }
  return steps;
}
