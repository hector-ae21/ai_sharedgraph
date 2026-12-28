import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeUserConfig } from '../../src/core/config.js';
import { parseRemote } from '../../src/core/project.js';
import { storeName, webUrl } from '../../src/site/links.js';
import { indexHtml } from '../../src/site/page.js';
import { compress } from '../../src/storage/bundle.js';
import { openGitStore } from '../../src/storage/git-store.js';
import type { SiteGraph, SiteIndex } from '../../src/types/index.js';
import { forge, meta } from '../storage/fixtures.js';
import { cli, storeOf, urlOf } from '../sync/fixtures.js';
import { folder, project } from '../support/sandbox.js';
import { untouched } from '../support/untouched.js';

const GRAPH = {
  nodes: [
    { id: '__proto__', label: '__proto__', source_file: 'src/x.js', source_location: 'L1' },
    { id: 'constructor', label: 'constructor()', source_file: 'src/x.js', source_location: 'L2' },
  ],
  links: [{ source: '__proto__', target: 'constructor', relation: 'calls' }],
};

async function publish(store: string, name: string, graph: object = GRAPH): Promise<void> {
  const dir = folder();
  const content = compress(Buffer.from(JSON.stringify(graph)));
  writeFileSync(join(dir, 'graph.json.gz'), content);
  const described = {
    ...meta({ 'graph.json.gz': content }),
    project: parseRemote(urlOf(name)),
    counts: { nodes: 2, edges: 1 },
  };
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(described));
  await (await openGitStore(store)).publish(name, { meta: described, dir }, null);
}

/** What a data file of a page registers. */
function data<T>(out: string, id: number): T {
  const script = readFileSync(join(out, 'data', `${id}.js`), 'utf8');
  return JSON.parse(script.slice(script.indexOf(',') + 1, script.lastIndexOf(')'))) as T;
}

/** A store with a graph, a project without one and one whose graph cannot be read. */
async function mixed(): Promise<string> {
  const store = await storeOf(['app', 'bare', 'broken']);
  const opened = await openGitStore(store);
  const config = await opened.readConfig();
  await opened.writeConfig({ ...config, groups: { all: ['app', 'bare', 'broken'] } }, 'group');
  await publish(store, 'app');
  forge(store, 'broken', [{ name: 'meta.json', content: '{' }]);
  return store;
}

test('a page lists every project and holds the graphs that can be read', async () => {
  const store = await mixed();
  const root = project('https://example.invalid/acme/app.git');
  await writeUserConfig({ version: 1, stores: { 'example.invalid/acme': store } });
  const out = join(folder(), 'page');
  const answered = await untouched(root, () => cli(['site', '--out', out], root));
  assert.equal(answered.code, 1, answered.err);
  assert.match(answered.err, /^note: .*no source code.*cannot tell whether the store is private/);
  assert.match(answered.out, /^published app a{10}: 2 nodes, 1 edge$/m);
  assert.match(answered.out, /^no graph bare$/m);
  assert.match(answered.out, /^unreadable broken \(graph\.corrupt\)$/m);
  assert.deepEqual(readdirSync(out).sort(), ['assets', 'data', 'index.html']);
  assert.deepEqual(readdirSync(join(out, 'data')).sort(), ['0.js', '1.js']);
  const index = data<SiteIndex>(out, 0);
  assert.deepEqual(
    index.projects.map(({ project, state, data: file, url }) => [project, state, file, url]),
    [
      ['app', 'published', 1, 'https://example.invalid/acme/app'],
      ['bare', 'none', undefined, 'https://example.invalid/acme/bare'],
      ['broken', 'unreadable', undefined, 'https://example.invalid/acme/broken'],
    ],
  );
  assert.deepEqual(index.projects[0]?.engine, { id: 'graphify', version: '0.9.134' });
  assert.equal(index.projects[0]?.model, 'none');
  assert.deepEqual(index.groups, [{ name: 'all', projects: ['app', 'bare', 'broken'] }]);
  assert.ok(data<SiteGraph>(out, 1).strings.includes('__proto__'));
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(html, /default-src 'none'; script-src 'self'; style-src 'self'/);
  assert.doesNotMatch(html, /<script>|<style|\son[a-z]+=|https?:/i);
  for (const [, file] of html.matchAll(/(?:src|href)="((?:assets|data)\/[^"?]+)/g)) {
    assert.ok(existsSync(join(out, file as string)), file);
  }
});

