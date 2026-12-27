import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../../src/core/exec.js';
import { createGraphifyEngine } from '../../src/engines/graphify.js';
import type { Engine } from '../../src/types/index.js';
import { fakeCommand, onPath } from '../agents/fakes.js';
import { folder, gitIn, project } from '../support/sandbox.js';

/** A graphify that writes a fixed graph, started through Node without a shell. */
export function fakeEngine(): Engine {
  const script = join(folder(), 'graphify.cjs');
  writeFileSync(
    script,
    `const fs = require('node:fs'), path = require('node:path');
const args = process.argv.slice(2);
if (args[0] === '--version') console.log('graphify 0.9.134');
if (args[0] === 'extract') {
  const out = path.join(args[args.indexOf('--out') + 1], 'graphify-out');
  fs.mkdirSync(out, { recursive: true });
  const nodes = [{ id: 'a', label: 'main()', source_file: 'src/app.js', source_location: 'L1' }];
  fs.writeFileSync(path.join(out, 'graph.json'), JSON.stringify({ nodes, links: [] }));
}`,
  );
  return createGraphifyEngine({
    command: process.execPath,
    exec: (command, args, options) => run(command, [script, ...args], options),
  });
}

/**
 * A repository that is cloned over SSH from this computer, so that tests use no
 * network. `GIT_SSH_COMMAND` points at a stand-in until `restore` runs.
 */
export function remoteRepository(name: string): {
  url: string;
  commit: string;
  restore: () => void;
} {
  const source = project(`https://example.invalid/acme/${name}.git`);
  const commit = gitIn(source, 'rev-parse', 'HEAD');
  const script = join(folder(), 'ssh.cjs');
  writeFileSync(
    script,
    `const { spawnSync } = require('node:child_process');
const result = spawnSync('git', ['upload-pack', ${JSON.stringify(source)}], { stdio: 'inherit' });
process.exit(result.status ?? 1);`,
  );
  const quoted = (value: string): string => `'${value.replace(/\\/g, '/')}'`;
  const before = process.env.GIT_SSH_COMMAND;
  process.env.GIT_SSH_COMMAND = `${quoted(process.execPath)} ${quoted(script)}`;
  process.env.GIT_SSH_VARIANT = 'ssh';
  return {
    url: `ssh://git@example.invalid/acme/${name}.git`,
    commit,
    restore: () => {
      if (before === undefined) delete process.env.GIT_SSH_COMMAND;
      else process.env.GIT_SSH_COMMAND = before;
      delete process.env.GIT_SSH_VARIANT;
    },
  };
}

/** A `claude` that records its arguments and answers in `stream-json`. */
export function fakeClaude(): { seen: string; restore: () => void } {
  const path = onPath();
  const seen = join(path.dir, 'seen.jsonl');
  fakeCommand(path.dir, 'sharedgraph', '');
  fakeCommand(
    path.dir,
    'claude',
    `const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ args, cwd: process.cwd(), home: process.env.SHAREDGRAPH_HOME }) + '\\n');
const out = (event) => console.log(JSON.stringify(event));
const use = (id, name) => ({ type: 'tool_use', id, name });
out({ type: 'system', subtype: 'init' });
out({ type: 'assistant', message: { content: [use('1', 'Grep'), use('2', 'Read')] } });
out({ type: 'assistant', message: { content: [use('2', 'Read'), use('3', 'Read')] } });
const usage = { input_tokens: 1, cache_creation_input_tokens: 2, cache_read_input_tokens: 3, output_tokens: 4 };
if (args[1].startsWith('fail')) {
  out({ type: 'result', is_error: true, subtype: 'error_max_budget_usd', total_cost_usd: 0.01, usage });
  process.exit(1);
}
out({ type: 'result', result: 'Found them.\\n["createMany()", "Batch.other"]', num_turns: 2, total_cost_usd: 0.02, usage });`,
  );
  return { seen, restore: path.restore };
}
