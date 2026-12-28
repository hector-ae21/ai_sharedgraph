import { clean } from '../core/text.js';
import type { GraphEdge, QueryContext } from '../types/index.js';
import { TypeIndex, assign } from './assign.js';
import { Origins } from './foreign.js';
import type { Foreignness } from './foreign.js';
import type { CallSite, Receiver } from './assign.js';
import { Repository } from './repo.js';
import type { SourceFile } from './repo.js';
import {
  blockEnd,
  imports,
  isDeclaration,
  isTestPath,
  languageOf,
  textDefinitions,
} from './source.js';
import { graphDefinitions, matchDefinitions, parseQuery } from './symbols.js';
import type { Definition, GraphState, Location, SymbolRef } from './types.js';

const TIME_BUDGET_MS = 8_000;
const MAX_FILES = 1_500;
const CONTEXT = 500;
const CALL_RELATIONS = new Set(['calls', 'indirect_call']);
const PARENT_RELATIONS = new Set(['inherits', 'extends', 'implements']);
const IDENTIFIER = /(?<![\w$])[A-Za-z_$][\w$]*/g;

/** One call between two functions. */
export interface Link {
  /** The calling function, or `null` for code outside every function. */
  from: Definition | null;
  /** The called definition. */
  to: Definition;
  /** Where the call is written. */
  at: Location;
  /** Who found it. */
  source: 'graph' | 'text' | 'both';
}

/** A call that was not assigned to a definition. */
export interface Loose extends Location {
  /** Name that is called. */
  callee: string;
  /** Function that holds the call, or `null`. */
  from: Definition | null;
}

/** Calls found by one step of a search. */
export interface Step {
  /** Assigned calls. */
  links: Link[];
  /** Calls that could not be assigned. */
  loose: Loose[];
}

/** The graph and the text of one project, searched together within a time budget. */
export class Search {
  /** Whether the time or size budget stopped a search. */
  truncated = false;
  /** Files that mention a name and were not read. */
  skippedFiles = 0;

  private readonly byName = new Map<string, Definition[]>();
  private readonly byKey = new Map<string, Definition>();
  private readonly graphByFile = new Map<string, Definition[]>();
  private readonly textByFile = new Map<string, Definition[]>();
  private readonly into = new Map<string, GraphEdge[]>();
  private readonly outOf = new Map<string, GraphEdge[]>();
  private readonly graphSites = new Set<string>();
  private readonly aliases = new Map<string, string>();
  private readonly types = new TypeIndex();
  private readonly aliasesByFile = new Map<SourceFile, Map<string, string>>();
  private readonly deadline = Date.now() + TIME_BUDGET_MS;

  private constructor(
    private readonly context: QueryContext,
    private readonly repository: Repository,
    private readonly origins: Origins,
    private readonly tests: boolean,
    private readonly within: string | undefined,
  ) {}

  /**
   * Indexes the graph. Files changed since its commit are indexed from their text.
   *
   * @param context - The graph and the project.
   * @param tests - Whether tests count.
   * @returns The search.
   */
  static async create(
    context: QueryContext,
    tests: boolean,
    opened?: Promise<Repository>,
    within?: string,
  ): Promise<Search> {
    const repository = await (opened ?? Repository.open(context.project.root, context.meta.commit));
    const origins = await Origins.read(repository);
    const search = new Search(context, repository, origins, tests, within);
    await search.index();
    return search;
  }

  /**
   * How the graph relates to the checkout.
   *
   * @returns The commit of the graph, how far behind it is and how many files changed.
   */
  state(): GraphState {
    const { behind, changed } = this.repository.drift;
    return {
      commit: clean(this.context.meta.commit),
      behind,
      changedFiles: [...changed].filter((file) => languageOf(file) !== null).length,
    };
  }

  /**
   * The definitions a query names.
   *
   * @param query - The query as written.
   * @returns The matching definitions.
   */
  find(query: string): Definition[] {
    const parsed = parseQuery(query);
    const named = this.byName.get(parsed.name.toLowerCase()) ?? [];
    return matchDefinitions(named, parsed);
  }

  /**
   * Gets ready for a walk up of several levels, which searches the text once
   * for each.
   */
  prepareWalk(): void {
    this.repository.readAhead();
  }

