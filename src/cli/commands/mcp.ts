import type { Command } from '../../types/index.js';

export const mcp: Command = {
  name: 'mcp',
  usage: 'mcp',
  summary: 'Serve the queries to coding agents as an MCP server on standard input and output',
  options: {},
  positionals: [0, 0],
  example: 'sharedgraph mcp',
  async run({ cwd }) {
    const { serve } = await import('../../mcp/server.js');
    await serve({ cwd });
    return { data: null, lines: [], silent: true };
  },
};
