import { CI_PLATFORMS, JOB_MARKER, ciJob, ciSetup } from '../../ci/jobs.js';
import { DEFAULT_EXCLUDE, readUserConfig, urlProblem, writeUserConfig } from '../../core/config.js';
import { parseRemote } from '../../core/project.js';
import { redact } from '../../core/text.js';
import { packageVersion } from '../../core/version.js';
import type { Command, StoreConfig } from '../../types/index.js';
import { usage } from '../args.js';

/** The `host/owner` a store serves by being there, when its URL names one. */
function ownerOf(url: string): string | null {
  try {
    const id = parseRemote(url);
    return `${id.host}/${id.owner}`.toLowerCase();
  } catch {
    return null;
  }
}

export const init: Command = {
  name: 'init',
  usage: 'init <store-url> [--ci <platform>] [--dry-run]',
  summary: 'Create a store in an empty repository, or start using one',
  options: {
    ci: {
      type: 'string',
      value: '<platform>',
      help: 'Also write a scheduled sync job: github, gitlab or gitea',
    },
    'dry-run': { type: 'boolean', help: 'Check the repository and change nothing' },
  },
  positionals: [1, 1],
  example: 'sharedgraph init git@github.com:acme/graphs.git',
  async run({ args }) {
    const url = args.positionals[0] as string;
    const problem = urlProblem(url);
    if (problem) throw usage(`The store URL ${problem}.`);
    const wanted = args.values.get('ci')?.[0];
    const platform = CI_PLATFORMS.find((candidate) => candidate === wanted);
    if (wanted !== undefined && !platform) {
      throw usage(`--ci must be one of ${CI_PLATFORMS.join(', ')}.`);
    }
    const config: StoreConfig = {
      version: 1,
      defaults: { engine: 'graphify', model: 'none', exclude: [...DEFAULT_EXCLUDE] },
      projects: {},
    };
    const owner = ownerOf(url);
    const dryRun = args.flags.has('dry-run');
    const { openGitStore, prepareGitStore, writeStoreFile } =
      await import('../../storage/git-store.js');
    const existing = (await prepareGitStore(url, config, { dryRun })) === 'existing';
    if (!dryRun && owner) {
      const user = await readUserConfig();
      await writeUserConfig({ ...user, stores: { ...user.stores, [owner]: url } });
    }
    const manual = 'To use it, add it under stores in config.yml, by host and owner';
    const use = owner ? `${dryRun ? 'would use' : 'using'} it for the projects of ${owner}` : null;
    const lines = existing
      ? [use ? `Already a store: ${use}` : `Already a store. ${manual}`]
      : [
          `${dryRun ? 'Would create' : 'Created'} the store in ${redact(url)}`,
          use ? `${use.charAt(0).toUpperCase()}${use.slice(1)}` : manual,
        ];
    let ci;
    if (platform) {
      const used = existing ? await (await openGitStore(url)).readConfig() : config;
      const engines = [
        used.defaults.engine,
        ...Object.values(used.projects).flatMap((entry) => entry.engine ?? []),
      ];
      const job = ciJob(platform, packageVersion(), engines);
      const state = await writeStoreFile(url, job, { marker: JOB_MARKER, dryRun });
      ci = { platform, state, ...job };
      const verb = dryRun
        ? { created: 'Would write', updated: 'Would replace', unchanged: 'Already there:' }[state]
        : { created: 'Wrote', updated: 'Replaced', unchanged: 'Already there:' }[state];
      lines.push(`${verb} ${job.path}`, ...ciSetup(platform));
    }
    return {
      data: {
        dryRun,
        store: redact(url),
        owner,
        existing,
        ...(existing ? {} : { config }),
        ...(ci ? { ci } : {}),
      },
      lines,
    };
  },
};