  /**
   * The calls that reach any of some definitions.
   *
   * @param targets - The definitions.
   * @returns Calls from the graph and from the text.
   */
  async callersOf(targets: Definition[]): Promise<Step> {
    const wanted = new Set(targets.map((target) => target.key));
    const links = new Map<string, Link>();
    const loose: Loose[] = [];
    for (const target of targets) {
      for (const edge of this.into.get(target.key) ?? []) {
        const link = await this.graphLink(edge, target);
        if (!link) continue;
        const { file, line } = link.at;
        if (!this.inside(file)) continue;
        const foreign = await this.foreignAt(file, line, target);
        if (!foreign) keep(links, link);
        else if (foreign === 'produced') {
          loose.push({ callee: target.name, from: link.from, file, line });
        }
      }
    }
    const names = [...new Set(targets.map((target) => target.name))];
    let files = (await this.repository.search(names)).filter(
      (file) => this.inside(file) && (this.tests || !isTestPath(file)),
    );
    if (files.length > MAX_FILES) {
      this.skippedFiles += files.length - MAX_FILES;
      this.truncated = true;
      files = files.slice(0, MAX_FILES);
    }
    const lowered = new Set(names.map((name) => name.toLowerCase()));
    for (const [position, file] of files.entries()) {
      if (this.expired()) {
        this.skippedFiles += files.length - position;
        break;
      }
      const source = await this.repository.read(file);
      if (!source) continue;
      for (let row = 0; row < source.lines.length; row++) {
        for (const call of this.callsOnLine(source, row, lowered)) {
          if (this.graphSites.has(site(file, row + 1, call.name))) continue;
          const from = await this.enclosing(file, row + 1);
          const foreign = this.foreign(file, source, row, from, call.receiver);
          if (foreign === 'declared') continue;
          const to = this.resolve({ ...call, file, source, enclosing: from });
          if (to === 'external') continue;
          if (foreign || to === 'unresolved') {
            loose.push({ callee: call.name, from, file, line: row + 1 });
          } else if (wanted.has(to.key)) {
            keep(links, { from, to, at: { file, line: row + 1 }, source: 'text' });
          }
        }
      }
    }
    return { links: [...links.values()], loose };
  }

  /**
   * The calls a definition makes.
   *
   * @param from - The definition.
   * @returns Calls from the graph and from the text of its body.
   */
  async calledBy(from: Definition): Promise<Step> {
    const links = new Map<string, Link>();
    const loose: Loose[] = [];
    for (const edge of this.outOf.get(from.key) ?? []) {
      const to = this.byKey.get(this.aliases.get(edge.target) ?? edge.target);
      if (!to || !this.inside(to.file) || this.changedSource(edge)) continue;
      const file = String(edge.source_file ?? from.file).replace(/\\/g, '/');
      if (!this.repository.has(file)) continue;
      const line = lineOf(edge) || from.line;
      const foreign = await this.foreignAt(file, line, to);
      if (!foreign) keep(links, { from, to, at: { file, line }, source: 'graph' });
      else if (foreign === 'produced') loose.push({ callee: to.name, from, file, line });
    }
    const source = await this.repository.read(from.file);
    if (!source || from.kind !== 'function') return { links: [...links.values()], loose };
    const end = blockEnd(source.lines, from.line);
    for (let row = from.line - 1; row < end; row++) {
      const calls = this.callsOnLine(source, row, null);
      if (!calls.length) continue;
      const holder = await this.enclosing(from.file, row + 1);
      if (holder?.key !== from.key) continue;
      for (const call of calls) {
        const foreign = this.foreign(from.file, source, row, from, call.receiver);
        if (foreign === 'declared') continue;
        const to = this.resolve({ ...call, file: from.file, source, enclosing: from });
        if (to === 'external' || (to !== 'unresolved' && !this.inside(to.file))) continue;
        const at = { file: from.file, line: row + 1 };
        if (foreign || to === 'unresolved') {
          if (!this.graphSites.has(site(from.file, row + 1, call.name))) {
            loose.push({ callee: call.name, from, ...at });
          }
        } else if (!this.graphSites.has(site(from.file, row + 1, call.name))) {
          keep(links, { from, to, at, source: 'text' });
        } else {
          const known = links.get(linkKey(from, to));
          if (known) known.source = 'both';
        }
      }
    }
    return { links: [...links.values()], loose };
  }

  /**
   * Whether a file is in the folder the search is limited to.
   *
   * @param file - Path relative to the project root, with `/`.
   * @returns Always `true` without such a folder.
   */
  inside(file: string): boolean {
    return !this.within || file.startsWith(`${this.within}/`);
  }

  /**
   * Whether a line belongs to the tests of the project.
   *
   * @param file - Path relative to the project root, with `/`.
   * @param line - Line, starting at 1.
   * @returns Whether the file is a test or the line is compiled only for tests.
   */
  async isTest(file: string, line: number): Promise<boolean> {
    if (isTestPath(file)) return true;
    const source = await this.repository.read(file);
    return source !== null && inRanges(source, line);
  }

