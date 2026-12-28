import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { parseJsonc } from '../../src/agents/jsonc.js';
import { MCP_AGENTS, mcpTarget, serverEntry } from '../../src/agents/mcp-config.js';
import { definitions } from '../../src/agents/toml.js';
import { main } from '../../src/cli/main.js';
import { home } from '../../src/core/paths.js';
import type { AgentName, McpAgent } from '../../src/types/index.js';
import { folder, terminal } from '../support/sandbox.js';

const agent = (name: AgentName): McpAgent => MCP_AGENTS.find((found) => found.name === name)!;
const file = (name: AgentName): string => join(agent(name).folder(), agent(name).file);
const read = (name: AgentName): string => readFileSync(file(name), 'utf8');
const target = (name: AgentName) => mcpTarget(agent(name));
const install = (name: AgentName, dryRun = false) => target(name).install({ dryRun });
const uninstall = (name: AgentName, dryRun = false) => target(name).uninstall({ dryRun });

function put(name: AgentName, content: string): void {
  mkdirSync(agent(name).folder(), { recursive: true });
  writeFileSync(file(name), content);
}

beforeEach(() => {
  process.env.HOME = folder();
  process.env.USERPROFILE = process.env.HOME;
  rmSync(home(), { recursive: true, force: true });
  process.env.PATH = folder();
});

const NAMES: AgentName[] = ['codex', 'cursor', 'gemini', 'copilot'];

const ORIGINALS: Record<AgentName, string[]> = {
  claude: [],
  codex: [
    '',
    '# mine\nmodel = "x" # why\n\n[mcp_servers.other]\ncommand = "a"\n',
    'mcp_servers.other.command = "a"\r\nnote = """\r\n[mcp_servers.sharedgraph]\r\n"""\r\n',
    'no_newline = true',
  ],
  cursor: [
    '',
    ' \n',
    '{}',
    '{}\n',
    '{\n}\n',
    '\ufeff{ "theme": "dark" }',
    '{\n  // mine\n  "mcpServers": {\n    "other": { "command": "a" }, // trailing\n  },\n}\n',
    '{\r\n\t"mcpServers": {},\r\n\t"url": "https://x/*y*/",\r\n}\r\n',
    '{\n  "mcpServers": {\n    // none yet\n  }\n}\n',
  ],
  gemini: ['{ /* kept */ "a": [1, -2.5e3, true, null, "}"] }\n'],
  copilot: ['{"mcpServers":{"other":{"type":"local"}}}'],
};

test('setup adds one entry and uninstall gives back the same file', async () => {
  for (const name of NAMES) {
    for (const original of ORIGINALS[name]) {
      put(name, original);
      assert.equal((await install(name, true)).length, 1);
      assert.equal(read(name), original);
      assert.equal((await install(name)).length, 1, original);
      const added = read(name);
      assert.notEqual(added, original);
      if (name === 'codex') {
        assert.ok(added.startsWith(original));
        assert.ok(
          definitions(added).some(({ path }) => path.join('.').endsWith('sharedgraph.args')),
        );
      } else {
        const value = parseJsonc(added.replace('\ufeff', '')).value as any;
        assert.deepEqual(value.mcpServers.sharedgraph, serverEntry(agent(name)));
      }
      assert.deepEqual(await install(name), []);
      assert.equal(read(name), added);
      assert.equal((await uninstall(name, true)).changes.length, 1);
      assert.equal(read(name), added);
      assert.equal((await uninstall(name)).changes.length, 1);
      assert.equal(read(name), original, JSON.stringify(original));
      assert.deepEqual(await uninstall(name), { changes: [], left: [] });
    }
  }
  assert.ok(readdirSync(join(home(), 'backups')).length >= NAMES.length);
});

test('a file and folder that setup made are removed', async () => {
  for (const name of NAMES) {
    assert.equal(await target(name).detect(), false);
    await install(name);
    assert.equal(await target(name).detect(), true);
    await uninstall(name);
    assert.ok(!existsSync(agent(name).folder()), name);
  }
});

test('the variables of the agents name their folders', async () => {
  const names = { codex: 'CODEX_HOME', copilot: 'COPILOT_HOME', gemini: 'GEMINI_CLI_HOME' };
  for (const [name, variable] of Object.entries(names) as [AgentName, string][]) {
    const moved = folder();
    process.env[variable] = moved;
    await install(name);
    assert.ok(file(name).startsWith(moved));
    assert.ok(existsSync(file(name)));
    delete process.env[variable];
    assert.equal((await uninstall(name)).changes.length, 1);
    assert.ok(!existsSync(join(homedir(), `.${name}`)));
  }
});

