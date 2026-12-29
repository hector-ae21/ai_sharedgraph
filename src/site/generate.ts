import { randomBytes } from 'node:crypto';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getAsset, isSea } from 'node:sea';
import { fileURLToPath } from 'node:url';
import { readUserConfig } from '../core/config.js';
import { SharedgraphError } from '../core/errors.js';
import { PRIVATE_FOLDER, home } from '../core/paths.js';
import { parseRemote } from '../core/project.js';
import { clean } from '../core/text.js';
import { loadGraph } from '../query/graph.js';
import { effectivePolicy, enforceSignature, noteSigned } from '../security/signatures.js';
import type {
  SiteGraph,
  SiteGroup,
  SiteIndex,
  SiteProject,
  SiteRequest,
  SiteResult,
  Store,
  StoreConfig,
  UserConfig,
} from '../types/index.js';
import { dataScript } from './escape.js';
import { inspectTarget, installPage, stagingFolder } from './folder.js';
import { siteGraph } from './graph.js';
import { storeName, webUrl } from './links.js';
import { ASSETS, indexHtml } from './page.js';

interface Source {
  store: Store;
  config: StoreConfig;
  user: UserConfig;
}

/** What the store holds for one project, and its graph when it can be read. */
interface Read {
  project: SiteProject;
  graph?: SiteGraph;
  warning?: string;
}

function selected(config: StoreConfig, only: string[]): string[] {
  const unknown = only.find((name) => !Object.hasOwn(config.projects, name));
  if (unknown !== undefined) {
    throw new SharedgraphError('project.unknown', `The store does not list ${clean(unknown)}.`, {
      hint: 'Name projects as sharedgraph.yml does.',
    });
  }
  return Object.keys(config.projects)
    .filter((name) => !only.length || only.includes(name))
    .sort();
}

function groupsOf(config: StoreConfig, names: string[]): SiteGroup[] {
  const shown = new Set(names);
  return Object.entries(config.groups ?? {}).flatMap(([name, members]) => {
    const projects = members.filter((member) => shown.has(member));
    return projects.length ? [{ name, projects }] : [];
  });
}

/** Reads the graph of one project as a pull does, with its checksums and signature policy. */
async function readProject(source: Source, name: string, base: SiteProject): Promise<Read> {
  const { store, config, user } = source;
  const id = parseRemote(config.projects[name]?.url ?? '');
  const all = config.layout === 'folders' ? await store.graphs(name) : [];
  const published = config.layout === 'folders' ? (all[0] ?? null) : await store.find(name);
  const branches = all.length ? { branches: all.map((graph) => clean(graph.branch ?? '')) } : {};
  base = { ...base, ...branches };
  if (!published) return { project: base };
  if (!published.meta) {
    throw new SharedgraphError(published.problem ?? 'graph.corrupt', 'The graph cannot be read.');
  }
  if (published.meta.project.key !== id.key) {
    return { project: { ...base, problem: 'graph.missing' } };
  }
  const work = join(home(), 'work', `site-${randomBytes(4).toString('hex')}`);
  await mkdir(work, PRIVATE_FOLDER);
  try {
    const policy = effectivePolicy(user, id, config.signatures);
    let checked: { warning?: string; signer?: string } = {};
    const { meta, dir } = await store.fetch(
      name,
      join(work, 'g'),
      async (_folder, found) => {
        if (checked.signer) await noteSigned(id, found);
      },
      async (folder, found) => {
        checked = await enforceSignature(policy, folder, found, id, user.signing?.signers);
      },
      config.layout === 'folders' ? published.branch : undefined,
    );
    const { warning } = checked;
    const project: SiteProject = {
      ...base,
      state: 'published',
      branch: clean(meta.branch),
      commit: meta.commit,
      committedAt: meta.committedAt,
      builtAt: meta.builtAt,
      engine: { id: meta.engine.id, version: meta.engine.version },
      model: meta.model,
      nodes: meta.counts.nodes,
      edges: meta.counts.edges,
      bytes: meta.files.find((file) => file.path === 'graph.json.gz')?.bytes ?? 0,
    };
    return { project, graph: siteGraph(await loadGraph(dir)), ...(warning ? { warning } : {}) };
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

/** Reads a project; one that fails is listed with why, and the others go on. */
async function listed(source: Source, name: string): Promise<Read> {
  const entry = source.config.projects[name];
  const url = webUrl(entry?.url ?? '');
  const base: SiteProject = {
    project: name,
    branch: clean(entry?.branch ?? ''),
    state: 'none',
    ...(url ? { url } : {}),
  };
  try {
    return await readProject(source, name, base);
  } catch (error) {
    const problem = error instanceof SharedgraphError ? error.code : 'unexpected';
    return { project: { ...base, state: 'unreadable', problem } };
  }
}

/** Reads every project and hands each graph on, so that only one is held at a time. */
async function collect(
  source: Source,
  names: string[],
  keep: (id: number, graph: SiteGraph) => Promise<void>,
): Promise<{ projects: SiteProject[]; warnings: SiteResult['warnings'] }> {
  const projects: SiteProject[] = [];
  const warnings: SiteResult['warnings'] = [];
  let data = 0;
  for (const name of names) {
    const { project, graph, warning } = await listed(source, name);
    if (graph) {
      data += 1;
      await keep(data, graph);
      project.data = data;
    }
    if (warning) warnings.push({ project: name, warning });
    projects.push(project);
  }
  return { projects, warnings };
}

/**
 * Writes the files of the page that are the same for every store. An executable
 * holds them as assets named `site/<name>`.
 */
async function copyAssets(folder: string): Promise<void> {
  for (const name of ASSETS) {
    const to = join(folder, 'assets', name);
    if (isSea()) await writeFile(to, new Uint8Array(getAsset(`site/${name}`)));
    else await copyFile(fileURLToPath(new URL(`./client/${name}`, import.meta.url)), to);
  }
}

/**
 * Writes a static page of a store: its projects and a graph to browse for each
 * one that can be read. It holds names, never source code.
 *
 * @param store - The store.
 * @param request - Where to write, which projects, and whether to only look.
 * @param announce - Called once before anything is written.
 * @returns What the page holds.
 * @throws {@link SharedgraphError} `usage.invalid` for a folder that is not of a
 * page, `project.unknown` for a project the store does not list, and `store.*`,
 * `config.invalid` when the store or the user configuration cannot be read.
 */
export async function generateSite(
  store: Store,
  request: SiteRequest,
  announce: () => void,
): Promise<SiteResult> {
  const target = await inspectTarget(request.out);
  const source = { store, config: await store.readConfig(), user: await readUserConfig() };
  const names = selected(source.config, request.only);
  announce();
  const staging = request.dryRun ? null : await stagingFolder(target);
  try {
    const files = ASSETS.map((name) => `assets/${name}`);
    const put = async (file: string, content: string): Promise<void> => {
      if (staging) await writeFile(join(staging, file), content);
    };
    const { projects, warnings } = await collect(source, names, async (id, graph) => {
      files.push(`data/${id}.js`);
      await put(`data/${id}.js`, dataScript(id, graph));
    });
    const index: SiteIndex = {
      store: storeName(store.url),
      generatedAt: new Date().toISOString(),
      projects,
      groups: groupsOf(source.config, names),
    };
    files.push('data/0.js');
    await put('data/0.js', dataScript(0, index));
    await put('index.html', indexHtml(files, String(Date.parse(index.generatedAt))));
    if (staging) {
      await copyAssets(staging);
      await installPage(staging, target, [...files, 'index.html']);
    }
    return { index, warnings, files: [...files, 'index.html'] };
  } finally {
    if (staging) await rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}
