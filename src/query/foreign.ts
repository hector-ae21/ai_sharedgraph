import { builtinModules } from 'node:module';
import { posix } from 'node:path';
import { escapePattern } from '../core/text.js';
import { imports } from './source.js';
import type { Repository, SourceFile } from './repo.js';

const MANIFESTS = /(^|\/)(go\.mod|package\.json|composer\.json|Cargo\.toml)$/;
const MAX_MANIFESTS = 500;
const TYPE = '([A-Za-z_]\\w*(?:(?:\\.|::|\\\\)[A-Za-z_]\\w*)*)';
const RUST_STANDARD = new Set(['std', 'core', 'alloc']);

/** What is written before a call, as far as its origin matters. */
export interface Origin {
  /** Name of the variable, field, type or package before the call, when there is one. */
  name?: string;
  /** Whether that name is a member of something else, as `b` in `a.b.call()`. */
  member?: boolean;
  /**
   * The function whose result is called, as written, such as `http.FileServer`,
   * with `new ` before it when it is a construction.
   */
  producer?: string;
}

/**
 * Why a call is not on the project: what it is made on is `declared` as of a
 * foreign package, or was only `produced` by a foreign function, which says
 * nothing certain about its type.
 */
export type Foreignness = 'declared' | 'produced' | null;

type Family = 'go' | 'java' | 'js' | 'py' | 'php' | 'rs';
type Verdict = 'foreign' | 'local' | null;
type Binding = Foreignness | 'local';

interface Declared {
  modules: Set<string>;
  dependencies: Set<string>;
  prefixes: string[];
  folders: Set<string>;
  segments: Set<string>;
}

/**
 * Tells calls on what an imported package declares or returns from calls on the
 * project, from the imports of a file and the manifests of the project. When it
 * cannot tell, a call is taken to be on the project.
 */
export class Origins {
  private readonly imported = new WeakMap<SourceFile, Map<string, boolean>>();

  private constructor(private readonly declared: Declared) {}

  /**
   * Reads what the project says about its own packages and its dependencies.
   *
   * @param repository - The checkout.
   * @returns The judge of its calls.
   */
  static async read(repository: Repository): Promise<Origins> {
    const declared: Declared = {
      modules: new Set(),
      dependencies: new Set(),
      prefixes: [],
      folders: new Set(),
      segments: new Set(),
    };
    const files = repository.tracked();
    for (const file of files) {
      const parts = file.split('/');
      parts.forEach((part) => declared.segments.add(part.replace(/\.pyi?$/, '')));
      if (/\.(java|kt)$/.test(file)) declared.folders.add(posix.dirname(file));
    }
    const manifests = files.filter((file) => MANIFESTS.test(file)).slice(0, MAX_MANIFESTS);
    for (const file of manifests) {
      const text = await repository.text(file);
      if (text !== null) declare(declared, posix.basename(file), text);
    }
    return new Origins(declared);
  }

  /**
   * Whether a call is on something of a package that is not part of the project,
   * and how certain that is.
   *
   * @param file - Path of the file.
   * @param source - The file.
   * @param row - Index of the line of the call.
   * @param start - Line the enclosing function starts at, from 1.
   * @param origin - What is written before the call.
   * @param isType - Whether a name is a type of the project.
   * @returns Why it is foreign, or `null` when it is taken to be on the project.
   */
  foreignness(
    file: string,
    source: SourceFile,
    row: number,
    start: number,
    origin: Origin,
    isType: (name: string) => boolean,
  ): Foreignness {
    const family = familyOf(file);
    if (!family) return null;
    const names = this.namesOf(source, family);
    const judge = (written: string): Verdict => {
      const [head = ''] = written.split(/\.|::|\\/);
      if (family === 'rs' && RUST_STANDARD.has(head)) return 'foreign';
      const foreign = names.get(head);
      if (foreign !== undefined) return foreign ? 'foreign' : 'local';
      return isType(head) ? 'local' : null;
    };
    if (origin.producer !== undefined) {
      const written = origin.producer.replace(/^new /, '');
      if (judge(written) !== 'foreign') return null;
      const built = written !== origin.producer || constructs(written, family);
      return built ? 'declared' : 'produced';
    }
    const { name } = origin;
    if (name === undefined || isType(name)) return null;
    const { assigned, typed } = bindings(name, family);
    const classify = (line: string): Binding => {
      const value = assigned.exec(line);
      if (value) {
        const [, keyword, written = '', opening] = value;
        const verdict = judge(written);
        if (verdict !== 'foreign') return 'local';
        const built = keyword !== undefined || opening === '{' || constructs(written, family);
        return built ? 'declared' : 'produced';
      }
      const written = typed.exec(line)?.[1];
      const verdict = written === undefined ? null : judge(written);
      return verdict === 'foreign' ? 'declared' : verdict;
    };
    if (!origin.member) {
      for (let at = row; at >= start - 1 && at >= 0; at--) {
        const verdict = classify(source.lines[at] as string);
        if (verdict) return verdict === 'local' ? null : verdict;
      }
    }
    let found: Foreignness = null;
    for (const line of source.lines) {
      if (!line.includes(name)) continue;
      const verdict = classify(line);
      if (verdict === 'local') return null;
      if (verdict && found !== 'produced') found = verdict;
    }
    return found ?? (!origin.member && names.get(name) === true ? 'declared' : null);
  }

