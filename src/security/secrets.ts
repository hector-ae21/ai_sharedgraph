import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { SharedgraphError } from '../core/errors.js';
import { readBounded } from '../core/files.js';
import { clean } from '../core/text.js';
import {
  BundleError,
  MAX_EXPANDED_BYTES,
  MAX_FILE_BYTES,
  parseGraphJson,
} from '../storage/bundle.js';
import type { SecretFinding, SecretKind } from '../types/index.js';

const SHOWN = 20;

/** Secrets with a format of their own. None of them can be allowed. */
const KNOWN: readonly (readonly [SecretKind, RegExp])[] = [
  [
    'private-key',
    /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]{0,300}?[A-Za-z0-9+/]{40,}/g,
  ],
  ['private-key', /PuTTY-User-Key-File-\d[\s\S]{0,2000}?Private-Lines:/g],
  ['aws-access-key', /\b(?:AKIA|ASIA)(?![0-9A-Z]{9}EXAMPLE\b)[0-9A-Z]{16}\b/g],
  ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/g],
  ['gitlab-token', /\bglpat-[A-Za-z0-9_-]{20,}/g],
  ['slack-token', /\bxox[abprs]-(?=[A-Za-z0-9-]*\d{6})[A-Za-z0-9-]{20,}/g],
  ['slack-token', /https:\/\/hooks\.slack\.com\/services\/T\w{6,}\/B\w{6,}\/\w{20,}/g],
  ['google-api-key', /\bAIza[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/g],
  ['anthropic-api-key', /\bsk-ant-(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{32,}/g],
  ['openai-api-key', /\bsk-(?:proj-|svcacct-)?(?=[A-Za-z0-9_-]*\d)(?!ant-)[A-Za-z0-9_-]{40,}/g],
  ['stripe-key', /\b[rs]k_live_[A-Za-z0-9]{24,}/g],
  ['npm-token', /\bnpm_[A-Za-z0-9]{36}\b/g],
  ['pypi-token', /\bpypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,}/g],
  ['sendgrid-key', /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g],
];

const TOKEN_WEB = /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}/dg;
const URL_PASSWORD =
  /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s/:@"'<>]{0,100}:([^\s/@"'<>]{1,200})@[^\s/"'<>]+/dgi;
const SENSITIVE =
  /pass(?:word|wd|phrase)|secret|token|credential|(?:api|access|auth|private)[_-]?key|\bpwd\b/i;