  /**
   * Whether the time budget is spent. Once it is, the search counts as truncated.
   *
   * @returns Whether to stop.
   */
  expired(): boolean {
    if (Date.now() <= this.deadline) return false;
    this.truncated = true;
    return true;
  }

  private async index(): Promise<void> {
    const { graph } = this.context;
    const { changed } = this.repository.drift;
    const nodes = graphDefinitions(graph);
    const labels = new Map(graph.nodes.map((node) => [node.id, clean(node.label)]));
    for (const node of nodes) {
      if (node.kind === 'class') this.types.add(node.name);
      if (node.owner) this.types.add(node.owner);
      if (!changed.has(node.file) && this.repository.has(node.file))
        this.add(node, this.graphByFile);
    }
    for (const file of changed) {
      if (!languageOf(file)) continue;
      if (this.expired()) break;
      const source = await this.repository.read(file);
      if (!source) continue;
      for (const found of textDefinitions(source.lines, source.language)) {
        const { name, owner, line, kind } = found;
        if (kind === 'class') {
          this.types.add(name);
          for (const parent of found.parents) this.types.add(name, parent);
        }
        this.add({ key: `${file}#${line}`, name, owner, file, line, kind }, this.textByFile);
      }
    }
    for (const node of nodes) {
      if (!changed.has(node.file)) continue;
      const moved = (this.textByFile.get(node.file) ?? []).find(
        (other) =>
          other.name === node.name && other.kind === node.kind && other.owner === node.owner,
      );
      if (moved) this.aliases.set(node.key, moved.key);
    }
    for (const edge of graph.edges) {
      if (PARENT_RELATIONS.has(edge.relation)) {
        const child = labels.get(edge.source);
        const parent = labels.get(edge.target);
        if (child && parent) this.types.add(child, parent);
      }
      if (!CALL_RELATIONS.has(edge.relation)) continue;
      const target = this.aliases.get(edge.target) ?? edge.target;
      push(this.into, target, edge);
      push(this.outOf, this.aliases.get(edge.source) ?? edge.source, edge);
      const name = this.byKey.get(target)?.name;
      if (!name || this.changedSource(edge)) continue;
      const file = String(edge.source_file ?? '').replace(/\\/g, '/');
      for (const line of allLines(edge)) this.graphSites.add(site(file, line, name));
    }
  }

  private add(definition: Definition, byFile: Map<string, Definition[]>): void {
    if (!this.tests && isTestPath(definition.file)) return;
    this.byKey.set(definition.key, definition);
    push(this.byName, definition.name.toLowerCase(), definition);
    push(byFile, definition.file, definition);
  }

  private changedSource(edge: GraphEdge): boolean {
    const file = String(edge.source_file ?? '').replace(/\\/g, '/');
    return this.repository.drift.changed.has(file);
  }

  private async graphLink(edge: GraphEdge, to: Definition): Promise<Link | null> {
    if (this.changedSource(edge)) return null;
    const from = this.byKey.get(edge.source) ?? null;
    const file = String(edge.source_file ?? from?.file ?? '').replace(/\\/g, '/');
    if (!this.repository.has(file) || (!this.tests && isTestPath(file))) return null;
    const line = lineOf(edge) || from?.line || 1;
    if (!this.tests) {
      const source = await this.repository.read(file);
      if (source && inRanges(source, line)) return null;
    }
    return { from, to, at: { file, line }, source: 'graph' };
  }

  private foreign(
    file: string,
    source: SourceFile,
    row: number,
    enclosing: Definition | null,
    receiver: Receiver,
  ): Foreignness {
    if (receiver.kind !== 'value' && receiver.kind !== 'type' && receiver.kind !== 'unknown') {
      return null;
    }
    const start = enclosing?.line ?? 1;
    const isType = (name: string): boolean => this.types.has(name);
    return this.origins.foreignness(file, source, row, start, receiver, isType);
  }

  /**
   * Whether every call of a definition on a line is on a foreign package.
   * `produced` when any of them is only known to be from what a function returns.
   */
  private async foreignAt(file: string, line: number, to: Definition): Promise<Foreignness> {
    const source = await this.repository.read(file);
    if (!source || line > source.lines.length) return null;
    const calls = this.callsOnLine(source, line - 1, new Set([to.name.toLowerCase()]));
    if (!calls.length) return null;
    const enclosing = await this.enclosing(file, line);
    const found = calls.map((call) =>
      this.foreign(file, source, line - 1, enclosing, call.receiver),
    );
    if (found.includes(null)) return null;
    return found.includes('produced') ? 'produced' : 'declared';
  }

