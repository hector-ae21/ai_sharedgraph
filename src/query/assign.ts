import { posix } from 'node:path';
import { escapePattern } from '../core/text.js';
import type { SourceFile } from './repo.js';
import { imports } from './source.js';
import type { Definition, Language } from './types.js';

/** What is written before the name of a call. */
export type Receiver =
  | { kind: 'bare' }
  | { kind: 'construct' }
  | { kind: 'unknown'; producer?: string }
  | { kind: 'self' }
  | { kind: 'parent' }
  | { kind: 'type' | 'value'; name: string; member?: boolean };

/** A call written in a file. */
export interface CallSite {
  /** Name that is called. */
  name: string;
  /** Name as written, when the file imports it under another one. */
  written?: string;
  /** What is written before it. */
  receiver: Receiver;
  /** Path of the file. */
  file: string;
  /** The file. */
  source: SourceFile;
  /** Function that holds the call, or `null`. */
  enclosing: Definition | null;
}

/** The definition a call belongs to, `unresolved`, or `external` for code outside the project. */
export type Assignment = Definition | 'unresolved' | 'external';

const STANDARD = new Set(
  (
    'Math JSON Object Array Promise Number String Boolean console Date Reflect Map Set Symbol ' +
    'Buffer process Vec Box Arc Rc Option Result HashMap HashSet BTreeMap'
  ).split(' '),
);

const COMMON_METHODS = new Set(
  (
    'add all any apply bind call catch clear clone close collect concat contains count create ' +
    'default delete entries every execute filter find first flat from get has includes insert into ' +
    'is_empty iter join keys last len length load log map max min new next of open parse pop push ' +
    'read reduce remove replace resolve reject run save send set slice some sort split start stop ' +
    'then to_string toString trim unwrap update values write'
  ).split(' '),
);

/**
 * Decides which definition a call belongs to, from what is written before the
 * name, the imports of the file and the declared types of variables.
 *
 * @param site - The call.
 * @param candidates - Every definition with that name.
 * @param types - Parents of each type, and the names of all types.
 * @param expired - Whether to stop walking the types.
 * @returns The assignment.
 */
export function assign(
  site: CallSite,
  candidates: Definition[],
  types: TypeIndex,
  expired: () => boolean = () => false,
): Assignment {
  const { receiver, source, file, enclosing } = site;
  const language = source.language;
  const imported = imports(source.text, language);
  const methods = candidates.filter((definition) => definition.owner !== null);
  const free = candidates.filter((definition) => definition.owner === null);

  const local = site.written ?? site.name;

  if (receiver.kind === 'construct') {
    const classes = candidates.filter((definition) => definition.kind === 'class');
    return choose(classes, site.name, local, file, language, imported);
  }
  if (receiver.kind === 'bare') {
    const pool = language === 'other' ? candidates : free;
    return choose(pool, site.name, local, file, language, imported);
  }
  if (receiver.kind === 'self' || receiver.kind === 'parent') {
    const own = enclosing?.owner;
    if (own) {
      const from = receiver.kind === 'parent' ? types.parents(own) : [own];
      const found = inTypes(methods, from, types, expired);
      if (found.length) return only(found, file);
    }
    return only(methods, file);
  }
  if (receiver.kind === 'unknown') return guess(methods, site.name);

  const entry = imported.get(receiver.name);
  if (receiver.kind === 'type') {
    const name = entry?.original ?? receiver.name;
    const found = inTypes(methods, [name], types, expired);
    if (found.length) return only(found, file);
    const inModule = free.filter((definition) =>
      matchesModule(definition.file, `${entry?.module ?? ''}/${name}`, file, language),
    );
    if (inModule.length) return only(inModule, file);
    return STANDARD.has(receiver.name) ? 'external' : 'unresolved';
  }
  if (!methods.length && !entry && (language === 'rs' || language === 'php')) return 'external';
  if (entry) {
    const inModule = free.filter((definition) =>
      matchesModule(definition.file, entry.module, file, language),
    );
    if (inModule.length) return only(inModule, file);
  }
  const declared = typesOf(receiver.name, source.lines, types, imported);
  if (declared.length) {
    const found = inTypes(methods, declared, types, expired);
    return found.length ? only(found, file) : 'unresolved';
  }
  return guess(methods, site.name);
}

/** The types of a project and which ones they extend or implement. */
export class TypeIndex {
  private readonly byName = new Map<string, Set<string>>();