test('--project leaves the others out, groups included, and --json lists what was written', async () => {
  const store = await mixed();
  const cwd = folder();
  const answered = await cli(['site', '--store', store, '--project', 'bare', '--json'], cwd);
  assert.equal(answered.code, 0, answered.err);
  const result = JSON.parse(answered.out) as { out: string; projects: { project: string }[] };
  assert.equal(result.out, join(cwd, 'sharedgraph-site'));
  assert.deepEqual(
    result.projects.map(({ project }) => project),
    ['bare'],
  );
  const index = data<SiteIndex>(result.out, 0);
  assert.deepEqual(index.groups, [{ name: 'all', projects: ['bare'] }]);
  assert.doesNotMatch(JSON.stringify(index), /broken|"app"/);
});

test('a dry run writes nothing, and wrong requests change nothing', async () => {
  const store = await storeOf(['app']);
  const cwd = folder();
  const dry = await cli(['site', '--store', store, '--dry-run'], cwd);
  assert.equal(dry.code, 0, dry.err);
  assert.match(dry.out, /^Would write /m);
  assert.deepEqual(readdirSync(cwd), []);
  const unknown = await cli(['site', '--store', store, '--project', 'nope'], cwd);
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /^project\.unknown: /);
  assert.deepEqual(readdirSync(cwd), []);
  writeFileSync(join(cwd, 'mine.txt'), 'x');
  const taken = await cli(['site', '--store', store, '--out', '.'], cwd);
  assert.equal(taken.code, 2);
  assert.match(taken.err, /is not empty and is not a page of Sharedgraph/);
  assert.deepEqual(readdirSync(cwd), ['mine.txt']);
  mkdirSync(join(cwd, '.git'));
  mkdirSync(join(cwd, 'inner'));
  const inside = await cli(['site', '--store', store], join(cwd, 'inner'));
  assert.equal(inside.code, 2);
  assert.match(inside.err, /inside a Git working tree/);
  assert.deepEqual(readdirSync(join(cwd, 'inner')), []);
  const secret = await cli(['site', '--store', 'https://u:s3cret@example.invalid/a/b'], cwd);
  assert.equal(secret.code, 2);
  assert.doesNotMatch(secret.err, /s3cret/);
});

test('an unsigned graph is left out where signatures are required', async () => {
  const store = await storeOf(['app']);
  await publish(store, 'app');
  await writeUserConfig({ version: 1, stores: {}, signing: { policy: 'require' } });
  try {
    const answered = await cli(['site', '--store', store], folder());
    assert.equal(answered.code, 1, answered.err);
    assert.match(answered.out, /^unreadable app \(signature\.missing\)$/m);
    await writeUserConfig({ version: 1, stores: {}, signing: { policy: 'warn' } });
    const warned = await cli(['site', '--store', store], folder());
    assert.equal(warned.code, 0, warned.err);
    assert.match(warned.err, /^warning: app: signature\.missing: /m);
  } finally {
    await writeUserConfig({ version: 1, stores: {} });
  }
});

test('a graph of another address is not put in the page', async () => {
  const store = await storeOf(['app']);
  await publish(store, 'app');
  const opened = await openGitStore(store);
  const config = await opened.readConfig();
  const app = { url: 'https://example.invalid/acme/renamed.git', branch: 'main' };
  await opened.writeConfig({ ...config, projects: { app } }, 'rename');
  const answered = await cli(['site', '--store', store], folder());
  assert.equal(answered.code, 0, answered.err);
  assert.match(answered.out, /^no graph app \(graph\.missing\)$/m);
});

test('only web addresses are linked, and no folder or credential is shown', () => {
  assert.equal(webUrl('git@github.com:Acme/App.git'), 'https://github.com/Acme/App');
  assert.equal(webUrl('https://u:t@host.invalid/a/b.git'), 'https://host.invalid/a/b');
  assert.equal(webUrl('http://host.invalid/a/b'), 'http://host.invalid/a/b');
  for (const remote of ['javascript:alert(1)', '/home/me/repo', 'C:\\repo', 'file:///a/b']) {
    assert.equal(webUrl(remote), undefined, remote);
  }
  assert.equal(storeName('git@github.com:acme/graphs.git'), 'github.com/acme/graphs');
  assert.equal(storeName('C:\\Users\\me\\graphs.git'), 'graphs');
  assert.equal(storeName('/home/me/graphs'), 'graphs');
});

test('the document holds no data of the store', () => {
  const html = indexHtml(['data/0.js'], '1');
  assert.match(html, /<title>Sharedgraph<\/title>/);
  assert.match(html, /content="data\/0\.js"/);
});