  private async enclosing(file: string, line: number): Promise<Definition | null> {
    const source = await this.repository.read(file);
    if (!source) return null;
    const innermost = (definitions: Definition[]): Definition | null => {
      let best: Definition | null = null;
      for (const definition of definitions) {
        if (this.expired()) break;
        if (definition.kind !== 'function' || definition.line > line) continue;
        if (best && definition.line <= best.line) continue;
        if (blockEnd(source.lines, definition.line) >= line) best = definition;
      }
      return best;
    };
    const indexed = this.graphByFile.get(file) ?? this.textByFile.get(file);
    const found = indexed ? innermost(indexed) : null;
    if (found) return found;
    return innermost(
      textDefinitions(source.lines, source.language).map((definition) => ({
        ...definition,
        key: `${file}#${definition.line}`,
        file,
      })),
    );
  }

  private renamed(source: SourceFile): Map<string, string> {
    let found = this.aliasesByFile.get(source);
    if (!found) {
      found = new Map();
      for (const [local, { original }] of imports(source.text, source.language)) {
        if (local !== original) found.set(local, original);
      }
      this.aliasesByFile.set(source, found);
    }
    return found;
  }

  private callsOnLine(
    source: SourceFile,
    row: number,
    names: Set<string> | null,
  ): { name: string; written: string; receiver: Receiver }[] {
    const line = source.lines[row] as string;
    if (!this.tests && inRanges(source, row + 1)) return [];
    const found: { name: string; written: string; receiver: Receiver }[] = [];
    const renamed = this.renamed(source);
    for (const match of line.matchAll(IDENTIFIER)) {
      const written = match[0];
      const original = renamed.get(written);
      const wanted = (name: string): boolean =>
        names ? names.has(name.toLowerCase()) : this.byName.has(name.toLowerCase());
      if (!wanted(written) && !(original && wanted(original))) continue;
      const column = match.index;
      const open = callOpening(line, column + written.length);
      const construct = /(?<![\w$])new\s+(?:[\w\\]*\\)?$/.test(before(line, column));
      if (open < 0 && !construct) continue;
      if (open >= 0 && isDeclaration(source.lines, row, column, open, source.language)) continue;
      const receiver: Receiver = construct
        ? { kind: 'construct' }
        : receiverOf(source, row, column, this.types);
      const unqualified = receiver.kind === 'bare' || receiver.kind === 'construct';
      found.push({ name: unqualified ? (original ?? written) : written, written, receiver });
    }
    return found;
  }

  private resolve(call: CallSite): ReturnType<typeof assign> {
    const { language } = call.source;
    const named = (this.byName.get(call.name.toLowerCase()) ?? []).filter(
      (definition) =>
        languageOf(definition.file) === language &&
        (language === 'php' || definition.name === call.name),
    );
    const functions = named.filter((definition) => definition.kind === 'function');
    const classes = named.filter((definition) => definition.kind === 'class');
    let { receiver } = call;
    if (
      receiver.kind === 'bare' &&
      !functions.length &&
      (language === 'py' || language === 'rs') &&
      classes.length
    ) {
      receiver = { kind: 'construct' };
    }
    const candidates = receiver.kind === 'construct' ? classes : functions;
    if (!candidates.length) return 'external';
    return assign({ ...call, receiver }, candidates, this.types, () => this.expired());
  }
}

/**
 * How answers show a definition, or the code outside every function of a file.
 *
 * @param definition - The definition, or `null`.
 * @param at - The place of the call, used when there is no definition.
 * @returns The reference, without control characters.
 */
export function toRef(definition: Definition | null, at: Location): SymbolRef {
  if (!definition) return { name: '(top level)', owner: null, file: clean(at.file), line: at.line };
  return {
    name: clean(definition.name),
    owner: definition.owner === null ? null : clean(definition.owner),
    file: clean(definition.file),
    line: definition.line,
  };
}

/**
 * The column of the parenthesis that makes a name a call, allowing generic
 * arguments and a turbofish in between.
 *
 * @param line - A masked line.
 * @param end - Column right after the name.
 * @returns The column, or `-1` when the name is not called there.
 */
