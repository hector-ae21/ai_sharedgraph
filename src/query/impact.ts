import { clean } from '../core/text.js';
import type {
  CrossLink,
  GroupImpact,
  GroupMember,
  ImpactAnswer,
  QueryContext,
} from '../types/index.js';
import { walkCallers } from './calls.js';
import { crossLinks } from './links.js';
import type { Exported } from './links.js';
import type { Repository } from './repo.js';
import { graphDefinitions } from './symbols.js';
import type { CallResult } from './types.js';

/** Options of {@link impact}. */
export interface ImpactOptions {
  /** Levels of callers to follow. */
  depth: number;
  /** Largest number of entries in each list. */
  limit: number;
  /** Folder of the project the callers have to be in. */
  within?: string;
  /** The other projects of a group. */
  group?: { name: string; members: GroupMember[] };
}

/**
 * Who is affected by changing a function or a type: its callers by distance,
 * those in tests apart, and what the graphs of a group say about other projects.
 *
 * @param context - The graph and the project.
 * @param query - As for `callers`.
 * @param options - Depth, bounds and group.
 * @param opened - The checkout, when it is already being read.
 * @returns The answer.
 */
export async function impact(
  context: QueryContext,
  query: string,
  options: ImpactOptions,
  opened?: Promise<Repository>,
): Promise<ImpactAnswer> {
  const { depth, limit, within, group } = options;
  const { answer, tests } = await walkCallers(
    context,
    query,
    { depth, ...(within ? { within } : {}) },
    opened,
  );
  const production = answer.results.filter((result) => !tests.has(result));
  const tested = answer.results.filter((result) => tests.has(result));
  return {
    kind: 'impact',
    query: answer.query,
    ...(answer.within ? { within: answer.within } : {}),
    graph: answer.graph,
    found: answer.found,
    targets: answer.targets,
    depth,
    callers: production.slice(0, limit),
    tests: tested.slice(0, limit),
    unresolved: answer.unresolved.slice(0, limit),
    omitted: {
      targets: answer.omitted.targets,
      callers: Math.max(production.length - limit, 0),
      tests: Math.max(tested.length - limit, 0),
      unresolved: Math.max(answer.unresolved.length - limit, 0),
      files: answer.omitted.files,
    },
    truncated: answer.truncated,
    ...(group && answer.found
      ? { group: across(context, answer.targets, production, group, options) }
      : {}),
  };
}

function across(
  context: QueryContext,
  targets: ImpactAnswer['targets'],
  callers: CallResult[],
  group: NonNullable<ImpactOptions['group']>,
  { depth, limit }: ImpactOptions,
): GroupImpact {
  const names = graphDefinitions(context.graph).map((definition) => definition.name);
  const repeated = (name: string): boolean => names.indexOf(name) !== names.lastIndexOf(name);
  const symbols: Exported[] = [
    ...targets.map((target) => ({ ...target, depth: 0 })),
    ...callers.filter((caller) => caller.name !== '(top level)' && caller.depth < depth),
  ].map((symbol) => ({ ...symbol, repeated: repeated(symbol.name) }));
  const packages = context.meta.packages ?? [];
  const proven: CrossLink[] = [];
  const nameOnly: CrossLink[] = [];
  const projects = group.members.map((member) => {
    if (!('graph' in member)) return { ...member, imports: [], importsOmitted: 0 };
    const found = crossLinks(member, symbols, packages, depth);
    proven.push(...found.proven);
    nameOnly.push(...found.nameOnly);
    return {
      project: member.project,
      commit: clean(member.meta.commit),
      imports: found.imports.slice(0, limit),
      importsOmitted: Math.max(found.imports.length - limit, 0),
    };
  });
  const order = (a: CrossLink, b: CrossLink): number =>
    Number(a.test) - Number(b.test) ||
    (a.depth ?? 0) - (b.depth ?? 0) ||
    a.project.localeCompare(b.project) ||
    a.file.localeCompare(b.file) ||
    a.line - b.line;
  return {
    name: clean(group.name),
    projects,
    proven: proven.sort(order).slice(0, limit),
    nameOnly: nameOnly.sort(order).slice(0, limit),
    omitted: {
      proven: Math.max(proven.length - limit, 0),
      nameOnly: Math.max(nameOnly.length - limit, 0),
    },
    packagesKnown: packages.length > 0,
  };
}