const ASSIGNMENT =
  /(?<![A-Za-z0-9])([A-Za-z0-9_.-]{0,60}(?:pass(?:word|wd|phrase)|secret|token|credential|api[_-]?key|access[_-]?key|auth[_-]?key|private[_-]?key|pwd)[A-Za-z0-9_.-]{0,60})["'`]?\s{0,8}(?::=|=>|=|(?<!:):(?!:))\s{0,8}(?:"([^"\n]{8,200})"|'([^'\n]{8,200})'|`([^`\n]{8,200})`|([^\s"'`,;()[\]{}<>]{8,200}))/dgi;

const PLACEHOLDER =
  /^[$<{%[(*]|\$\{|\{\{|\.\.\.|x{4,}|\*{3,}|example|sample|dummy|placeholder|changeme|redacted|your[_-]/i;
const PLAIN_PASSWORD = /^(?:password|passwd|pass|pwd|secret|token|key)$/i;

interface Span {
  start: number;
  end: number;
  kind: SecretKind;
  name: string;
}

/** How random a value looks, in bits for each character. */
function entropy(value: string): number {
  const counts = new Map<string, number>();
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) {
    const share = count / value.length;
    bits -= share * Math.log2(share);
  }
  return bits;
}

/** Whether a value assigned to a sensitive name looks like a secret and not like code. */
function looksSecret(value: string): boolean {
  return (
    value.length >= 8 &&
    !/\s/.test(value) &&
    !PLACEHOLDER.test(value) &&
    !value.includes('://') &&
    !/^\.{0,2}[\\/]/.test(value) &&
    !/^[A-Za-z]+(?:[._-][A-Za-z]+)*$/.test(value) &&
    !/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(value) &&
    !/^[A-Za-z_$][\w$]*(?:(?:\.|->|::)[A-Za-z_$][\w$]*)+$/.test(value) &&
    /[A-Za-z]/.test(value) &&
    /[^A-Za-z_.-]/.test(value) &&
    entropy(value) >= 3
  );
}

function spans(text: string): Span[] {
  const found: Span[] = [];
  const add = (kind: SecretKind, start: number, end: number, name = ''): void => {
    if (!found.some((span) => start < span.end && end > span.start)) {
      found.push({ start, end, kind, name });
    }
  };
  for (const [kind, pattern] of KNOWN) {
    for (const match of text.matchAll(pattern)) {
      add(kind, match.index, match.index + match[0].length);
    }
  }
  for (const match of text.matchAll(TOKEN_WEB)) {
    add('json-web-token', ...(match.indices?.[0] as [number, number]));
  }
  for (const match of text.matchAll(URL_PASSWORD)) {
    const value = match[1] as string;
    if (PLACEHOLDER.test(value) || PLAIN_PASSWORD.test(value)) continue;
    add('url-credentials', ...(match.indices?.[1] as [number, number]));
  }
  for (const match of text.matchAll(ASSIGNMENT)) {
    const group = [2, 3, 4, 5].find((index) => match[index] !== undefined) as number;
    if (!looksSecret(match[group] as string)) continue;
    const [start, end] = match.indices?.[group] as [number, number];
    add('assigned-secret', start, end, (match[1] as string).toLowerCase());
  }
  return found.sort((left, right) => left.start - right.start);
}

function masked(text: string, found: Span[]): string {
  let result = '';
  let from = 0;
  for (const { start, end } of found) {
    result += `${text.slice(from, start)}***`;
    from = end;
  }
  return result + text.slice(from);
}

const MAX_DEPTH = 128;

/**
 * Collects the findings of one graph. A fingerprint is made of the project, the
 * file, the kind, the assigned name, the source file and the text around the
 * secret with every secret masked, so that no value can be worked out from it.
 */
class Collector {
  readonly findings = new Map<string, SecretFinding>();

  constructor(private readonly project: string) {}

  text(file: SecretFinding['file'], text: string, source?: string): void {
    const found = spans(text);
    if (!found.length) return;
    const context = masked(text, found);
    for (const { kind, name } of found) this.add(file, kind, name, context, source);
  }

  add(
    file: SecretFinding['file'],
    kind: SecretKind,
    name: string,
    context: string,
    source?: string,
  ): void {
    const origin = source === undefined ? '' : masked(source, spans(source));
    const fingerprint = `sg1-${createHash('sha256')
      .update(JSON.stringify([this.project, file, kind, name, origin, context]))
      .digest('hex')
      .slice(0, 32)}`;
    const allowable = !KNOWN.some(([known]) => known === kind);
    this.findings.set(fingerprint, {
      file,
      kind,
      ...(origin ? { source: origin } : {}),
      ...(allowable ? { fingerprint } : {}),
    });
  }

  json(file: SecretFinding['file'], value: unknown, source?: string, depth = 0): void {
    if (typeof value === 'string') return this.text(file, value, source);
    if (value === null || typeof value !== 'object') return;
    if (depth > MAX_DEPTH) throw new BundleError(`${file} is nested too deeply`, 'format');
    if (Array.isArray(value)) {
      for (const item of value) this.json(file, item, source, depth + 1);
      return;
    }
    const named = (value as { source_file?: unknown }).source_file;
    const origin = typeof named === 'string' && named ? named : source;
    for (const [key, item] of Object.entries(value)) {
      this.text(file, key, origin);
      if (typeof item === 'string' && SENSITIVE.test(key) && looksSecret(item)) {
        this.add(file, 'assigned-secret', key.toLowerCase(), '***', origin);
      }
      this.json(file, item, origin, depth + 1);
    }
  }
}

/**
 * Looks for secrets in the files of a graph: keys and tokens of known formats,
 * private keys, URLs with a password and random values assigned to names such as
 * password, token or secret.
 *
 * @param dir - Folder of a bundle that was verified.
 * @param project - Name of the project inside the store.
 * @returns The findings, one for each place and kind.
 */
export async function scanBundle(dir: string, project: string): Promise<SecretFinding[]> {
  const collector = new Collector(project);
  const read = async (file: SecretFinding['file']): Promise<Buffer | null> =>
    readBounded(`${dir}/${file}`, MAX_FILE_BYTES[file]).catch(() => null);
  const graph = await read('graph.json.gz');
  if (graph) {
    const text = gunzipSync(graph, { maxOutputLength: MAX_EXPANDED_BYTES });
    collector.json('graph.json.gz', parseGraphJson(text));
  }
  const report = await read('report.md');
  if (report) {
    const lines = report.toString('utf8');
    for (const [kind, pattern] of KNOWN.slice(0, 2)) {
      for (const _ of lines.matchAll(pattern)) collector.add('report.md', kind, '', '***');
    }
    for (const line of lines.split(/\r?\n/)) collector.text('report.md', line);
  }
  const meta = await read('meta.json');
  if (meta) collector.json('meta.json', JSON.parse(meta.toString('utf8')));
  return [...collector.findings.values()];
}

/**
 * The findings that stop a publication: every known key or token, and the rest
 * unless the store allows its place.
 *
 * @param findings - What the scan found.
 * @param allow - Fingerprints listed under `allow` in the store.
 * @returns The findings that are not allowed.
 */
export function notAllowed(findings: SecretFinding[], allow: string[] = []): SecretFinding[] {
  return findings.filter(
    ({ fingerprint }) => fingerprint === undefined || !allow.includes(fingerprint),
  );
}

/**
 * One line that says where a finding is, without any of its value.
 *
 * @param finding - The finding.
 * @returns The line.
 */
export function describeSecret({ file, kind, source, fingerprint }: SecretFinding): string {
  const origin = source === undefined ? '' : ` (${clean(source)})`;
  return `${kind} in ${file}${origin}${fingerprint ? ` [${fingerprint}]` : ''}`;
}

/**
 * Stops the publication of a graph that holds a secret.
 *
 * @param dir - Folder of the bundle.
 * @param project - Name of the project inside the store.
 * @param allow - Fingerprints listed under `allow` in the store.
 * @throws {@link SharedgraphError} `secrets.found`, naming files and kinds.
 */
export async function assertNoSecrets(
  dir: string,
  project: string,
  allow: string[] = [],
): Promise<void> {
  const found = notAllowed(await scanBundle(dir, project), allow);
  if (!found.length) return;
  const more = found.length > SHOWN ? `; and ${found.length - SHOWN} more` : '';
  throw new SharedgraphError(
    'secrets.found',
    `The graph of ${project} holds what looks like secrets: ${found.slice(0, SHOWN).map(describeSecret).join('; ')}${more}.`,
    {
      hint: found.every(({ fingerprint }) => fingerprint)
        ? 'Remove them from the project, or list the fingerprints of false alarms under allow in sharedgraph.yml.'
        : 'Remove them from the project and revoke them; keys and known tokens cannot be allowed.',
    },
  );
}
