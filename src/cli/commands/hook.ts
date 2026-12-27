import type { Command } from '../../types/index.js';

export const sessionStart: Command = {
  name: 'hook session-start',
  usage: 'hook session-start',
  summary: 'What a coding agent is told when a session starts; it never fails',
  options: {},
  positionals: [0, 0],
  example: 'sharedgraph hook session-start',
  async run({ cwd }) {
    const session = await import('../../agents/session.js');
    const text = (await session.sessionStart(cwd)).trimEnd();
    return { data: { text }, lines: text ? text.split('\n') : [] };
  },
};
