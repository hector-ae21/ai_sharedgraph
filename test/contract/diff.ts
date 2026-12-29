/** A part of the stored surface. */
export type Surface = null | boolean | number | string | Surface[] | { [key: string]: Surface };

/** One difference between the stored surface and the current one. */
export interface Change {
  /** Where it is, as keys from the root. */
  path: string;
  /** What happened. */
  what: string;
  /** The version step the change needs. */
  step: 'major' | 'minor';
}

/** Parts of the surface that describe what a caller or a file has to provide. */
const INPUTS = /^(?:files|schemas|mcp)\b/;

function isObject(value: Surface | undefined): value is { [key: string]: Surface } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function shown(value: Surface | undefined): string {
  const text = JSON.stringify(value) ?? 'nothing';
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

/**
 * The differences of two surfaces. Something removed or changed needs a major
 * version and something added a minor one, except that what a caller or a file
 * has to provide from now on needs a major version too. Lists are read as sets.
 *
 * @param before - The stored surface.
 * @param after - The current surface.
 * @param path - Keys leading to both.
 * @returns The differences, none when they are the same.
 */
export function differences(before: Surface, after: Surface, path: string[] = []): Change[] {
  const at = path.join(' > ');
  const name = path.at(-1) ?? '';
  const input = INPUTS.test(path[0] ?? '');
  if (Array.isArray(before) && Array.isArray(after)) {
    const [old, now] = [before, after].map((list) => list.map((item) => JSON.stringify(item)));
    const required = name === 'required';
    return [
      ...(old as string[])
        .filter((item) => !(now as string[]).includes(item))
        .map((item): Change => {
          return { path: at, what: `removed ${item}`, step: required ? 'minor' : 'major' };
        }),
      ...(now as string[])
        .filter((item) => !(old as string[]).includes(item))
        .map((item): Change => {
          return { path: at, what: `added ${item}`, step: required ? 'major' : 'minor' };
        }),
    ];
  }
  if (isObject(before) && isObject(after)) {
    return Object.keys({ ...before, ...after }).flatMap((key): Change[] => {
      const where = [...path, key].join(' > ');
      if (!Object.hasOwn(after, key)) {
        return [{ path: where, what: `removed ${shown(before[key])}`, step: 'major' }];
      }
      if (!Object.hasOwn(before, key)) {
        const demanded = input && name === 'keys' && !key.endsWith('?');
        const step = demanded ? 'major' : 'minor';
        return [{ path: where, what: `added ${shown(after[key])}`, step }];
      }
      return differences(before[key] as Surface, after[key] as Surface, [...path, key]);
    });
  }
  if (before === after) return [];
  if (typeof before === 'number' && typeof after === 'number') {
    const wider = (name === 'most' && after > before) || (name === 'least' && after < before);
    if (wider) return [{ path: at, what: `${before} became ${after}`, step: 'minor' }];
  }
  return [{ path: at, what: `${shown(before)} became ${shown(after)}`, step: 'major' }];
}

/**
 * What a failed comparison tells: each change and the version step it needs.
 *
 * @param changes - The differences.
 * @returns The message.
 */
export function explain(changes: Change[]): string {
  const step = changes.some((change) => change.step === 'major') ? 'major' : 'minor';
  return [
    `The public contract changed, which needs a ${step} version (docs/en/reference/compatibility.md):`,
    ...changes.map((change) => `  [${change.step}] ${change.path}: ${change.what}`),
    'If it is intended, run `npm run contract:update`, review the diff of',
    'test/contract/contract.json and describe the change in CHANGELOG.md.',
  ].join('\n');
}