  /**
   * Records a type, with one of its parents when given.
   *
   * @param name - Name of the type.
   * @param parent - A type it extends or implements.
   */
  add(name: string, parent?: string): void {
    const parents = this.byName.get(name) ?? new Set<string>();
    if (parent) parents.add(parent);
    this.byName.set(name, parents);
  }

  /**
   * Whether the project has a type with this name.
   *
   * @param name - Name of the type.
   * @returns Whether it is known.
   */
  has(name: string): boolean {
    return this.byName.has(name);
  }

  /**
   * The direct parents of a type.
   *
   * @param name - Name of the type.
   * @returns Their names.
   */
  parents(name: string): string[] {
    return [...(this.byName.get(name) ?? [])];
  }
}

/** The methods of the nearest types that have any, each type visited once. */
function inTypes(
  methods: Definition[],
  names: string[],
  types: TypeIndex,
  expired: () => boolean,
): Definition[] {
  const seen = new Set(names);
  let level = new Set(names);
  while (level.size && !expired()) {
    const found = methods.filter((definition) => level.has(definition.owner as string));
    if (found.length) return found;
    const next = new Set<string>();
    for (const name of level) {
      for (const parent of types.parents(name)) {
        if (!seen.has(parent)) next.add(parent);
        seen.add(parent);
      }
    }
    level = next;
  }
  return [];
}

function only(found: Definition[], file: string): Assignment {
  if (found.length === 1) return found[0] as Definition;
  const here = found.filter((definition) => definition.file === file);
  return here.length === 1 ? (here[0] as Definition) : 'unresolved';
}

function guess(methods: Definition[], name: string): Assignment {
  return methods.length === 1 && !COMMON_METHODS.has(name)
    ? (methods[0] as Definition)
    : 'unresolved';
}

function choose(
  pool: Definition[],
  name: string,
  local: string,
  file: string,
  language: Language,
  imported: ReturnType<typeof imports>,
): Assignment {
  const here = local === name ? pool.filter((definition) => definition.file === file) : [];
  if (here.length === 1) return here[0] as Definition;
  const entry = imported.get(local);
  if (entry && language !== 'php') {
    const found = pool.filter((definition) =>
      matchesModule(definition.file, entry.module, file, language),
    );
    return found.length ? only(found, file) : 'unresolved';
  }
  return only(pool, file);
}

function matchesModule(target: string, module: string, from: string, language: Language): boolean {
  const stem = target.replace(/\.[^./]+$/, '').replace(/\/(index|mod|__init__)$/, '');
  let path = module.replace(/^\/+/, '');
  let relative = false;
  if (language === 'js') {
    relative = path.startsWith('.');
    path = path.replace(/\.(m|c)?(j|t)sx?$/, '');
    path = relative ? posix.join(posix.dirname(from), path) : path.replace(/^[@~#][^/]*\//, '');
    path = path.replace(/\/index$/, '');
  } else if (language === 'py') {
    path = path.replace(/^\.+/, '').replace(/\./g, '/');
  } else if (language === 'rs') {
    path = path.replace(/::/g, '/').replace(/^((crate|self|super)(\/|$))+/, '');
  }
  if (!path || path === '.') return false;
  if (stem === path || stem.endsWith(`/${path}`)) return true;
  return relative && stem.startsWith(`${path}/`);
}

function typesOf(
  variable: string,
  lines: string[],
  types: TypeIndex,
  imported: ReturnType<typeof imports>,
): string[] {
  const name = escapePattern(variable);
  const patterns = [
    new RegExp(`(?<![\\w$])${name}\\s*\\??:(?!:)\\s*([^=,;){]+)`),
    new RegExp(`(?<![\\w\\\\])([\\w\\\\]+)\\s+&?\\$${name}\\b`),
    new RegExp(`(?<![\\w])\\$?${name}\\s*=\\s*new\\s+([\\w\\\\]+)`),
    new RegExp(`(?<![\\w])\\$?${name}\\s*=\\s*(?:await\\s+)?&?([A-Z]\\w*)(?:::\\w+)?\\(`),
  ];
  const known = new Set<string>();
  const external = new Set<string>();
  for (const line of lines) {
    if (!line.includes(variable)) continue;
    for (const pattern of patterns) {
      const written = pattern.exec(line)?.[1];
      for (const local of written?.match(/[A-Za-z_]\w*/g) ?? []) {
        const word = imported.get(local)?.original ?? local;
        if (types.has(word)) known.add(word);
        else if (/^[A-Z][a-z]/.test(word)) external.add(word);
      }
    }
  }
  return [...(known.size ? known : external)];
}
