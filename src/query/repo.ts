import { join } from 'node:path';
import { runGit, withoutFilters } from '../core/exec.js';
import { readBounded } from '../core/files.js';
import { SOURCE_PATHSPECS, languageOf, maskSource, testRanges } from './source.js';
import type { Language } from './types.js';

const MAX_FILE = 2 * 1024 * 1024;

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
   * @returns The repository.
   */
  static async open(root: string, commit: string): Promise<Repository> {
    const known =
      /^[0-9a-f]{7,64}$/i.test(commit) &&
      (await runGit(['cat-file', '-e', `${commit}^{commit}`], { cwd: root })).code === 0;
    const [tracked, untracked, diff] = await Promise.all([
      paths(root, ['ls-files', '-z', '--cached']),
      paths(root, ['ls-files', '-z', '--others', '--exclude-standard']),
      withoutFilters(root).then((env) =>
        paths(
          root,
          [
            'diff',
            '--name-only',
            '--no-renames',
            '--no-ext-diff',
            '--no-textconv',
            '-z',
            known ? commit : 'HEAD',
            '--',
          ],
          env,
        ),
      ),
    ]);
    let behind: number | null = null;
    if (known) {
      const count = await runGit(['rev-list', '--count', `${commit}..HEAD`], { cwd: root });
      if (count.code === 0) behind = Number(count.stdout.toString('utf8').trim());
    }
    return new Repository(root, new Set([...tracked, ...untracked]), untracked, {
      behind,
      changed: new Set([...diff, ...untracked]),
    });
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
   * The tracked source files that mention any of some names, and every untracked one.
   *
   * @param names - Names, searched as fixed text without regard to case.
   * @returns Their paths.
   */
  async search(names: string[]): Promise<string[]> {
    if (names.length === 0) return [];
    const patterns = names.flatMap((name) => ['-e', name]);
    const result = await runGit(
      ['grep', '-l', '-z', '-I', '-i', '-F', ...patterns, '--', ...SOURCE_PATHSPECS],
      { cwd: this.root, timeoutMs: 20_000 },
    );
    const matched = result.code === 0 ? split(result.stdout) : [];
    return [...matched, ...this.untracked.filter((file) => languageOf(file) !== null)];
  }

  private async load(file: string): Promise<SourceFile | null> {
    const language = languageOf(file);
    if (!language || !this.listed.has(file)) return null;
    const path = join(this.root, file);
    try {
      const content = await readBounded(path, MAX_FILE, { followLinks: false });
      if (!content) return null;
      const text = content.toString('utf8');
      const lines = maskSource(text, language);
      return { language, text, lines, tests: language === 'rs' ? testRanges(text, lines) : [] };
    } catch {
      return null;
    }
  }
}

async function paths(
  root: string,
  args: string[],
  env?: Record<string, string>,
): Promise<string[]> {
  const result = await runGit(args, { cwd: root, ...(env ? { env } : {}) });
  return result.code === 0 ? split(result.stdout) : [];
}

function split(output: Buffer): string[] {
  return output.toString('utf8').split('\0').filter(Boolean);
}
