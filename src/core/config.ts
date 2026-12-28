import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { parse, stringify } from 'yaml';
import type {
  ModelPolicy,
  ProjectEntry,
  SignaturePolicy,
  SigningConfig,
  StoreConfig,
  UserConfig,
} from '../types/index.js';
import { SharedgraphError } from './errors.js';
import { PRIVATE_FOLDER, home } from './paths.js';
import { clean } from './text.js';

/** Model policies, from the most to the least private. */
export const MODEL_POLICIES: readonly ModelPolicy[] = ['none', 'local', 'gemini', 'claude'];

/** Signature policies, from the loosest to the strictest. */
export const SIGNATURE_POLICIES: readonly SignaturePolicy[] = ['off', 'warn', 'require'];

const FINGERPRINT = /^sg1-[0-9a-f]{32}$/;
const SIGNER = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,99}$/;
const PUBLIC_KEY =
  /^((?:ssh-(?:ed25519|rsa)|ecdsa-sha2-nistp(?:256|384|521)|sk-(?:ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com) [A-Za-z0-9+/]+={0,2})(?: [^\r\n]*)?$/;

/**
 * Whether a model policy sends the files of a project out of this computer.
 *
 * @param model - The policy.
 * @returns Whether it needs the agreement of the user.
 */
export function sendsOutside(model: ModelPolicy): boolean {
  return model === 'gemini' || model === 'claude';
}

/** Files a new store leaves out of every graph. */
export const DEFAULT_EXCLUDE: readonly string[] = [
  '*.svg',
  '*.lock',
  'package-lock.json',
  'pnpm-lock.yaml',
  '*.min.js',
  'dist/**',
  'build/**',
];

/**
 * The build settings of a project: its own values over the defaults of the store.
 * Without a store, the graph is built locally and nothing is sent to a model.
 *
 * @param config - The store configuration, when there is one.
 * @param entry - The entry of the project, when it is listed.
 * @returns Engine, model policy and exclude patterns.
 */
export function buildSettings(
  config?: StoreConfig,
  entry?: ProjectEntry,
): { engine: string; model: StoreConfig['defaults']['model']; exclude: string[] } {
  const defaults = config?.defaults ?? {
    engine: 'graphify',
    model: 'none' as const,
    exclude: [...DEFAULT_EXCLUDE],
  };
  return {
    engine: entry?.engine ?? defaults.engine,
    model: entry?.model ?? defaults.model,
    exclude: [...new Set([...defaults.exclude, ...(entry?.exclude ?? [])])],
  };
}

/**
 * Checks a name of a project inside a store. It becomes part of a branch name.
 *
 * @param name - The name.
 * @returns Whether it is accepted.
 */
export function isProjectName(name: string): boolean {
  return (
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name) &&
    !name.includes('..') &&
    !name.endsWith('.') &&
    !name.toLowerCase().endsWith('.lock')
  );
}

/**
 * Checks a URL that is going to be saved: not empty, not an option of Git and
 * without a password or a token.
 *
 * @param url - The URL or local path.
 * @returns What is wrong with it, or `null`. The answer never repeats the URL.
 */
