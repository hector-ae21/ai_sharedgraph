import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isMap, isScalar, isSeq, parse, parseDocument, stringify, type Document } from 'yaml';
import type {
  BranchSelection,
  ModelPolicy,
  ProjectEntry,
  SignaturePolicy,
  SigningConfig,
  StoreConfig,
  UserConfig,
} from '../types/index.js';
import { SharedgraphError } from './errors.js';
import { PRIVATE_FOLDER, home, keyPath } from './paths.js';
import { clean } from './text.js';

/** Model policies, from the most to the least private. */
export const MODEL_POLICIES: readonly ModelPolicy[] = ['none', 'local', 'gemini', 'claude'];

/** Most projects a store with folders lists. */
export const MAX_PROJECTS = 5000;

/** Highest value of `maxBranches`. */
export const MAX_BRANCHES = 100;

/** Branches with a graph for each project when `maxBranches` is not set. */
export const DEFAULT_MAX_BRANCHES = 20;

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
    'groups',
    'layout',
    'owner',
    'branches',
    'maxBranches',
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
  if (root.groups !== undefined) config.groups = groups(root.groups, `${file}: groups`, projects);
  folderKeys(root, config, file);
  return config;
}

/** The keys of the folder layout, which the other layout refuses. */
function folderKeys(root: Record<string, unknown>, config: StoreConfig, file: string): void {
  if (root.layout !== undefined) {
    if (root.layout !== 'folders') throw wrong(file, 'layout must be folders');
    config.layout = 'folders';
  }
  if (config.layout === undefined) {
    const extra = ['owner', 'branches', 'maxBranches'].find((key) => root[key] !== undefined);
    const own = Object.entries(config.projects).find(
      ([, project]) => project.branches !== undefined || project.maxBranches !== undefined,
    );
    if (extra) throw wrong(file, `${extra} needs layout: folders`);
    if (own) throw wrong(`${file}: projects.${own[0]}`, 'branches need layout: folders');
    return;
  }
  if (Object.keys(config.projects).length > MAX_PROJECTS) {
    throw wrong(file, `a store holds up to ${MAX_PROJECTS} projects`);
  }
  if (root.owner !== undefined) {
    if (typeof root.owner !== 'string' || !/^[^/\s]+(?:\/[^/\s]+)+$/.test(root.owner)) {
      throw wrong(`${file}: owner`, 'must be host/owner');
    }
    config.owner = root.owner;
  }
  if (root.branches !== undefined) config.branches = selection(root.branches, file);
  if (root.maxBranches !== undefined) config.maxBranches = limit(root.maxBranches, file);
}

/**
 * Checks a value of `branches`: `protected`, or a list of branch names and patterns.
 *
 * @param value - The value.
 * @param at - Where it is, for the message.
 * @returns The selection.
 * @throws {@link SharedgraphError} `config.invalid`.
 */
export function selection(value: unknown, at: string): BranchSelection {
  if (value === 'protected') return value;
  const valid =
    Array.isArray(value) &&
    value.every((item) => typeof item === 'string' && isBranchName(item.replaceAll('*', 'x')));
  if (!valid) throw wrong(at, 'branches must be protected or a list of branch names and patterns');
  return value as string[];
}

function limit(value: unknown, at: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > MAX_BRANCHES) {
    throw wrong(at, `maxBranches must be a whole number from 1 to ${MAX_BRANCHES}`);
  }
  return value as number;
}

function groups(
  value: unknown,
  at: string,
  projects: Record<string, ProjectEntry>,
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  const seen = new Set<string>();
  for (const [name, members] of Object.entries(mapping(value, at, null))) {
    const where = `${at}.${clean(name)}`;
    if (!isProjectName(name)) {
      throw wrong(where, 'a group name holds letters, digits, ".", "_" and "-"');
    }
    if (seen.has(name.toLowerCase())) throw wrong(where, 'two names differ only in case');
    seen.add(name.toLowerCase());
    if (!Array.isArray(members) || !members.every((member) => typeof member === 'string')) {
      throw wrong(where, 'must be a list of project names');
    }
    const unknown = members.find((member) => !Object.hasOwn(projects, member));
    if (unknown !== undefined) throw wrong(where, `the store does not list ${clean(unknown)}`);
    const twice = members.find((member, index) => members.indexOf(member) !== index);
    if (twice !== undefined) throw wrong(where, `${clean(twice)} is listed twice`);
    result[name] = members;
  }
  return result;
}