  /** For each name a file imports, whether it comes from outside the project. */
  private namesOf(source: SourceFile, family: Family): Map<string, boolean> {
    let found = this.imported.get(source);
    if (found) return found;
    found = new Map();
    if (family === 'go') {
      for (const [name, path] of goImports(source.text)) {
        found.set(name, this.outsideGo(path));
      }
    } else if (family === 'java') {
      for (const match of source.text.matchAll(/^[^\S\n]*import\s+([\w.]+)\.(\w+)\s*;/gm)) {
        const folder = (match[1] as string).replace(/\./g, '/');
        const ours = [...this.declared.folders].some(
          (other) => other === folder || other.endsWith(`/${folder}`),
        );
        found.set(match[2] as string, !ours);
      }
    } else {
      for (const [name, { original, module }] of imports(source.text, family)) {
        found.set(name, this.outside(family, module, original));
      }
    }
    this.imported.set(source, found);
    return found;
  }

  private outsideGo(path: string): boolean {
    const { modules } = this.declared;
    if (!modules.size) return false;
    return ![...modules].some((module) => path === module || path.startsWith(`${module}/`));
  }

  private outside(family: 'js' | 'py' | 'php' | 'rs', module: string, original: string): boolean {
    const { dependencies, modules, prefixes, segments } = this.declared;
    if (family === 'js') {
      if (module.startsWith('.') || module.startsWith('/')) return false;
      const parts = module.split('/');
      const name = module.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] as string);
      if (modules.has(name)) return false;
      return module.startsWith('node:') || builtinModules.includes(name) || dependencies.has(name);
    }
    if (family === 'py') {
      if (module.startsWith('.')) return false;
      return !segments.has(module.split('.')[0] as string);
    }
    if (family === 'php') {
      const full = [...module.split('/'), original].filter(Boolean).join('\\');
      return prefixes.length > 0 && !prefixes.some((prefix) => full.startsWith(prefix));
    }
    const [head = ''] = (module || original).split('::');
    if (modules.has(head)) return false;
    return RUST_STANDARD.has(head) || dependencies.has(head);
  }
}

function familyOf(file: string): Family | null {
  const extension = posix.extname(file).slice(1).toLowerCase();
  if (extension === 'go' || extension === 'java') return extension;
  if (['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte'].includes(extension)) {
    return 'js';
  }
  if (extension === 'py' || extension === 'php' || extension === 'rs') return extension;
  return null;
}

/** Whether calling something by this name builds it, where no keyword says so. */
function constructs(written: string, family: Family): boolean {
  if (family === 'py') return /(^|\.)[A-Z]\w*[a-z]\w*$/.test(written);
  return family === 'rs' && /(^|::)[A-Z]\w*::new$/.test(written);
}

/**
 * How a line says where a name comes from: the value it is given, as keyword,
 * name and opening bracket, or the type it is declared with.
 */
