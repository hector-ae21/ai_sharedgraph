import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { engineFailed, prepareBuild } from '../../src/engines/common.js';
import { run } from '../../src/core/exec.js';
import { SharedgraphError } from '../../src/core/errors.js';
import type { Engine } from '../../src/types/index.js';
import { folder } from '../support/sandbox.js';

const SCRIPT = `const fs = require('node:fs'), path = require('node:path');
const [first, output] = process.argv.slice(2);
if (first === '--version') { console.log('fake 1.0.0'); process.exit(0); }
const nodes = [];
const links = [];
const node = (id, label, file, line, extra = {}) =>
  nodes.push({ id, label, source_file: file, source_location: 'L' + line, ...extra });
const link = (source, relation, target, file, line) =>
  links.push({ source, target, relation, source_file: file, source_location: 'L' + line });
node('app', 'app.ts', 'src/app.ts', 1);
node('greeterFile', 'greeter.ts', 'src/greeter.ts', 1);
node('main', 'main()', 'src/app.ts', 3);
node('Greeter', 'Greeter', 'src/greeter.ts', 3, { _callable_class: true });
node('run', '.run()', 'src/greeter.ts', 4);
node('build', '.build()', 'src/greeter.ts', 8);
node('format', 'format()', 'src/format.ts', 1);
node('squeeze', 'squeeze()', 'src/format.ts', 5);
node('checkFormat', 'checkFormat()', 'test/format.test.ts', 3);
link('app', 'imports', 'greeterFile', 'src/app.ts', 1);
link('Greeter', 'method', 'run', 'src/greeter.ts', 4);
link('Greeter', 'method', 'build', 'src/greeter.ts', 8);
link('main', 'calls', 'run', 'src/app.ts', 5);
link('run', 'calls', 'build', 'src/greeter.ts', 5);
link('build', 'calls', 'format', 'src/greeter.ts', 9);
link('checkFormat', 'calls', 'format', 'test/format.test.ts', 4);
link('format', 'calls', 'squeeze', 'src/format.ts', 2);
fs.writeFileSync(path.join(output, 'graph.json'), JSON.stringify({ nodes, links }));
`;

/**
 * An engine that writes the graph of the fixture by hand, through a program it
 * starts as a real adapter does. It is what the contract asks, in its shortest form.
 */
export function createFakeEngine(options: { command?: string; exec?: typeof run } = {}): Engine {
  const exec = options.exec ?? run;
  const command = options.command === undefined ? process.execPath : resolve(options.command);
  const script = join(folder(), 'fake.cjs');
  writeFileSync(script, SCRIPT);

  const detect: Engine['detect'] = async () => {
    try {
      const result = await exec(command, [script, '--version']);
      const version = /\d+\.\d+\.\d+/.exec(result.stdout.toString('utf8'))?.[0];
      return result.code === 0 && version ? { command, version } : null;
    } catch {
      return null;
    }
  };
  const supported: Engine['supported'] = (version) => version === '1.0.0';

  const build: Engine['build'] = async (request) => {
    if (request.model !== 'none') {
      throw new SharedgraphError(
        'model.denied',
        `The model policy "${request.model}" is not supported by fake.`,
      );
    }
    const { output } = await prepareBuild(
      { id: 'fake', detect, supported },
      request,
      'Install fake.',
    );
    mkdirSync(output, { recursive: true });
    const result = await exec(command, [script, 'extract', output], { timeoutMs: 60_000 }).catch(
      (error: unknown) => {
        throw engineFailed('fake', String(error));
      },
    );
    if (result.code !== 0) throw engineFailed('fake', result.stderr);
    return { graphFile: join(output, 'graph.json'), counts: { nodes: 9, edges: 8 } };
  };

  return { id: 'fake', detect, supported, build };
}