export function urlProblem(url: string): string | null {
  if (url.trim() === '' || url.startsWith('-') || /[\u0000-\u001f\u007f-\u009f]/.test(url)) {
    return 'is not a URL';
  }
  const web = /^https?:\/\/[^/?#]*@/i.test(url);
  const password = /^[a-z][a-z0-9+.-]*:\/\/[^/?#@:]*:[^/?#]*@/i.test(url);
  const query = /^[a-z][a-z0-9+.-]*:\/\/[^?#]*[?#]/i.test(url);
  return web || password || query
    ? 'holds credentials or a query; remove them and use a Git credential helper'
    : null;
}

/**
 * Reads the content of `sharedgraph.yml`. Unknown keys are errors.
 *
 * @param text - The YAML document.
 * @returns The configuration, with the defaults filled in.
 * @throws {@link SharedgraphError} `config.invalid`, naming the key that is wrong.
 */
export function parseStoreConfig(text: string): StoreConfig {
  const file = 'sharedgraph.yml';
  const root = mapping(document(text, file), file, [
    'version',
    'defaults',
    'projects',
    'signatures',
    'allow',
  ]);
  if (root.version !== 1) throw wrong(file, 'version must be 1');
  const defaults = mapping(root.defaults ?? {}, `${file}: defaults`, [
    'engine',
    'model',
    'exclude',
  ]);
  const projects: Record<string, ProjectEntry> = {};
  const seen = new Set<string>();
  for (const [name, value] of Object.entries(
    mapping(root.projects ?? {}, `${file}: projects`, null),
  )) {
    const at = `${file}: projects.${clean(name)}`;
    if (!isProjectName(name)) {
      throw wrong(at, 'a project name holds letters, digits, ".", "_" and "-"');
    }
    if (seen.has(name.toLowerCase())) throw wrong(at, 'two names differ only in case');
    seen.add(name.toLowerCase());
    projects[name] = entry(value, at);
  }
  const config: StoreConfig = {
    version: 1,
    defaults: {
      engine: defaults.engine === undefined ? 'graphify' : engine(defaults.engine, file),
      model: defaults.model === undefined ? 'none' : model(defaults.model, `${file}: defaults`),
      exclude:
        defaults.exclude === undefined ? [] : patterns(defaults.exclude, `${file}: defaults`),
    },
    projects,
  };
  if (root.signatures !== undefined) config.signatures = policy(root.signatures, file);
  if (root.allow !== undefined) config.allow = fingerprints(root.allow, `${file}: allow`);
  return config;
}

/**
 * Writes a store configuration as YAML.
 *
 * @param config - The configuration.
 * @returns The document.
 * @throws {@link SharedgraphError} `config.invalid` when it would not be read back.
 */
export function formatStoreConfig(config: StoreConfig): string {
  const text = stringify(config, { lineWidth: 0 });
  parseStoreConfig(text);
  return text;
}

/**
 * Reads `config.yml` from the Sharedgraph home folder.
 *
 * @returns The configuration, empty when the file does not exist.
 * @throws {@link SharedgraphError} `config.invalid`.
 */
export async function readUserConfig(): Promise<UserConfig> {
  const path = join(home(), 'config.yml');
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, stores: {} };
    throw new SharedgraphError('config.invalid', `Cannot read ${path}.`, { cause: error });
  }
  return userConfig(document(text, path), path);
}

/**
 * Replaces `config.yml` in the Sharedgraph home folder.
 *
 * @param config - The configuration.
 * @throws {@link SharedgraphError} `config.invalid` when it is not valid.
 */
export async function writeUserConfig(config: UserConfig): Promise<void> {
  const path = join(home(), 'config.yml');
  const checked = userConfig(config, path);
  await mkdir(home(), PRIVATE_FOLDER);
  const temporary = `${path}.${randomUUID()}`;
  try {
    await writeFile(temporary, stringify(checked, { lineWidth: 0 }), { mode: 0o600 });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

function userConfig(value: unknown, file: string): UserConfig {
  const root = mapping(value, file, ['version', 'stores', 'engines', 'signing']);
  if (root.version !== 1) throw wrong(file, 'version must be 1');
  const stores: Record<string, string> = {};
  for (const [name, url] of Object.entries(mapping(root.stores ?? {}, `${file}: stores`, null))) {
    const at = `${file}: stores.${clean(name)}`;
    if (!/^[^/\s]+(?:\/[^/\s]+)+$/.test(name)) throw wrong(at, 'the key must be host/owner');
    stores[name.toLowerCase()] = address(url, at);
  }
  const config: UserConfig = { version: 1, stores };
  if (root.signing !== undefined) config.signing = signing(root.signing, `${file}: signing`);
  if (root.engines === undefined) return config;
  const engines: Record<string, string> = {};
  for (const [id, command] of Object.entries(mapping(root.engines, `${file}: engines`, null))) {
    if (typeof command !== 'string' || !isAbsolute(command)) {
      throw wrong(`${file}: engines.${clean(id)}`, 'must be the absolute path of an executable');
    }
    engines[engine(id, file)] = command;
  }
  return { ...config, engines };
}

function signing(value: unknown, at: string): SigningConfig {
  const source = mapping(value, at, ['key', 'policy', 'policies', 'signers']);
  const result: SigningConfig = {};
  if (source.key !== undefined) {
    if (typeof source.key !== 'string' || !isAbsolute(source.key)) {
      throw wrong(`${at}.key`, 'must be the absolute path of an SSH key');
    }
    result.key = source.key;
  }
  if (source.policy !== undefined) result.policy = policy(source.policy, at);
  if (source.policies !== undefined) {
    result.policies = {};
    for (const [owner, chosen] of Object.entries(
      mapping(source.policies, `${at}.policies`, null),
    )) {
      const key = `${at}.policies.${clean(owner)}`;
      if (!/^[^/\s]+(?:\/[^/\s]+)+$/.test(owner)) throw wrong(key, 'the key must be host/owner');
      result.policies[owner.toLowerCase()] = policy(chosen, key);
    }
  }
  if (source.signers !== undefined) {
    result.signers = {};
    for (const [name, key] of Object.entries(mapping(source.signers, `${at}.signers`, null))) {
      const where = `${at}.signers.${clean(name)}`;
      if (!SIGNER.test(name)) {
        throw wrong(where, 'a signer name holds letters, digits, ".", "_", "@" and "-"');
      }
      const found = typeof key === 'string' ? PUBLIC_KEY.exec(key.trim())?.[1] : undefined;
      if (!found) throw wrong(where, 'must be an SSH public key');
      result.signers[name] = found;
    }
  }
  return result;
}

function policy(value: unknown, at: string): SignaturePolicy {
  const found = SIGNATURE_POLICIES.find((known) => known === value);
  if (!found) {
    throw wrong(at, `signature policy must be one of ${SIGNATURE_POLICIES.join(', ')}`);
  }
  return found;
}

function fingerprints(value: unknown, at: string): string[] {
  const valid =
    Array.isArray(value) &&
    value.every((item) => typeof item === 'string' && FINGERPRINT.test(item));
  if (!valid) throw wrong(at, 'must be a list of fingerprints as verify prints them');
  return value as string[];
}

/**
 * Whether a value can be the name of a branch.
 *
 * @param value - The name.
 * @returns Whether Git would accept it as a branch name.
 */
export function isBranchName(value: string): boolean {
  return /^(?![-/])(?!.*(?:\.\.|@\{|\/\/))[^\u0000-\u0020\u007f~^:?*[\\]+(?<![/.])$/.test(value);
}

function entry(value: unknown, at: string): ProjectEntry {
  const source = mapping(value, at, ['url', 'branch', 'engine', 'model', 'exclude']);
  const branch = source.branch;
  if (typeof branch !== 'string' || !isBranchName(branch)) {
    throw wrong(at, 'branch must be a branch name');
  }
  const result: ProjectEntry = { url: address(source.url, `${at}.url`), branch };
  if (source.engine !== undefined) result.engine = engine(source.engine, at);
  if (source.model !== undefined) result.model = model(source.model, at);
  if (source.exclude !== undefined) result.exclude = patterns(source.exclude, at);
  return result;
}

function address(value: unknown, at: string): string {
  if (typeof value !== 'string') throw wrong(at, 'must be a URL');
  const problem = urlProblem(value);
  if (problem) throw wrong(at, problem);
  return value;
}

function engine(value: unknown, at: string): string {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9-]*$/.test(value)) {
    throw wrong(at, 'engine must be an engine id');
  }
  return value;
}

function model(value: unknown, at: string): ModelPolicy {
  const found = MODEL_POLICIES.find((policy) => policy === value);
  if (!found) throw wrong(at, `model must be one of ${MODEL_POLICIES.join(', ')}`);
  return found;
}

function patterns(value: unknown, at: string): string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string' && item !== '')) {
    throw wrong(at, 'exclude must be a list of patterns');
  }
  return value as string[];
}

function document(text: string, file: string): unknown {
  try {
    return parse(text, { maxAliasCount: 0 });
  } catch (error) {
    const reason = error instanceof Error ? (error.message.split('\n')[0] ?? '') : '';
    throw wrong(file, `invalid YAML: ${clean(reason.replace(/:$/, ''))}`);
  }
}

function mapping(value: unknown, at: string, keys: string[] | null): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw wrong(at, 'must be a mapping');
  }
  const unknown = keys && Object.keys(value).find((key) => !keys.includes(key));
  if (unknown !== null && unknown !== undefined) {
    throw wrong(at, `unknown key "${clean(unknown)}"; expected ${(keys as string[]).join(', ')}`);
  }
  return value as Record<string, unknown>;
}

function wrong(at: string, problem: string): SharedgraphError {
  return new SharedgraphError('config.invalid', `${at}: ${problem}`);
}