export function callOpening(line: string, end: number): number {
  let i = end;
  if (line.startsWith('::<', i)) i += 2;
  if (line[i] === '<') {
    let depth = 0;
    for (; i < line.length && i < end + CONTEXT; i++) {
      if ((line[i] === '=' || line[i] === '-') && line[i + 1] === '>') i++;
      else if (line[i] === '<') depth++;
      else if (line[i] === '>' && --depth === 0) break;
      else if (line[i] === ';') return -1;
    }
    if (depth !== 0) return -1;
    i++;
  }
  while (line[i] === ' ' || line[i] === '\t') i++;
  if (line.startsWith('?.', i)) i += 2;
  return line[i] === '(' ? i : -1;
}

function receiverOf(source: SourceFile, row: number, column: number, types: TypeIndex): Receiver {
  const written = before(source.lines[row] as string, column);
  const operator = /(\?->|->|\?\.|::|(?<!\.\.)\.)\s*$/.exec(written);
  if (!operator) return { kind: 'bare' };
  let holder = written.slice(0, operator.index).trimEnd();
  for (let above = row - 1; !holder && above >= 0 && above > row - 10; above--) {
    const line = (source.lines[above] as string).trimEnd();
    holder = before(line, line.length);
  }
  holder = withoutGenerics(holder).replace(/(?<![!?])[!?]+$/, '');
  const run = /(?<![\w$])[\w$]+$/.exec(holder)?.[0] ?? '';
  const word = /\$?[A-Za-z_][\w$]*$/.exec(run)?.[0];
  if (!word) {
    const producer = producerOf(holder);
    return producer === undefined ? { kind: 'unknown' } : { kind: 'unknown', producer };
  }
  if (/^(this|self|\$this|static|Self)$/.test(word)) return { kind: 'self' };
  if (word === 'parent' || word === 'super') return { kind: 'parent' };
  const name = word.replace(/^\$/, '');
  const isType =
    operator[1] === '::' || (operator[1] === '.' && (types.has(name) || /^[A-Z][a-z]/.test(name)));
  const outer = holder.slice(0, holder.length - word.length);
  const member = /(\.|->|::)$/.test(outer) && !/(?<![\w$])(\$?this|self)(\.|->)$/.test(outer);
  return { kind: isType ? 'type' : 'value', name, ...(member ? { member } : {}) };
}

/** The end of the text before a column, which is all a call depends on. */
function before(line: string, column: number): string {
  return line.slice(Math.max(0, column - CONTEXT), column);
}

/** A text without the generic arguments it ends in. */
function withoutGenerics(text: string): string {
  if (!text.endsWith('>')) return text;
  const from = Math.max(text.lastIndexOf('('), text.lastIndexOf(')')) + 1;
  const open = text.indexOf('<', from);
  if (open < 0) return text;
  return text.slice(0, text.startsWith('::', open - 2) ? open - 2 : open);
}

/** The function whose result a text ends in, as `a.b` in `x = a.b(c)`. */
function producerOf(text: string): string | undefined {
  if (!text.endsWith(')')) return undefined;
  let depth = 0;
  for (let at = text.length - 1; at >= 0; at--) {
    if (text[at] === ')') depth++;
    else if (text[at] === '(' && --depth === 0) {
      const head = before(text, at).trimEnd();
      const run = /(?<![\w$.:\\])[\w$.:\\]+$/.exec(head)?.[0];
      const name = run?.replace(/^\\/, '');
      if (!run || !name) return undefined;
      const built = /(?<![\w$])new\s+$/.test(head.slice(0, -run.length));
      return built ? `new ${name}` : name;
    }
  }
  return undefined;
}

function inRanges(source: SourceFile, line: number): boolean {
  return source.tests.some(([first, last]) => line >= first && line <= last);
}

function lineNumber(location: unknown): number {
  return Number(/\d+/.exec(String(location ?? ''))?.[0] ?? 0);
}

function lineOf(edge: GraphEdge): number {
  return lineNumber(edge.source_location);
}

function allLines(edge: GraphEdge): number[] {
  const seen = Array.isArray(edge['also_seen']) ? (edge['also_seen'] as unknown[]) : [];
  const others = seen.map((entry) =>
    lineNumber((entry as { source_location?: unknown } | null)?.source_location),
  );
  return [lineOf(edge), ...others].filter((line) => line > 0);
}

function site(file: string, line: number, name: string): string {
  return `${file}\0${line}\0${name.toLowerCase()}`;
}

function linkKey(from: Definition | null, to: Definition, file = ''): string {
  return `${from?.key ?? `top\0${file}`}\0${to.key}`;
}

function keep(links: Map<string, Link>, link: Link): void {
  const key = linkKey(link.from, link.to, link.at.file);
  const known = links.get(key);
  if (!known) links.set(key, link);
  else if (known.source !== link.source) known.source = 'both';
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
