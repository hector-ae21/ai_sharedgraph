import { randomBytes } from 'node:crypto';
import { mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { SharedgraphError } from '../core/errors.js';
import { PRIVATE_FOLDER, home } from '../core/paths.js';
import { parseRemote } from '../core/project.js';
import { clean } from '../core/text.js';
import { describeSecret, notAllowed, scanBundle } from '../security/secrets.js';
import { checkSigned, effectivePolicy } from '../security/signatures.js';
import { BundleError, SIGNATURE_FILE } from '../storage/bundle.js';
import type {
  GraphMeta,
  ProjectId,
  Store,
  StoreConfig,
  UserConfig,
  VerifiedGraph,
  VerifyCode,
  VerifyProblem,
} from '../types/index.js';

/** The signature problems of a fetched graph, and who signed it. */
async function signature(
  dir: string,
  meta: GraphMeta,
  id: ProjectId,
  config: StoreConfig,
  user: UserConfig,
): Promise<{ signer: string; problems: VerifyProblem[] }> {
  const policy = effectivePolicy(user, id, config.signatures);
  const signers = user.signing?.signers;
  const present = await stat(join(dir, SIGNATURE_FILE)).then(
    () => true,
    () => false,
  );
  if (policy === 'off' && (!present || !signers)) return { signer: 'unchecked', problems: [] };
  try {
    return { signer: await checkSigned(dir, meta, id, signers), problems: [] };
  } catch (error) {
    if (!(error instanceof SharedgraphError)) throw error;
    const code = error.code as VerifyCode;
    return { signer: 'none', problems: [{ code, detail: error.message }] };
  }
}

function idOf(config: StoreConfig, name: string): ProjectId | null {
  const entry = Object.hasOwn(config.projects, name) ? config.projects[name] : undefined;
  return entry ? parseRemote(entry.url) : null;
}

/**
 * Checks a published graph: its format, checksums and counts, that it belongs to
 * the project the store lists under that name, its signature and that it holds no
 * secret. Nothing is changed and nothing is noted.
 *
 * @param store - The store.
 * @param config - Its configuration.
 * @param user - The configuration of the user.
 * @param name - Name of the project inside the store.
 * @param branch - In a store with folders, the branch of the graph.
 * @returns What was found, or `null` when no graph is published under that name.
 * @throws {@link SharedgraphError} `store.*`.
 */
export async function verifyGraph(
  store: Store,
  config: StoreConfig,
  user: UserConfig,
  name: string,
  branch?: string,
): Promise<VerifiedGraph | null> {
  if (!(await store.find(name, branch))) return null;
  const work = join(home(), 'work', `verify-${randomBytes(4).toString('hex')}`);
  await mkdir(work, PRIVATE_FOLDER);
  const problems: VerifyProblem[] = [];
  let commit: string | undefined;
  let signer = 'unchecked';
  try {
    await store.fetch(
      name,
      join(work, 'g'),
      async (dir, meta) => {
        commit = meta.commit;
        const listed = idOf(config, name);
        if (listed && listed.key !== meta.project.key) {
          problems.push({
            code: 'graph.project',
            detail: `The graph is of ${clean(meta.project.key)}, and the store lists ${clean(listed.key)}.`,
          });
        }
        const checked = await signature(dir, meta, listed ?? meta.project, config, user);
        signer = checked.signer;
        problems.push(...checked.problems);
        for (const secret of notAllowed(await scanBundle(dir, name), config.allow)) {
          problems.push({ code: 'secrets.found', detail: describeSecret(secret), secret });
        }
      },
      undefined,
      branch,
    );
  } catch (error) {
    if (!(error instanceof SharedgraphError)) {
      const reason = error instanceof Error ? clean(error.message) : 'unexpected failure';
      problems.push({ code: 'graph.format', detail: `The graph could not be checked: ${reason}` });
    } else {
      if (error.code !== 'graph.corrupt' && error.code !== 'graph.version') throw error;
      const code: VerifyCode =
        error.code === 'graph.version'
          ? 'graph.version'
          : `graph.${error instanceof BundleError ? error.check : 'format'}`;
      problems.push({ code, detail: error.message });
    }
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
  return {
    project: name,
    ...(branch === undefined ? {} : { branch }),
    ...(commit ? { commit } : {}),
    signer,
    problems,
  };
}
