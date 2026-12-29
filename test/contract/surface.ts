import { readdirSync, readFileSync } from 'node:fs';
import { agents } from '../../src/agents/index.js';
import { CI_PLATFORMS } from '../../src/ci/jobs.js';
import { commands } from '../../src/cli/commands/index.js';
import { HELD_OUT, MODES } from '../../src/cli/commands/measure.js';
import { DEFAULT_DEPTH, DEFAULT_LIMIT } from '../../src/cli/commands/query.js';
import { PARALLEL } from '../../src/cli/commands/sync.js';
import { MODEL_POLICIES, SIGNATURE_POLICIES } from '../../src/core/config.js';
import { exitCodeFor, SharedgraphError } from '../../src/core/errors.js';
import { HANDSHAKE, MODERN } from '../../src/mcp/server.js';
import { described, tools } from '../../src/mcp/tools.js';
import { MAX_FILE_BYTES } from '../../src/storage/bundle.js';
import { GRAPHS_BRANCH, encodeBranch } from '../../src/storage/layout.js';
import type { ErrorCode } from '../../src/types/index.js';
import type { Surface } from './diff.js';
import { answers, declarations, exportedType, literals, readSources, shape } from './types.js';

const COMMANDS = 'src/cli/commands';
const TYPES = 'src/types/index.ts';

/** A copy without the texts that describe things to people. */
function undescribed(value: unknown): Surface {
  if (Array.isArray(value)) return value.map(undescribed);
  if (typeof value !== 'object' || value === null) return value as Surface;
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key, held]) => !['description', 'title', '$id'].includes(key) || typeof held !== 'string',
      )
      .map(([key, held]) => [key, undescribed(held)]),
  );
}

/** Everything the public contract promises, as the code has it now. */
export function surface(): Surface {
  const sources = readSources();
  const format = (path: string, name: string): Surface =>
    shape(sources, [exportedType(sources, path, name)], true);
  const errorCodes = literals(sources, TYPES, 'ErrorCode') as ErrorCode[];
  const files = readdirSync(COMMANDS)
    .filter((name) => name !== 'index.ts')
    .map((name) => `${COMMANDS}/${name}`);
  const answered = answers(sources, files);
  const missing = commands.filter(({ name }) => !Object.hasOwn(answered, name));
  if (missing.length) throw new Error(`No answer was read for ${missing[0]?.name}.`);
  const data = Object.fromEntries(
    Object.entries(answered).map(([name, answer]) => [name, answer.data]),
  );
  return {
    cli: {
      commands: Object.fromEntries(
        commands.map(({ name, positionals: [least, most], options }) => [
          name,
          {
            positionals: {
              least,
              most: most === Number.MAX_SAFE_INTEGER ? 'any' : most,
            },
            options: Object.fromEntries(
              Object.entries(options).map(([option, { type, multiple, aliases }]) => [
                option,
                { type, multiple: multiple ?? false, aliases: [...(aliases ?? [])] },
              ]),
            ),
          },
        ]),
      ),
      values: {
        '--agent': agents().map(({ name }) => name),
        '--ci': [...CI_PLATFORMS],
        '--held-out': [...HELD_OUT],
        '--mode': [...MODES],
        '--model': [...MODEL_POLICIES],
      },
      defaults: { '--depth': DEFAULT_DEPTH, '--limit': DEFAULT_LIMIT, '--max': PARALLEL },
    },
    errors: {
      exitCodes: Object.fromEntries([
        ...errorCodes.map((code) => [code, exitCodeFor(new SharedgraphError(code, ''))]),
        ['unexpected', exitCodeFor(new Error(''))],
      ]) as Surface,
      commandExitCodes: Object.fromEntries(
        Object.entries(answered).map(([name, answer]) => [name, answer.exits.map(String)]),
      ),
      verifyCodes: literals(sources, TYPES, 'VerifyCode'),
      secretKinds: literals(sources, TYPES, 'SecretKind'),
    },
    json: { ...data, error: format(TYPES, 'ErrorAnswer') },
    mcp: {
      protocols: [MODERN, ...HANDSHAKE],
      tools: Object.fromEntries(
        tools.map((tool) => {
          const { inputSchema, annotations } = described(tool);
          return [tool.name, undescribed({ inputSchema, annotations })];
        }),
      ),
    },
    files: {
      'sharedgraph.yml': format(TYPES, 'StoreConfig'),
      'config.yml': format(TYPES, 'UserConfig'),
      'meta.json': format(TYPES, 'GraphMeta'),
      'graph.json.gz': format(TYPES, 'Graph'),
      'build.json': format('src/measure/types.ts', 'GraphRecord'),
      values: {
        modelPolicies: [...MODEL_POLICIES],
        signaturePolicies: [...SIGNATURE_POLICIES],
        graphBranch: 'graph/<project>',
        graphsBranch: GRAPHS_BRANCH,
        branchFolder: encodeBranch('release/1.0') as string,
      },
      bundle: { ...MAX_FILE_BYTES },
    },
    schemas: Object.fromEntries(
      readdirSync('schemas').map((name) => [
        name,
        undescribed(JSON.parse(readFileSync(`schemas/${name}`, 'utf8'))),
      ]),
    ),
    exports: declarations(sources, 'src/index.ts'),
  };
}
