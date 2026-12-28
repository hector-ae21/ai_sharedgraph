import { join } from 'node:path';
import { runGit, withoutFilters } from '../core/exec.js';
import { readBounded } from '../core/files.js';
import { SOURCE_PATHSPECS, languageOf, maskSource, testRanges } from './source.js';
import type { Language } from './types.js';

const MAX_FILE = 2 * 1024 * 1024;
const READ_AT_ONCE = 64;
const MAX_READ_AHEAD = 8_000;
const BINARY_PROBE = 8_000;
const SOURCE_FILE = new RegExp(
  `\\.(?:${SOURCE_PATHSPECS.map((spec) => spec.slice(2)).join('|')})$`,
);

/** A source file of the project. */
export interface SourceFile {
  /** Language of the file. */
  language: Language;
  /** Content as written. */
  text: string;
  /** Lines with comments and strings blanked. */
  lines: string[];
  /** Line ranges that only hold tests. */
  tests: [number, number][];
}

/** How a checkout differs from the commit of a graph. */
export interface Drift {
  /** Commits between the graph and `HEAD`, or `null` when the commit is not in the checkout. */
  behind: number | null;
  /** Files changed since the graph, committed or not. */
  changed: Set<string>;
}

/** Read access to the working tree of a project. */
export class Repository {
  private readonly files = new Map<string, Promise<SourceFile | null>>();
  private readonly contents = new Map<string, Promise<Buffer | null>>();
  private readonly folded = new Map<string, string>();
  private early: { names: string[]; files: Promise<string[]> } | undefined;
  private everything: Promise<string[]> | undefined;

  private constructor(
    private readonly root: string,
    private readonly listed: Set<string>,
    private readonly untracked: string[],
    /** Commits behind and files changed. */
    readonly drift: Drift,
  ) {}

  /**
   * Reads the list of files of a checkout and what changed since a commit.
   *
   * @param root - Root of the working tree.
   * @param commit - Commit of the graph.
   * @param names - Names that will be searched for, looked up meanwhile.
   * @returns The repository.
   */
  static async open(root: string, commit: string, names: string[] = []): Promise<Repository> {
    const early = lowered(names);
    const found = early.length ? grep(root, early) : null;
    found?.catch(() => {});
    const hex = /^[0-9a-f]{7,64}$/i.test(commit);
    const filters = withoutFilters(root);
    const difference = async (from: string): Promise<string[] | null> => {
      const options = [
        '--raw',
        '--no-abbrev',
        '--no-renames',
        '--no-ext-diff',
        '--no-textconv',
        '--ignore-submodules=all',
        '-z',
      ];
      const env = await filters;
      const result = await runGit(['diff', ...options, from, '--'], { cwd: root, env });
      return result.code === 0 ? differing(root, split(result.stdout), env) : null;
    };
    const [listing, count, fromCommit] = await Promise.all([
      paths(root, ['ls-files', '-z', '-t', '--cached', '--others', '--exclude-standard']),
      hex ? runGit(['rev-list', '--count', `${commit}^{commit}..HEAD`, '--'], { cwd: root }) : null,
      hex ? difference(commit) : null,
    ]);
    const behind =
      fromCommit && count?.code === 0 ? Number(count.stdout.toString('utf8').trim()) : null;
    const diff = fromCommit ?? (await difference('HEAD')) ?? [];
    const untracked = listing.filter((entry) => entry.startsWith('? ')).map(withoutTag);
    const repository = new Repository(root, new Set(listing.map(withoutTag)), untracked, {
      behind,
      changed: new Set([...diff, ...untracked]),
    });
    if (found) repository.early = { names: early, files: found };
    return repository;
  }

  /**
   * Whether the checkout has a file.
   *
   * @param file - Path relative to the root.
   * @returns Whether Git lists it.
   */
  has(file: string): boolean {
    return this.listed.has(file);
  }

  /**
   * The files Git tracks or lists as untracked.
   *
   * @returns Their paths.
   */
  tracked(): string[] {
    return [...this.listed];
  }

  /**
   * The content of a listed file that is not a link and not very large.
   *
   * @param file - Path relative to the root.
   * @returns The text, or `null`.
   */
  async text(file: string): Promise<string | null> {
    return this.listed.has(file) ? ((await this.content(file))?.toString('utf8') ?? null) : null;
  }

  /**
   * Reads a source file once. Files Git does not list, links, files that are not
   * source code and very large files are not read.
   *
   * @param file - Path relative to the root.
   * @returns The file, or `null`.
   */
  read(file: string): Promise<SourceFile | null> {
    let cached = this.files.get(file);
    if (!cached) {
      cached = this.load(file);
      this.files.set(file, cached);
    }
    return cached;
  }

  /**
   * Starts reading every tracked source file, so that a walk that searches for
   * one set of names after another asks Git only once. Above a number of files
   * that is left to Git.
   */
  readAhead(): void {
    if (this.everything) return;
    const sources = [...this.listed].filter(
      (file) => !this.untracked.includes(file) && SOURCE_FILE.test(file),
    );
    if (sources.length > MAX_READ_AHEAD) return;
    this.everything = this.readable(sources);
  }