function bindings(name: string, family: Family): { assigned: RegExp; typed: RegExp } {
  const word = `(?<![\\w$])\\$?${escapePattern(name)}`;
  const assigned = new RegExp(
    `${word}(?:\\s*,\\s*[\\w$]+)*\\s*:?=(?!=)\\s*(?:await\\s+)?(new\\s+)?[&*]?\\\\?${TYPE}(?:<[^()<>]*>)?\\s*([({])`,
  );
  if (family === 'go') {
    const typed = `${word}(?:\\s*,\\s*\\w+)*\\s+(?:\\*|\\[\\]|\\.\\.\\.)*([a-z]\\w*\\.[A-Z]\\w*)`;
    return { assigned, typed: new RegExp(typed) };
  }
  if (family === 'java' || family === 'php') {
    const typed = `(?<![\\w$\\\\])\\??\\\\?${TYPE}(?:<[^()]*>)?(?:\\[\\])?\\s+&?${word}(?![\\w$])`;
    return { assigned, typed: new RegExp(typed) };
  }
  const typed = `${word}\\s*\\??:(?![:=])\\s*(?:&\\s*(?:'\\w+\\s+)?(?:mut\\s+)?)?(?:dyn\\s+|impl\\s+)?${TYPE}(?![\\w.:]|\\s*\\()`;
  return { assigned, typed: new RegExp(typed) };
}

/** The local name and the path of every package a Go file imports. */
function goImports(text: string): [string, string][] {
  const found: [string, string][] = [];
  let block = false;
  for (const line of text.split('\n')) {
    const single = /^\s*import\s+(?:([\w.]+)\s+)?"([^"]+)"/.exec(line);
    const inside = block ? /^\s*(?:([\w.]+)\s+)?"([^"]+)"/.exec(line) : null;
    const match = single ?? inside;
    if (match) {
      const path = match[2] as string;
      const parts = path.split('/').filter((part) => !/^v\d+$/.test(part));
      const name = match[1] ?? (parts.at(-1) ?? '').replace(/\.v\d+$/, '');
      found.push([name, path]);
    }
    if (/^\s*import\s*\(/.test(line)) block = true;
    else if (block && line.trim().startsWith(')')) block = false;
    else if (/^(func|type|var|const)\b/.test(line)) break;
  }
  return found;
}

/** Adds what one manifest says. A manifest that cannot be understood says nothing. */
function declare(declared: Declared, name: string, text: string): void {
  if (name === 'go.mod') {
    const module = /^module\s+"?([^\s"]+)/m.exec(text)?.[1];
    if (module) declared.modules.add(module);
    return;
  }
  if (name === 'Cargo.toml') {
    let section = '';
    for (const line of text.split('\n')) {
      const header = /^\s*\[+([^\]]+)\]+/.exec(line)?.[1];
      if (header !== undefined) section = header.trim();
      const key = /^\s*([\w-]+)\s*(?:\.\w+\s*)?=\s*(.*)$/.exec(line);
      const nested = /dependencies\.([\w-]+)$/.exec(section)?.[1];
      if (nested) declared.dependencies.add(nested.replace(/-/g, '_'));
      else if (header === undefined && key && /dependencies$/.test(section)) {
        declared.dependencies.add((key[1] as string).replace(/-/g, '_'));
      } else if (key && (section === 'package' || section === 'lib') && key[1] === 'name') {
        declared.modules.add((key[2] as string).replace(/["'\s]/g, '').replace(/-/g, '_'));
      }
    }
    return;
  }
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return;
  }
  const keys = (value: unknown): string[] =>
    typeof value === 'object' && value !== null ? Object.keys(value) : [];
  if (name === 'composer.json') {
    for (const section of ['autoload', 'autoload-dev']) {
      const autoload = manifest[section] as Record<string, unknown> | undefined;
      declared.prefixes.push(...keys(autoload?.['psr-4']), ...keys(autoload?.['psr-0']));
    }
    return;
  }
  if (typeof manifest['name'] === 'string') declared.modules.add(manifest['name']);
  for (const section of ['dependencies', 'devDependencies', 'peerDependencies']) {
    for (const dependency of keys(manifest[section])) declared.dependencies.add(dependency);
  }
}
