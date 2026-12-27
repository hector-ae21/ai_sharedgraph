import { readUserConfig } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { clean } from '../core/text.js';
import type { Engine } from '../types/index.js';
import { createGraphifyEngine } from './graphify.js';

/**
 * The engine with an id, set up with the executable that `config.yml` names for it.
 *
 * @param id - Engine id.
 * @returns The engine.
 * @throws {@link SharedgraphError} `engine.missing` for an unknown id.
 */
export async function getEngine(id: string): Promise<Engine> {
  if (id !== 'graphify') {
    throw new SharedgraphError('engine.missing', `Unknown engine "${clean(id)}".`, {
      hint: 'The available engine is graphify.',
    });
  }
  const command = (await readUserConfig()).engines?.[id];
  return createGraphifyEngine(command === undefined ? {} : { command });
}