  /**
   * The tracked source files that mention any of some names, and every untracked one.
   *
   * @param names - Names, searched as fixed text without regard to case.
   * @returns Their paths.
   */
  async search(names: string[]): Promise<string[]> {
    const wanted = lowered(names);
    if (!wanted.length) return [];
    const { early } = this;
    let matched: string[];
    if (early && sameNames(early.names, wanted)) matched = await early.files;
    else if (this.everything) matched = await this.holding(await this.everything, wanted);
    else matched = await grep(this.root, wanted);
    return [...matched, ...this.untracked.filter((file) => languageOf(file) !== null)];
  }

  /** Reads some files and gives those that can be read, in the order of Git. */
  private async readable(files: string[]): Promise<string[]> {
    const kept: string[] = [];
    for (let start = 0; start < files.length; start += READ_AT_ONCE) {
      const batch = files.slice(start, start + READ_AT_ONCE);
      const contents = await Promise.all(batch.map((file) => this.content(file)));
      kept.push(...batch.filter((_, index) => contents[index]));
    }
    return kept.sort(byBytes);
  }

  /** Those of some files, all read already, whose text has any of some names. */
  private async holding(files: string[], names: string[]): Promise<string[]> {
    const kept: string[] = [];
    for (const file of files) {
      const content = await this.content(file);
      if (!content || content.subarray(0, BINARY_PROBE).includes(0)) continue;
      let text = this.folded.get(file);
      if (text === undefined) {
        text = content.toString('utf8').toLowerCase();
        this.folded.set(file, text);
      }
      if (names.some((name) => (text as string).includes(name))) kept.push(file);
    }
    return kept;
  }

  private content(file: string): Promise<Buffer | null> {
    let cached = this.contents.get(file);
    if (!cached) {
      const path = join(this.root, file);
      cached = readBounded(path, MAX_FILE, { followLinks: false }).catch(() => null);
      this.contents.set(file, cached);
    }
    return cached;
  }

  private async load(file: string): Promise<SourceFile | null> {
    const language = languageOf(file);
    if (!language || !this.listed.has(file)) return null;
    try {
      const content = await this.content(file);
      if (!content) return null;
      const text = content.toString('utf8');
      const lines = maskSource(text, language);
      return { language, text, lines, tests: language === 'rs' ? testRanges(text, lines) : [] };
    } catch {
      return null;
    }
  }
}

/**
 * The files of a raw diff whose content differs. Git does not refresh the index
 * here, so it also lists files that were only touched; those are compared by the
 * id of their content, which needs no object of the repository.
 */
async function differing(
  root: string,
  entries: string[],
  env: Record<string, string>,
): Promise<string[]> {
  const changed: string[] = [];
  const touched: { file: string; object: string }[] = [];
  for (let at = 0; at + 1 < entries.length; at += 2) {
    const [before = '', after, object = '', now = '', status] = (entries[at] as string)
      .slice(1)
      .split(' ');
    const file = entries[at + 1] as string;
    const unread =
      status === 'M' && before === after && before.startsWith('100') && /^0+$/.test(now);
    if (unread && !/^"|[\r\n]/.test(file)) touched.push({ file, object });
    else changed.push(file);
  }
  if (!touched.length) return changed;
  const result = await runGit(['hash-object', '--stdin-paths'], {
    cwd: root,
    env,
    input: touched.map(({ file }) => `${file}\n`).join(''),
  });
  const objects = result.code === 0 ? result.stdout.toString('utf8').split('\n') : [];
  return [
    ...changed,
    ...touched.filter(({ object }, index) => objects[index] !== object).map(({ file }) => file),
  ];
}

async function paths(
  root: string,
  args: string[],
  env?: Record<string, string>,
): Promise<string[]> {
  const result = await runGit(args, { cwd: root, ...(env ? { env } : {}) });
  return result.code === 0 ? split(result.stdout) : [];
}

/** The tracked source files that mention any of some names, in the order of Git. */
async function grep(root: string, names: string[]): Promise<string[]> {
  const patterns = names.flatMap((name) => ['-e', name]);
  const result = await runGit(
    ['grep', '-l', '-z', '-I', '-i', '-F', ...patterns, '--', ...SOURCE_PATHSPECS],
    { cwd: root, timeoutMs: 20_000 },
  );
  return result.code === 0 ? split(result.stdout) : [];
}

function sameNames(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((name) => b.includes(name));
}

function lowered(names: string[]): string[] {
  return [...new Set(names.map((name) => name.toLowerCase()))];
}

function withoutTag(entry: string): string {
  return entry.slice(2);
}

/** The order Git lists paths in. */
function byBytes(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function split(output: Buffer): string[] {
  return output.toString('utf8').split('\0').filter(Boolean);
}
