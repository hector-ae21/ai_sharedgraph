import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { home } from '../../src/core/paths.js';
import { serve } from '../../src/mcp/server.js';
import { folder } from '../support/sandbox.js';
import { client, graphed, meta } from './fixtures.js';

const text = (message: Record<string, any>): string => message['result'].content[0].text;
const tool = (name: string, args: object = {}) => ({ name, arguments: args });

test('the handshake revisions are answered with a version both speak', async () => {
  const server = client();
  for (const [asked, given] of [
    ['2025-06-18', '2025-06-18'],
    ['2025-11-25', '2025-11-25'],
    ['2024-11-05', '2025-11-25'],
  ]) {
    const { result } = await server.request('initialize', { protocolVersion: asked });
    assert.equal(result.protocolVersion, given);
    assert.deepEqual(result.capabilities, { tools: {} });
    assert.equal(result.serverInfo.name, 'sharedgraph');
  }
  server.send({ method: 'notifications/initialized' });
  assert.deepEqual((await server.request('ping')).result, {});
  const { result } = await server.request('tools/list');
  assert.deepEqual(
    result.tools.map((entry: { name: string }) => entry.name),
    ['callers', 'calls', 'path', 'impact', 'status'],
  );
  for (const entry of result.tools) {
    assert.equal(entry.annotations.readOnlyHint, true);
    assert.equal(entry.annotations.destructiveHint, false);
    assert.equal(entry.inputSchema.additionalProperties, false);
  }
  assert.equal(result.resultType, undefined);
  await server.close();
});

test('the per-request revision needs no handshake', async () => {
  const server = client();
  const found = (await server.request('server/discover', { _meta: meta() })).result;
  assert.deepEqual(found.supportedVersions, ['2026-07-28']);
  assert.equal(found.resultType, 'complete');
  assert.equal(found.cacheScope, 'public');
  assert.equal(found._meta['io.modelcontextprotocol/serverInfo'].name, 'sharedgraph');
  const listed = (await server.request('tools/list', { _meta: meta() })).result;
  assert.equal(listed.tools.length, 5);
  assert.ok(listed.ttlMs > 0);
  const old = await server.request('tools/list', { _meta: meta({}, '1900-01-01') });
  assert.equal(old['error'].code, -32022);
  assert.deepEqual(old['error'].data, { supported: ['2026-07-28'], requested: '1900-01-01' });
  const bare = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' };
  assert.equal((await server.request('tools/list', { _meta: bare }))['error'].code, -32602);
  assert.equal((await server.request('server/discover'))['error'].code, -32602);
  assert.equal((await server.request('ping', { _meta: meta() }))['error'].code, -32601);
  await server.close();
});

test('malformed input gets an error and the server goes on', async () => {
  const server = client();
  const errors: [string, number][] = [
    ['not json', -32700],
    ['[]', -32600],
    ['null', -32600],
    ['{"id":1,"method":"ping"}', -32600],
    ['{"jsonrpc":"2.0","id":null,"method":"ping"}', -32600],
    ['{"jsonrpc":"2.0","id":1,"method":7}', -32600],
    ['{"jsonrpc":"2.0","id":1,"method":"ping","params":[1]}', -32602],
    ['{"jsonrpc":"2.0","id":1,"method":"resources/list"}', -32601],
    ['{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"rm"}}', -32602],
    [
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"path","arguments":[]}}',
      -32602,
    ],
    ['x'.repeat(1_100_000), -32700],
    ['['.repeat(500_000), -32700],
  ];
  for (const [line, code] of errors) {
    server.received.length = 0;
    server.write(`${line}\n`);
    const answer = await server.until(() => true);
    assert.equal(answer['error'].code, code, line.slice(0, 80));
  }
  server.received.length = 0;
  server.write('y'.repeat(2_000_000));
  server.write('y\n\n{"jsonrpc":"2.0","method":"notifications/unknown"}\n');
  server.write('{"jsonrpc":"2.0","id":99,"result":{}}\n');
  assert.deepEqual((await server.request('ping')).result, {});
  assert.equal(server.received.length, 2);
  server.write('{"jsonrpc":"2.0","id":"last","method":"ping"}');
  await server.close();
  assert.ok(server.received.some((message) => message['id'] === 'last'));
});

test('a cancelled call is not answered', async () => {
  const server = client();
  server.write(
    '{"jsonrpc":"2.0","id":"slow","method":"tools/call","params":{"name":"status"}}\n' +
      '{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"slow"}}\n',
  );
  await server.close();
  assert.deepEqual(server.received, []);
});

