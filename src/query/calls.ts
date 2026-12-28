import { clean } from '../core/text.js';
import type { CallOptions, QueryContext } from '../types/index.js';
import type { Repository } from './repo.js';
import { Search, toRef } from './search.js';
import type { Link, Loose } from './search.js';
import { isTestPath } from './source.js';
import type { CallAnswer, CallResult, Definition, UnresolvedCall } from './types.js';

const DEEP_LEVELS = 6;
const MAX_TARGETS = 20;
const MAX_EXPANDED = 400;

interface Pending {
  definition: Definition;
  target: number;
}

/**
 * Who calls a function, or who constructs a type.
 *
 * @param context - The graph and the project.
 * @param query - `name`, `name@file`, `Type::method`, `new Type` and the like.
 * @param options - Depth, tests and number of results.
 * @param opened - The checkout, when it is already being read.
 * @returns The callers, and the calls that could not be assigned.
 */
export function callers(
  context: QueryContext,
  query: string,
  options: CallOptions,
  opened?: Promise<Repository>,
): Promise<CallAnswer> {
  return answer('callers', context, query, options, opened);
}

/**
 * What a function calls.
 *
 * @param context - The graph and the project.
 * @param query - As for {@link callers}.
 * @param options - Depth, tests and number of results.
 * @returns The callees, and the calls that could not be assigned.
 */
export function calls(
  context: QueryContext,
  query: string,
  options: CallOptions,
  opened?: Promise<Repository>,
): Promise<CallAnswer> {
  return answer('calls', context, query, options, opened);
}

/**
 * Every caller up to a depth, with those in tests told apart. Definitions in
 * tests are only asked about when no other one matches.
 *
 * @param context - The graph and the project.
 * @param query - As for {@link callers}.
 * @param options - Depth and folder.
 * @param opened - The checkout, when it is already being read.
 * @returns The answer with nothing cut from its lists, and the results in tests.
 */
export async function walkCallers(
  context: QueryContext,
  query: string,
  options: { depth: number; within?: string },
  opened?: Promise<Repository>,
): Promise<{ answer: CallAnswer; tests: Set<CallResult> }> {
  const tests = new Set<CallResult>();
  const all = { ...options, deep: true, tests: true, limit: Number.MAX_SAFE_INTEGER };
  return { answer: await answer('callers', context, query, all, opened, tests), tests };
}

async function answer(
  kind: 'callers' | 'calls',
  context: QueryContext,
  query: string,
  options: CallOptions,
  opened?: Promise<Repository>,
  inTests?: Set<CallResult>,
): Promise<CallAnswer> {
  const search = await Search.create(context, options.tests, opened, options.within);
  let matches = search.find(query);
  if (inTests) {
    const outside = matches.filter((definition) => !isTestPath(definition.file));
    if (outside.length) matches = outside;
  }
  const targets = matches.slice(0, MAX_TARGETS);
  const results: CallResult[] = [];
  const unresolved = new Map<string, UnresolvedCall>();
  const seen = new Set(targets.map((definition, target) => `${target}\0${definition.key}`));
  let frontier: Pending[] = targets.map((definition, target) => ({ definition, target }));
  let expanded = 0;

  const take = (link: Link, target: number, depth: number, via: string | null): Pending | null => {
    const found = kind === 'callers' ? link.from : link.to;
    const key = `${target}\0${found?.key ?? `top\0${link.at.file}`}`;
    if (seen.has(key)) return null;
    seen.add(key);
    results.push({
      target,
      ...toRef(found, link.at),
      at: { file: clean(link.at.file), line: link.at.line },
      depth,
      via,
      source: link.source,
    });
    return found ? { definition: found, target } : null;
  };
  const note = (loose: Loose): void => {
    const { file, line, callee } = loose;
    unresolved.set(`${file}\0${line}\0${callee}`, {
      callee: clean(callee),
      name: toRef(loose.from, loose).name,
      file: clean(file),
      line,
    });
  };

  const levels = options.depth ?? (options.deep ? DEEP_LEVELS : 1);
  if (kind === 'callers' && options.deep) search.prepareWalk();
  for (let depth = 1; depth <= levels && frontier.length && !search.expired(); depth++) {
    const next: Pending[] = [];
    const room = Math.max(MAX_EXPANDED - expanded, 0);
    if (frontier.length > room) search.truncated = true;
    const level = frontier.slice(0, room);
    expanded += level.length;
    if (kind === 'callers') {
      const step = await search.callersOf(level.map((pending) => pending.definition));
      step.loose.forEach(note);
      for (const link of step.links) {
        for (const pending of level) {
          if (pending.definition.key !== link.to.key) continue;
          const via = depth > 1 ? clean(link.to.name) : null;
          const found = take(link, pending.target, depth, via);
          if (found) next.push(found);
        }
      }
    } else {
      for (const pending of level) {
        if (search.expired()) break;
        const step = await search.calledBy(pending.definition);
        step.loose.forEach(note);
        for (const link of step.links) {
          const via = depth > 1 ? clean(pending.definition.name) : null;
          const found = take(link, pending.target, depth, via);
          if (found) next.push(found);
        }
      }
    }
    frontier = next;
  }

  results.sort(
    (a, b) =>
      a.target - b.target ||
      a.depth - b.depth ||
      a.at.file.localeCompare(b.at.file) ||
      a.at.line - b.at.line,
  );
  if (inTests) {
    for (const result of results) {
      if (await search.isTest(result.at.file, result.at.line)) inTests.add(result);
    }
  }
  const loose = [...unresolved.values()].sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line,
  );
  return {
    kind,
    query: clean(query),
    ...(options.within ? { within: clean(options.within) } : {}),
    graph: search.state(),
    found: matches.length > 0,
    targets: targets.map((definition) => toRef(definition, definition)),
    results: results.slice(0, options.limit),
    unresolved: loose.slice(0, options.limit),
    omitted: {
      targets: matches.length - targets.length,
      results: Math.max(results.length - options.limit, 0),
      unresolved: Math.max(loose.length - options.limit, 0),
      files: search.skippedFiles,
    },
    truncated: search.truncated,
    testsLeftOut: !options.tests,
  };
}
