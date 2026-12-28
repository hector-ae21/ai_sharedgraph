import { readUserConfig } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { clean } from '../core/text.js';
import type { Engine, EngineJob } from '../types/index.js';
import { CODEBASE_MEMORY_JOB, createCodebaseMemoryEngine } from './codebase-memory.js';
import { GRAPHIFY_JOB, createGraphifyEngine } from './graphify.js';

const ENGINES = {
  graphify: { create: createGraphifyEngine, job: GRAPHIFY_JOB },
  'codebase-memory-mcp': { create: createCodebaseMemoryEngine, job: CODEBASE_MEMORY_JOB },
};

/**
 * The engine with an id, set up with the executable that `config.yml` names for it.
 *
 * @param id - Engine id.
 * @returns The engine.
 * @throws {@link SharedgraphError} `engine.missing` for an unknown id.
 */
export async function getEngine(id: string): Promise<Engine> {
  const { create } = registered(id);
  const command = (await readUserConfig()).engines?.[id];
  return create(command === undefined ? {} : { command });
}

/**
 * How a scheduled job installs the engine with an id.
 *
 * @param id - Engine id.
 * @returns The steps.
 * @throws {@link SharedgraphError} `engine.missing` for an unknown id.
 */
export function engineJob(id: string): EngineJob {
  return registered(id).job;
}

function registered(id: string): (typeof ENGINES)[keyof typeof ENGINES] {
  if (!Object.hasOwn(ENGINES, id)) {
    throw new SharedgraphError('engine.missing', `Unknown engine "${clean(id)}".`, {
      hint: `The available engines are ${Object.keys(ENGINES).join(' and ')}.`,
    });
  }
  return ENGINES[id as keyof typeof ENGINES];
}
