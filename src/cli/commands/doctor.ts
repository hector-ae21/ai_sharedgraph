import { buildSettings, readUserConfig } from '../../core/config.js';
import { SharedgraphError } from '../../core/errors.js';
import { git, outdatedGit } from '../../core/exec.js';
import { home } from '../../core/paths.js';
import { keepPrivate } from '../../core/private.js';
import { currentProject } from '../../core/project.js';
import { rememberRoot } from '../../core/roots.js';
import { clean, plural, redact } from '../../core/text.js';
import type { Command } from '../../types/index.js';
import { findEntry } from '../shared.js';

interface Check {
  name: string;
  state: 'ok' | 'warn' | 'fail';
  detail: string;
}

export const doctor: Command = {
  name: 'doctor',
  usage: 'doctor',
  summary: 'Check what Sharedgraph needs on this computer and for this project',
  options: {},
  positionals: [0, 0],
  example: 'sharedgraph doctor',
  async run({ cwd }) {
    const checks: Check[] = [];
    const check = async (name: string, task: () => Promise<Omit<Check, 'name'>>): Promise<void> => {
      try {
        checks.push({ name, ...(await task()) });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        checks.push({ name, state: 'fail', detail: redact(clean(message)) });
      }
    };
    const ok = (detail: string): Omit<Check, 'name'> => ({ state: 'ok', detail });
    const warn = (detail: string): Omit<Check, 'name'> => ({ state: 'warn', detail });

    await check('node', async () => ok(process.versions.node));
    const outdated = await outdatedGit();
    await check('git', async () =>
      outdated
        ? { state: 'fail', detail: `${outdated.message} ${outdated.hint}` }
        : ok(await git(['--version'])),
    );
    await check('home', async () => {
      const state = await keepPrivate();
      if (state === 'private') return ok(`${home()} is private to its user`);
      if (state === 'absent') return ok(`${home()} does not exist yet`);
      return warn(
        state === 'shared'
          ? `${home()} holds other files, so its permissions are left as they are`
          : `the permissions of ${home()} could not be restricted`,
      );
    });
    let configured = true;
    await check('config', async () => {
      try {
        const config = await readUserConfig();
        return ok(`${home()} (${plural(Object.keys(config.stores).length, 'store')})`);
      } catch (error) {
        configured = !(error instanceof SharedgraphError && error.code === 'config.invalid');
        throw error;
      }
    });
    const needsConfig: typeof check = async (name, task) =>
      check(name, configured ? task : async () => warn('not checked until config.yml is fixed'));
    const engineAt = checks.length;
    let engineId = 'graphify';
    await check('agents', async () => {
      const { agents } = await import('../../agents/index.js');
      const found = [];
      for (const agent of agents()) if (await agent.detect()) found.push(agent.id);
      return found.length ? ok(found.join(', ')) : warn('no coding agent was found');
    });
    await needsConfig('stats', async () => {
      const { statsFile } = await import('../../core/stats.js');
      const config = await readUserConfig();
      return ok(
        config.stats === false
          ? 'off (stats in config.yml)'
          : `counted only in ${statsFile()}; stats: false in config.yml turns it off`,
      );
    });
    const project = outdated ? null : await currentProject(cwd);
    if (!project) {
      const detail = outdated ? 'not checked until Git is updated' : 'this folder is not a project';
      checks.push({ name: 'project', state: 'warn', detail });
    } else {
      await rememberRoot(project.id, project.root);
      checks.push({ name: 'project', state: 'ok', detail: project.id.key });
      await needsConfig('store', async () => {
        const { NOT_FOUND_HINT, resolveStore } = await import('../../storage/resolve.js');
        const store = await resolveStore(project.id, { remote: project.remote });
        if (!store) return warn(`no store was found. ${NOT_FOUND_HINT}`);
        const listedIn = await store.readConfig().catch(() => undefined);
        if (listedIn)
          engineId = buildSettings(listedIn, findEntry(listedIn, project.id)?.entry).engine;
        const graphs = await store.list();
        const broken = graphs.filter(({ meta }) => !meta).map((graph) => graph.project);
        const detail = `${store.url} (${plural(graphs.length, 'graph')})`;
        return broken.length ? warn(`${detail}; cannot read ${broken.join(', ')}`) : ok(detail);
      });
      await check('graph', async () => {
        const { localGraph } = await import('../../sync/local.js');
        const local = await localGraph(project.id);
        return local ? ok(`commit ${local.meta.commit.slice(0, 10)}`) : warn('none here yet');
      });
    }
    await needsConfig('engine', async () => {
      const { getEngine } = await import('../../engines/index.js');
      const engine = await getEngine(engineId);
      const found = await engine.detect();
      if (!found) return warn(`${engine.id} is not installed; it is only needed to build`);
      const detail = `${engine.id} ${found.version}`;
      return engine.supported(found.version) ? ok(detail) : warn(`${detail} is not supported`);
    });
    checks.splice(engineAt, 0, ...checks.splice(-1));
    return {
      data: { checks },
      lines: checks.map(({ name, state, detail }) => `${state.padEnd(4)}  ${name}: ${detail}`),
      ...(checks.some(({ state }) => state === 'fail') ? { exitCode: 1 as const } : {}),
    };
  },
};