test('the tools answer as the commands do', async () => {
  const root = await graphed('tools');
  const server = client(root);
  const call = async (name: string, args: object = {}) =>
    (await server.request('tools/call', tool(name, args)))['result'];
  const callers = await call('callers', { name: 'helper', limit: 5, deep: true, tests: false });
  assert.equal(callers.isError, false);
  assert.match(callers.content[0].text, /callers of helper[\s\S]*main src\/app\.js:3/);
  assert.match((await call('calls', { name: 'main' })).content[0].text, /helper src\/app\.js:1/);
  const path = await call('path', { from: 'main', to: 'helper', within: 'src' });
  assert.match(path.content[0].text, /path from main to helper within src/);
  const affected = await call('impact', { name: 'helper', depth: 2 });
  assert.match(affected.content[0].text, /impact of helper[^]*1 main src\/app\.js:3/);
  const grouped = await call('impact', { name: 'helper', group: 'none' });
  assert.equal(grouped.isError, true);
  const status = await call('status');
  assert.equal(status.isError, false);
  assert.match(status.content[0].text, /^project: example\.invalid\/acme\/tools at /);
  const unknown = await call('callers', { name: '\u001b[31mgone\u202e\nrm -rf' });
  assert.match(unknown.content[0].text, /^gone rm -rf: not in the graph/);
  await server.close();
});

test('wrong arguments and failures are tool errors', async () => {
  const server = client(await graphed('errors'));
  const cases: [string, object, RegExp][] = [
    ['callers', {}, /name is required/],
    ['callers', { name: 'a', force: true }, /Unknown argument force/],
    ['callers', { name: 'a', limit: 0 }, /limit must be a whole number from 1 to 200/],
    ['callers', { name: 'a', limit: '3' }, /limit must be a whole number/],
    ['callers', { name: 'a', deep: 'yes' }, /deep must be a boolean/],
    ['callers', { name: '' }, /1 to 1000 characters/],
    ['callers', { name: 'a', within: '..' }, /^usage\.invalid: --within: \.\. is outside/],
    ['status', { cwd: folder() }, /^project\.unknown: .+\nhint: /],
    ['status', { cwd: join(folder(), 'gone') }, /^project\.unknown: /],
  ];
  for (const [name, args, expected] of cases) {
    const answer = await server.request('tools/call', tool(name, args));
    assert.equal(answer['result'].isError, true, JSON.stringify(args));
    assert.match(text(answer), expected);
  }
  writeFileSync(join(home(), 'config.yml'), 'version: [\n');
  const bare = client(await graphed('bare'));
  const broken = await bare.request('tools/call', tool('status', {}));
  assert.match(text(broken), /config\.invalid/);
  writeFileSync(join(home(), 'config.yml'), 'version: 1\nstores: {}\n');
  await server.close();
  await bare.close();
});

test('the folder comes from cwd, then the roots of the client, then the server', async () => {
  const root = await graphed('rooted');
  const other = await graphed('second');
  const empty = folder();
  const server = client(empty);
  await server.request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: { roots: {} },
  });
  let asked = 0;
  const call = async (args: object, roots: string[]) => {
    const id = `call-${(asked += 1)}`;
    server.send({ id, method: 'tools/call', params: tool('status', args) });
    if (!('cwd' in args)) {
      const request = await server.until(
        (message) => message['method'] === 'roots/list' && !message['seen'],
      );
      request['seen'] = true;
      const uris = roots.map((path) => ({ uri: pathToFileURL(path).href }));
      server.send({ id: request['id'], result: { roots: [...uris, { uri: 'https://x' }] } });
    }
    return text(await server.until((message) => message['id'] === id));
  };
  assert.match(await call({}, [root]), /acme\/rooted/);
  assert.match(await call({}, [empty, other]), /acme\/second/);
  assert.match(await call({}, [root, other]), /Several roots/);
  assert.match(await call({}, []), /^project\.unknown/);
  assert.match(await call({ cwd: other }, [root]), /acme\/second/);
  server.send({ id: 'end', method: 'tools/call', params: tool('status') });
  await server.until((message) => message['method'] === 'roots/list' && !message['seen']);
  await server.close();
  assert.ok(server.received.some((message) => message['id'] === 'end'));
});

test('without a handshake the roots are asked for in the result', async () => {
  const root = await graphed('input');
  const server = client(folder());
  const params = { ...tool('status'), _meta: meta({ roots: {} }) };
  const first = (await server.request('tools/call', params))['result'];
  assert.equal(first.resultType, 'input_required');
  assert.deepEqual(first.inputRequests, { roots: { method: 'roots/list' } });
  const inputResponses = { roots: { roots: [{ uri: pathToFileURL(root).href }] } };
  const second = await server.request('tools/call', { ...params, inputResponses });
  assert.equal(second['result'].resultType, 'complete');
  assert.match(text(second), /acme\/input/);
  await server.close();
});

test('a client that stops reading ends the server', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const done = serve({ input, output, cwd: folder() });
  output.emit('error', new Error('EPIPE'));
  await done;
  assert.ok(input.destroyed);
});