test('other servers added later stay when ours is removed', async () => {
  for (const original of ['{}\n', '{\n  "mcpServers": {}\n}\n']) {
    put('cursor', original);
    await install('cursor');
    const value = JSON.parse(read('cursor'));
    value.mcpServers.later = { command: 'b' };
    for (const written of [
      JSON.stringify(value, null, 2),
      read('cursor').replace('\n    }\n  }', '\n    },\n    "later": { "command": "b" }\n  }'),
    ]) {
      writeFileSync(file('cursor'), written);
      await install('cursor');
      assert.equal(read('cursor'), written);
      const records = readFileSync(join(home(), 'agents-setup.json'), 'utf8');
      await uninstall('cursor');
      const left = parseJsonc(read('cursor')).value as any;
      assert.deepEqual(left.mcpServers, { later: { command: 'b' } });
      writeFileSync(join(home(), 'agents-setup.json'), records);
    }
    rmSync(home(), { recursive: true, force: true });
  }
});

test('an entry changed by hand is left, and setup does not touch it', async () => {
  for (const [name, change] of [
    ['cursor', (text: string) => text.replace('"mcp"', '"mcp", "--x"')],
    ['codex', (text: string) => `${text}startup_timeout_sec = 20\n`],
    ['codex', (text: string) => `${text}\n[mcp_servers.sharedgraph.tools.callers]\nx = 1\n`],
    ['codex', (text: string) => text.replace('"mcp"', '"mcp", "--x"')],
  ] as const) {
    rmSync(home(), { recursive: true, force: true });
    put(name, '');
    await install(name);
    const changed = change(read(name));
    writeFileSync(file(name), changed);
    assert.deepEqual(await install(name), []);
    const { changes, left } = await uninstall(name);
    assert.deepEqual(changes, []);
    assert.match(left[0]!, /changed after setup/);
    assert.equal(read(name), changed);
  }
});

test('an entry of another installation is updated', async () => {
  const execPath = process.execPath;
  for (const name of ['codex', 'cursor'] as const) {
    put(name, name === 'codex' ? 'a = 1\n' : '{\n  "a": 1\n}\n');
    const original = read(name);
    await install(name);
    process.execPath = join(folder(), 'node');
    try {
      const [change] = await install(name);
      assert.match(change!, /^Update/);
      assert.ok(read(name).includes(JSON.stringify(process.execPath)));
    } finally {
      process.execPath = execPath;
    }
    await uninstall(name);
    assert.equal(read(name), original);
  }
});

test('what cannot be changed safely is left as it is', async () => {
  const cases: [AgentName, string, RegExp][] = [
    ['cursor', '{ "mcpServers": ', /cannot be read/],
    ['cursor', '[]', /no place/],
    ['cursor', '{ "mcpServers": 1 }', /no place/],
    ['cursor', '{ "mcpServers": { "sharedgraph": {} } }', /another MCP server/],
    ['codex', '[mcp_servers.sharedgraph]\ncommand = "mine"\n', /another MCP server/],
    ['codex', '[mcp_servers]\n"sharedgraph" = { command = "m" }\n', /another MCP server/],
    ['codex', 'mcp_servers = { a = { command = "m" } }\n', /cannot be added to/],
    ['codex', '[[mcp_servers]]\n', /cannot be added to/],
    ['codex', 'a = """\n', /cannot be read/],
    ['codex', '= 1\n', /cannot be read/],
  ];
  for (const [name, content, message] of cases) {
    put(name, content);
    await assert.rejects(install(name), { code: 'agent.failed', message });
    assert.equal(read(name), content);
  }
  put(
    'cursor',
    `{ "mcpServers": { "sharedgraph": ${JSON.stringify(serverEntry(agent('cursor')))} } }`,
  );
  assert.deepEqual(await install('cursor'), []);
});

test('the command takes agents by name and goes on after a failure', async () => {
  const cli = async (argv: string[]) => {
    const io = terminal();
    const code = await main(argv, io, folder());
    return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
  };
  assert.equal((await cli(['setup', '--agent', 'vim'])).code, 2);
  put('cursor', '[');
  mkdirSync(agent('codex').folder(), { recursive: true });
  const all = await cli(['setup']);
  assert.equal(all.code, 1);
  assert.match(all.out, /codex:\n {2}Add the MCP server/);
  assert.match(all.out, /cursor: agent\.failed: .+\n {2}hint: /);
  assert.match(all.out, /gemini: not found/);
  assert.ok(!existsSync(agent('gemini').folder()));
  const asked = await cli(['setup', '--agent', 'gemini', '--agent', 'codex', '--json']);
  const data = JSON.parse(asked.out);
  assert.deepEqual(
    data.agents.map((entry: { id: string; changes: string[] }) => [entry.id, entry.changes.length]),
    [
      ['codex', 0],
      ['gemini', 1],
    ],
  );
  const removed = await cli(['uninstall']);
  assert.equal(removed.code, 0, removed.out);
  assert.ok(!existsSync(file('codex')) && !existsSync(file('gemini')));
  assert.equal(read('cursor'), '[');
  writeFileSync(join(home(), 'agents-setup.json'), '{');
  const damaged = await cli(['uninstall', '--dry-run']);
  assert.equal(damaged.code, 1);
  assert.match(damaged.out, /config\.invalid/);
});
