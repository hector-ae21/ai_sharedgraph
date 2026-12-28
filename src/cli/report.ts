import { SharedgraphError } from '../core/errors.js';
import { clean, redact } from '../core/text.js';
import type { ErrorAnswer, ErrorCode } from '../types/index.js';

const ISSUES = 'https://github.com/hector-ae21/ai_sharedgraph/issues';

const HINTS: Record<ErrorCode, string> = {
  'usage.invalid': 'Run sharedgraph --help.',
  'config.invalid': 'Fix the file and run the command again.',
  'project.unknown': 'Run it inside a Git repository with an origin remote.',
  'store.missing': 'Create one with sharedgraph init.',
  'store.denied': 'Check your Git access to the store.',
  'store.conflict': 'Someone else changed the store; run the command again.',
  'store.offline': 'Check the network and run the command again.',
  'graph.missing': 'Build and publish one, or search the text of the project.',
  'graph.corrupt': 'Publish the graph again, or delete the local copy and pull.',
  'graph.version': 'Update Sharedgraph.',
  'secrets.found': 'Remove the secrets from the project and publish again.',
  'signature.missing': 'Publish the graph again with a signing key.',
  'signature.invalid': 'Do not use the graph; publish it again.',
  'signature.untrusted': 'Add the signer to signing.signers in config.yml, if you trust it.',
  'signature.replayed': 'Publish a new build of the graph.',
  'signature.unavailable': 'Check that ssh-keygen and the key work.',
  'engine.missing': 'Install the engine, or set its path under engines in config.yml.',
  'engine.unsupported': 'Install a supported version of the engine.',
  'engine.failed': 'Run sharedgraph doctor and read the message above.',
  'model.denied': 'Run it again with --yes to agree.',
  'agent.failed': 'Check that the coding agent runs, then try again.',
  'lock.busy': 'Wait for the other command to finish.',
  'git.failed': 'Run sharedgraph doctor and check your Git access.',
};

/**
 * A failure as data: its code, what happened and what to do, with no control
 * characters or credentials.
 *
 * @param error - The failure.
 * @returns The answer of `--json`.
 */
export function errorAnswer(error: unknown): ErrorAnswer {
  const one = (text: string): string => redact(clean(text));
  if (error instanceof SharedgraphError) {
    const message = one(error.message);
    return { error: { code: error.code, message, hint: one(error.hint ?? HINTS[error.code]) } };
  }
  return {
    error: {
      code: 'unexpected',
      message: one(error instanceof Error ? error.message : String(error)),
      hint: `If this happens again, report it at ${ISSUES}`,
    },
  };
}

/**
 * A failure as the lines that tell about it.
 *
 * @param error - The failure.
 * @returns Two lines.
 */
export function errorLines(error: unknown): string[] {
  const { code, message, hint } = errorAnswer(error).error;
  return [`${code}: ${message}`, `hint: ${hint}`];
}
