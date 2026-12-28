import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SharedgraphError } from '../core/errors.js';
import { isBranchName } from '../core/config.js';
import { git, runGit, withoutFilters } from '../core/exec.js';
import { withLock } from '../core/locks.js';
import { PRIVATE_FOLDER, home } from '../core/paths.js';
import { getEngine } from '../engines/index.js';
import { MAX_FILE_BYTES, compress, sha256, verifyBundle } from '../storage/bundle.js';
import type {
  Engine,
  GraphBundle,
  GraphFile,
  GraphMeta,
  ModelPolicy,
  ProjectId,
} from '../types/index.js';
import { assertComplete } from './committed.js';
import { declaredPackages } from './packages.js';
import { extractTar } from './tar.js';

const KEEP_MS = 24 * 60 * 60 * 1000;
const LOCK_WAIT_MS = 10 * 60 * 1000;
const RUN_FILE = 'source.json';
const ARCHIVE_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Builds the graph of a commit from a clean export of it, so that uncommitted
 * files are never part of a graph. The project is only read.
 *
 * @param project - Identity, working tree and commit, branch or tag to build.
 * @param settings - Engine, model policy and exclude patterns.
 * @param engine - The engine to use instead of the one named by `settings`.
 * @returns The bundle, in a run folder under the work folder. The path of that
 * folder does not depend on the project, to stay short on Windows.
 * @throws {@link SharedgraphError} `engine.*`, `model.denied` or `git.failed`.
 */
export async function buildGraph(
  project: { id: ProjectId; root: string; ref: string },
  settings: { engine: string; model: ModelPolicy; exclude: string[] },
  engine?: Engine,
): Promise<GraphBundle> {
  const chosen = engine ?? (await getEngine(settings.engine));
  const installed = await chosen.detect();
  if (!installed) {
    throw new SharedgraphError('engine.missing', `The engine ${chosen.id} was not found.`, {
      hint: 'Install it, or set its path under engines in config.yml.',
    });
  }
  if (!chosen.supported(installed.version)) {
    throw new SharedgraphError(
      'engine.unsupported',
      `${chosen.id} ${installed.version} is not supported.`,
    );
  }
  const cwd = project.root;
  const commit = await git(
    ['rev-parse', '--verify', '--end-of-options', `${project.ref}^{commit}`],
    {
      cwd,
    },
  );
  await assertComplete(cwd, commit);
  const committedAt = await git(
    ['log', '-1', '--no-show-signature', '--format=%cI', commit, '--'],
    { cwd },
  );
  const named = await runGit(['rev-parse', '--symbolic-full-name', project.ref], { cwd });
  const short =
    named.stdout
      .toString('utf8')
      .trim()
      .replace(/^refs\/(?:heads\/|tags\/|remotes\/[^/]+\/)/, '') || project.ref;
  const branch = isBranchName(short) ? short : commit;

  return withLock(
    `build:${project.id.key}`,
    async () => {
      const base = join(home(), 'work');
      await removeOldRuns(base, project.id);
      const root = await createRun(base);
      const source = join(root, 't');
      const output = join(root, 'e');
      const dir = join(root, 'b');
      const archive = join(root, 't.tar');
      let done = false;
      try {
        await writeFile(join(root, RUN_FILE), JSON.stringify({ root: cwd, key: project.id.key }));
        await mkdir(source);
        await mkdir(dir);
        await git(
          [
            '-c',
            'core.autocrlf=false',
            '-c',
            'core.eol=lf',
            'archive',
            '--format=tar',
            `--output=${archive}`,
            commit,
          ],
          { cwd, env: await withoutFilters(cwd), timeoutMs: ARCHIVE_TIMEOUT_MS },
        );
        await extractTar(archive, source);
        const built = await chosen.build({
          source,
          output,
          model: settings.model,
          exclude: settings.exclude,
        });
        const packages = await declaredPackages(source);
        const files: GraphFile[] = [];
        const add = async (path: GraphFile['path'], content: Buffer): Promise<void> => {
          await writeFile(join(dir, path), content);
          files.push({ path, bytes: content.length, sha256: sha256(content) });
        };
        await add('graph.json.gz', compress(await readFile(built.graphFile)));
        if (built.reportFile) {
          const report = await readFile(built.reportFile);
          if (report.length <= MAX_FILE_BYTES['report.md']) await add('report.md', report);
        }
        const meta: GraphMeta = {
          formatVersion: 1,
          project: project.id,
          branch,
          commit,
          committedAt,
          builtAt: new Date().toISOString(),
          engine: { id: chosen.id, version: installed.version },
          model: settings.model,
          files,
          counts: built.counts,
          ...(packages.length ? { packages } : {}),
        };
        await writeFile(join(dir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
        await verifyBundle(dir);
        done = true;
        return { meta, dir };
      } finally {
        const leftovers = done ? [source, output, archive] : [root];
        for (const path of leftovers) await rm(path, { recursive: true, force: true });
      }
    },
    { waitMs: LOCK_WAIT_MS },
  );
}

/** Makes a run folder that no other build has. */
async function createRun(base: string): Promise<string> {
  await mkdir(base, PRIVATE_FOLDER);
  for (let attempt = 1; ; attempt += 1) {
    const root = join(base, randomBytes(4).toString('hex'));
    try {
      await mkdir(root, { mode: 0o700 });
      return root;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || attempt >= 5) throw error;
    }
  }
}

/**
 * Removes the runs older than a day that a killed build left without a bundle,
 * and those of this project. The last build of another project stays.
 */
async function removeOldRuns(base: string, id: ProjectId): Promise<void> {
  const names = await readdir(base).catch(() => []);
  for (const name of names.filter((entry) => /^[0-9a-f]{8}$/.test(entry))) {
    const path = join(base, name);
    const info = await stat(path).catch(() => null);
    if (!info || Date.now() - info.mtimeMs <= KEEP_MS) continue;
    const run = await readFile(join(path, RUN_FILE), 'utf8')
      .then((text) => JSON.parse(text) as { key?: unknown })
      .catch(() => null);
    if (!run) continue;
    const complete = await stat(join(path, 'b', 'meta.json')).then(
      () => true,
      () => false,
    );
    if (!complete || run.key === id.key) await rm(path, { recursive: true, force: true });
  }
}
