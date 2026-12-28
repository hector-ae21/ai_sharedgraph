import { createCodebaseMemoryEngine } from '../../src/engines/codebase-memory.js';
import { createGraphifyEngine } from '../../src/engines/graphify.js';
import { engineContract } from './contract.js';
import { createFakeEngine } from './fake.js';

const graphify = process.env.SHAREDGRAPH_TEST_GRAPHIFY;
const codebaseMemory = process.env.SHAREDGRAPH_TEST_CODEBASE_MEMORY;

engineContract({ id: 'fake', create: createFakeEngine, refused: ['local', 'gemini', 'claude'] });

engineContract({
  id: 'graphify',
  create: createGraphifyEngine,
  refused: [],
  ...(graphify ? { command: graphify } : {}),
  skip: graphify ? false : 'SHAREDGRAPH_TEST_GRAPHIFY is not set',
});

engineContract({
  id: 'codebase-memory-mcp',
  create: createCodebaseMemoryEngine,
  refused: ['local', 'gemini', 'claude'],
  ...(codebaseMemory ? { command: codebaseMemory } : {}),
  skip: codebaseMemory ? false : 'SHAREDGRAPH_TEST_CODEBASE_MEMORY is not set',
});