/**
 * Writes a store configuration as YAML. Given the document it replaces, only
 * what differs is edited, so that comments and the order of keys stay.
 *
 * @param config - The configuration.
 * @param previous - The document it was read from.
 * @returns The document.
 * @throws {@link SharedgraphError} `config.invalid` when it would not be read back.
 */
export function formatStoreConfig(config: StoreConfig, previous?: string): string {
  const text =
    previous === undefined ? stringify(config, { lineWidth: 0 }) : edited(previous, config);
  parseStoreConfig(text);
  return text;
}

function edited(previous: string, config: StoreConfig): string {
  const document = parseDocument(previous);
  apply(document, [], parseStoreConfig(previous), config);
  return document.toString({ lineWidth: 0, flowCollectionPadding: false });
}

/** Changes a document where `after` differs from `before`, which was read from it. */
function apply(document: Document, path: string[], before: unknown, after: unknown): void {
  if (isDeepStrictEqual(before, after)) return;
  const node = document.getIn(path, true);
  if (isRecord(before) && isRecord(after) && isMap(node)) {
    if (!node.items.length) node.flow = false;
    for (const key of Object.keys(before)) {
      if (!Object.hasOwn(after, key)) document.deleteIn([...path, key]);
    }
    for (const [key, value] of Object.entries(after)) {
      if (value === undefined) continue;
      if (Object.hasOwn(before, key)) apply(document, [...path, key], before[key], value);
      else document.setIn([...path, key], document.createNode(value));
    }
    return;
  }
  if (Array.isArray(after) && isSeq(node)) {
    const kept = [...node.items];
    node.items = after.map((value) => {
      const index = kept.findIndex((item) => isScalar(item) && item.value === value);
      return index < 0 ? document.createNode(value) : kept.splice(index, 1)[0];
    });
    return;
  }
  document.setIn(path, document.createNode(after));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
  const root = mapping(value, file, ['version', 'stores', 'engines', 'signing', 'stats']);
  if (root.version !== 1) throw wrong(file, 'version must be 1');
  const stores: Record<string, string> = {};
  for (const [name, url] of Object.entries(mapping(root.stores ?? {}, `${file}: stores`, null))) {
    const at = `${file}: stores.${clean(name)}`;
    if (!/^[^/\s]+(?:\/[^/\s]+)+$/.test(name)) throw wrong(at, 'the key must be host/owner');
    stores[name.toLowerCase()] = address(url, at);
  }
  const config: UserConfig = { version: 1, stores };
  if (root.signing !== undefined) config.signing = signing(root.signing, `${file}: signing`);
  if (root.stats !== undefined) {
    if (typeof root.stats !== 'boolean') throw wrong(`${file}: stats`, 'must be true or false');
    config.stats = root.stats;
  }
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
    if (typeof source.key !== 'string' || keyPath(source.key) === undefined) {
      throw wrong(
        `${at}.key`,
        'must be an absolute path, or one that starts with ~/, of an SSH key',
      );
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
  const source = mapping(value, at, [
    'url',
    'branch',
    'engine',
    'model',
    'exclude',
    'branches',
    'maxBranches',
  ]);
  const branch = source.branch;
  if (typeof branch !== 'string' || !isBranchName(branch)) {
    throw wrong(at, 'branch must be a branch name');
  }
  const result: ProjectEntry = { url: address(source.url, `${at}.url`), branch };
  if (source.engine !== undefined) result.engine = engine(source.engine, at);
  if (source.model !== undefined) result.model = model(source.model, at);
  if (source.exclude !== undefined) result.exclude = patterns(source.exclude, at);
  if (source.branches !== undefined) result.branches = selection(source.branches, at);
  if (source.maxBranches !== undefined) result.maxBranches = limit(source.maxBranches, at);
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
