import assert from 'node:assert/strict';
import { test } from 'node:test';
import { main } from '../../src/cli/main.js';
import { fakeCommand, onPath } from '../agents/fakes.js';
import { project, terminal } from '../support/sandbox.js';

test('a Git older than 2.38 is named by doctor and by the commands that need it', async (t) => {
  const root = project();
  const { dir, restore } = onPath();
  t.after(restore);
  fakeCommand(
    dir,
    'git',
    `if (process.argv.includes('--version')) console.log('git version 2.37.7');
else process.exitCode = 129;`,
  );
  const run = async (...args: string[]) => {
    const captured = terminal();
    const code = await main(args, captured, root);
    return { code, out: captured.stdout.join('\n'), err: captured.stderr.join('\n') };
  };
  const old = /Git 2\.37\.7 is too old: Sharedgraph needs 2\.38 or newer\./;

  const checked = await run('doctor');
  assert.equal(checked.code, 1);
  assert.match(checked.out, /fail {2}git: Git 2\.37\.7 is too old: .* Update Git\./);
  assert.match(checked.out, /warn {2}project: not checked until Git is updated/);

  for (const command of [['status'], ['build'], ['callers', 'main']]) {
    const answer = await run(...command);
    assert.equal(answer.code, 1, command.join(' '));
    assert.match(answer.err, old, command.join(' '));
    assert.match(answer.err, /Update Git\./, command.join(' '));
  }
});
