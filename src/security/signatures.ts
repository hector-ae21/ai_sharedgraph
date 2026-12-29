import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SIGNATURE_POLICIES } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { run } from '../core/exec.js';
import { readBounded } from '../core/files.js';
import { PRIVATE_FOLDER, graphDir, home, keyPath } from '../core/paths.js';
import { clean, redact } from '../core/text.js';
import { MAX_FILE_BYTES, SIGNATURE_FILE } from '../storage/bundle.js';
import type {
  GraphMeta,
  ProjectId,
  RunResult,
  SignaturePolicy,
  UserConfig,
} from '../types/index.js';

const NAMESPACE = 'sharedgraph';
const TIMEOUT_MS = 60_000;
const SEEN_FILE = 'signed.json';

/**
 * The policy that applies to the graph of a project: the one the user set for its
 * owner or for every store, or the one the store asks for when that is stricter.
 *
 * @param user - The configuration of the user.
 * @param id - The project.
 * @param store - The policy of `sharedgraph.yml`.
 * @returns The policy.
 */
export function effectivePolicy(
  user: UserConfig,
  id: ProjectId,
  store: SignaturePolicy = 'off',
): SignaturePolicy {
  const segments = id.owner.split('/');
  const own = segments
    .map((_, index) => `${id.host}/${segments.slice(0, segments.length - index).join('/')}`)
    .map((key) => user.signing?.policies?.[key.toLowerCase()])
    .find((policy) => policy !== undefined);
  const chosen = own ?? user.signing?.policy ?? 'off';
  return SIGNATURE_POLICIES.indexOf(store) > SIGNATURE_POLICIES.indexOf(chosen) ? store : chosen;
}

/**
 * The key that signs what this computer publishes: `SHAREDGRAPH_SIGNING_KEY`, or
 * `signing.key` in `config.yml`.
 *
 * @param user - The configuration of the user.
 * @returns The path of the key, or `undefined` when nothing is signed.
 */
export function signingKey(user: UserConfig): string | undefined {
  return process.env.SHAREDGRAPH_SIGNING_KEY || user.signing?.key;
}

async function sshKeygen(args: string[], input: Buffer): Promise<RunResult> {
  try {
    return await run('ssh-keygen', args, {
      input,
      env: { SSH_ASKPASS_REQUIRE: 'never' },
      timeoutMs: TIMEOUT_MS,
    });
  } catch (error) {
    throw new SharedgraphError('signature.unavailable', 'ssh-keygen could not be run.', {
      hint: 'Install OpenSSH 8.3 or later and put ssh-keygen on PATH.',
      cause: error,
    });
  }
}

/**
 * Signs the bytes of `meta.json` with `ssh-keygen`. A key with a passphrase has
 * to be in the SSH agent; nothing is asked. The value given as the key is never
 * repeated, since it may be the key itself.
 *
 * @param meta - The bytes of the file.
 * @param key - Absolute path, or one that starts with `~/`, of the private key or
 * of the public key of an agent.
 * @returns The signature.
 * @throws {@link SharedgraphError} `signature.unavailable`.
 */
export async function signMeta(meta: Buffer, key: string): Promise<Buffer> {
  const path = keyPath(key);
  if (path === undefined) {
    throw new SharedgraphError('signature.unavailable', 'The signing key is not a path.', {
      hint: 'SHAREDGRAPH_SIGNING_KEY and signing.key take the absolute path of a key file, or one that starts with ~/.',
    });
  }
  const result = await sshKeygen(['-Y', 'sign', '-f', path, '-n', NAMESPACE], meta);
  if (result.code !== 0 || !result.stdout.length) {
    throw new SharedgraphError(
      'signature.unavailable',
      `The graph could not be signed: ${redact(clean(result.stderr.trim())).slice(-500)}`,
      { hint: 'Check signing.key; a key with a passphrase has to be in the SSH agent.' },
    );
  }
  return result.stdout;
}

/**
 * Checks the signature of the graph in a folder against the trusted signers.
 *
 * @param dir - Folder with `meta.json` and its signature.
 * @param signers - Trusted public keys by name.
 * @returns The name of the signer.
 * @throws {@link SharedgraphError} `signature.missing`, `signature.invalid`,
 * `signature.untrusted` or `signature.unavailable`.
 */
