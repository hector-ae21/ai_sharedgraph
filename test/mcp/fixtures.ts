import { PassThrough } from 'node:stream';
import { currentProject } from '../../src/core/project.js';
import { serve } from '../../src/mcp/server.js';
import { localCopy } from '../agents/fakes.js';
import { folder, project } from '../support/sandbox.js';

export const SOURCE = 'export function helper() {}\nexport function main() {\n  helper();\n}\n';

/** A project whose local graph says that `main` calls `helper`. */
export async function graphed(name: string): Promise<string> {
  const root = project(`https://example.invalid/acme/${name}.git`, { 'src/app.js': SOURCE });
  const found = await currentProject(root);
  if (!found) throw new Error('the fixture is not a project');
  const node = (id: string, line: number): object => ({
    id,
    label: `${id}()`,
    source_file: 'src/app.js',
    source_location: `L${line}`,
    _callable: true,
  });
  const call = { source: 'main', target: 'helper', relation: 'calls' };
  localCopy(found.id, found.head, new Date(), {
    nodes: [node('helper', 1), node('main', 2)],
    edges: [{ ...call, source_file: 'src/app.js', source_location: 'L3' }],
  });
  return root;
}

export type Message = Record<string, any>;

/** The `_meta` of a request of the per-request revision. */
export function meta(capabilities: object = {}, version = '2026-07-28'): object {
  return {
    'io.modelcontextprotocol/protocolVersion': version,
    'io.modelcontextprotocol/clientCapabilities': capabilities,
  };
}

/** A server on two streams, with what it wrote and a way to wait for an answer. */
export function client(cwd: string = folder()) {
  const input = new PassThrough();
  const output = new PassThrough();
  const received: Message[] = [];
  const waiting: (() => void)[] = [];
  let buffer = '';
  output.setEncoding('utf8');
  output.on('data', (chunk: string) => {
    const parts = (buffer + chunk).split('\n');
    buffer = parts.pop() as string;
    received.push(...parts.map((line) => JSON.parse(line) as Message));
    for (const wake of waiting.splice(0)) wake();
  });
  const done = serve({ input, output, cwd });
  const write = (text: string): void => void input.write(text);
  const send = (message: object): void =>
    write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const until = async (match: (message: Message) => boolean): Promise<Message> => {
    for (;;) {
      const found = received.find(match);
      if (found) return found;
      await new Promise<void>((wake) => waiting.push(wake));
    }
  };
  let next = 0;
  return {
    input,
    output,
    received,
    done,
    write,
    send,
    until,
    async request(method: string, params?: object): Promise<Message> {
      const id = (next += 1);
      send({ id, method, ...(params ? { params } : {}) });
      return until((message) => message['id'] === id && !message['method']);
    },
    async close(): Promise<void> {
      input.end();
      await done;
    },
  };
}