export async function verifySignature(
  dir: string,
  signers: Record<string, string> = {},
): Promise<string> {
  const meta = await readFile(join(dir, 'meta.json'));
  const signature = await readBounded(
    join(dir, SIGNATURE_FILE),
    MAX_FILE_BYTES[SIGNATURE_FILE],
  ).catch(() => null);
  if (!signature) {
    throw new SharedgraphError('signature.missing', 'The graph is not signed.');
  }
  const folder = join(home(), 'work', `verify-${randomUUID().slice(0, 8)}`);
  await mkdir(folder, PRIVATE_FOLDER);
  try {
    const signed = join(folder, 'signature');
    const allowed = join(folder, 'allowed');
    await writeFile(signed, signature);
    await writeFile(
      allowed,
      Object.entries(signers)
        .map(([name, key]) => `${name} namespaces="${NAMESPACE}" ${key}\n`)
        .join(''),
    );
    const check = await sshKeygen(['-Y', 'check-novalidate', '-n', NAMESPACE, '-s', signed], meta);
    const invalid = (): SharedgraphError =>
      new SharedgraphError('signature.invalid', 'The signature of the graph is not valid.');
    if (check.code !== 0) throw invalid();
    const untrusted = (): SharedgraphError =>
      new SharedgraphError(
        'signature.untrusted',
        'The graph is signed by a key that is not trusted.',
        { hint: 'Add the public key under signing.signers in config.yml, if you trust it.' },
      );
    if (!Object.keys(signers).length) throw untrusted();
    const found = await sshKeygen(
      ['-Y', 'find-principals', '-f', allowed, '-s', signed],
      Buffer.alloc(0),
    );
    const signer = found.stdout.toString('utf8').split(/\r?\n/)[0]?.trim();
    if (found.code !== 0 || !signer || !Object.hasOwn(signers, signer)) throw untrusted();
    const verified = await sshKeygen(
      ['-Y', 'verify', '-f', allowed, '-I', signer, '-n', NAMESPACE, '-s', signed],
      meta,
    );
    if (verified.code !== 0) throw invalid();
    return signer;
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}

/** What `seen-signed.json` of a project remembers. */
interface Seen {
  builtAt?: string;
  branches?: Record<string, string>;
}

async function readSeen(id: ProjectId): Promise<Seen> {
  try {
    const value = JSON.parse(await readFile(join(graphDir(id), SEEN_FILE), 'utf8')) as {
      builtAt?: unknown;
      branches?: unknown;
    };
    const branches = Object.entries(
      typeof value.branches === 'object' && value.branches !== null ? value.branches : {},
    ).filter((entry): entry is [string, string] => typeof entry[1] === 'string');
    return {
      ...(typeof value.builtAt === 'string' ? { builtAt: value.builtAt } : {}),
      ...(branches.length ? { branches: Object.fromEntries(branches) } : {}),
    };
  } catch {
    return {};
  }
}

/** The time of the newest signed graph this computer accepted for a branch of a project. */
async function newestSeen(id: ProjectId, branch: string): Promise<string | null> {
  const { builtAt, branches } = await readSeen(id);
  if (!branches) return builtAt ?? null;
  return Object.hasOwn(branches, branch) ? (branches[branch] as string) : null;
}

/**
 * Refuses a signed graph built before one of its branch already accepted on this
 * computer: an older signed graph that was put back.
 *
 * @param id - The project.
 * @param meta - Metadata of the signed graph.
 * @throws {@link SharedgraphError} `signature.replayed`.
 */
export async function assertNotReplayed(id: ProjectId, meta: GraphMeta): Promise<void> {
  const seen = await newestSeen(id, meta.branch);
  if (seen !== null && Date.parse(meta.builtAt) < Date.parse(seen)) {
    throw new SharedgraphError(
      'signature.replayed',
      `The signed graph was built at ${clean(meta.builtAt)}, before one already accepted here (${clean(seen)}).`,
      {
        hint: `Publish a new build; if the older graph is wanted, delete ${join(graphDir(id), SEEN_FILE)}.`,
      },
    );
  }
}

/**
 * Checks a published graph before it is used: a trusted signature of a
 * `meta.json` that names this project, not older than what was accepted before.
 *
 * @param dir - Folder of the graph.
 * @param meta - Its metadata.
 * @param id - The project it is going to be used for.
 * @param signers - Trusted public keys by name.
 * @returns The name of the signer.
 * @throws {@link SharedgraphError} `signature.*`.
 */
export async function checkSigned(
  dir: string,
  meta: GraphMeta,
  id: ProjectId,
  signers?: Record<string, string>,
): Promise<string> {
  const signer = await verifySignature(dir, signers);
  if (meta.project.key !== id.key) {
    throw new SharedgraphError('signature.invalid', 'The signed graph is of another project.');
  }
  await assertNotReplayed(id, meta);
  return signer;
}

/**
 * Applies a signature policy to a published graph. `require` throws; `warn`
 * answers with the warning. Only `meta.json` and its signature are read.
 *
 * @param policy - The policy that applies.
 * @param dir - Folder of the graph.
 * @param meta - Its metadata.
 * @param id - The project it is going to be used for.
 * @param signers - Trusted public keys by name.
 * @returns The warning, or the name of the signer when the graph met the policy;
 * neither under `off`.
 * @throws {@link SharedgraphError} `signature.*` under `require`.
 */
export async function enforceSignature(
  policy: SignaturePolicy,
  dir: string,
  meta: GraphMeta,
  id: ProjectId,
  signers?: Record<string, string>,
): Promise<{ warning?: string; signer?: string }> {
  if (policy === 'off') return {};
  try {
    return { signer: await checkSigned(dir, meta, id, signers) };
  } catch (error) {
    if (policy === 'require' || !(error instanceof SharedgraphError)) throw error;
    return { warning: `${error.code}: ${error.message}` };
  }
}

/**
 * Notes a signed graph as accepted, so that an older one is refused from now on.
 *
 * @param id - The project.
 * @param meta - Metadata of the accepted graph.
 */
export async function noteSigned(id: ProjectId, meta: GraphMeta): Promise<void> {
  const folder = graphDir(id);
  const { branches = {} } = await readSeen(id);
  await mkdir(folder, PRIVATE_FOLDER);
  const seen = { builtAt: meta.builtAt, branches: { ...branches, [meta.branch]: meta.builtAt } };
  await writeFile(join(folder, SEEN_FILE), JSON.stringify(seen));
}
