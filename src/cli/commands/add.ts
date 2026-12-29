import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { isProjectName, MODEL_POLICIES, urlProblem } from '../../core/config.js';
import { SharedgraphError } from '../../core/errors.js';
import { git } from '../../core/exec.js';
import { home, PRIVATE_FOLDER } from '../../core/paths.js';
import { parseRemote, withoutCredentials } from '../../core/project.js';
import type { Command, ProjectEntry, StoreConfig } from '../../types/index.js';
import { usage } from '../args.js';
import { requireStore } from '../shared.js';

async function defaultBranch(url: string): Promise<string> {
  const hint = 'Name the branch with --branch.';
  let output: string;
  await mkdir(home(), PRIVATE_FOLDER);
  try {
    output = await git(['ls-remote', '--symref', '--', url, 'HEAD'], {
      cwd: home(),
      env: { GIT_CEILING_DIRECTORIES: dirname(home()) },
      timeoutMs: 30_000,
      remote: true,
    });
  } catch (error) {
    throw new SharedgraphError('git.failed', (error as Error).message, { hint, cause: error });
  }
  const branch = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(output)?.[1];
  if (branch) return branch;
  throw new SharedgraphError('git.failed', 'The remote does not name a default branch.', { hint });
}

export const add: Command = {
  name: 'add',
  usage:
    'add <repo-url> [--branch <name>] [--branches <name>]... [--model <policy>] [--exclude <pattern>]... [--dry-run]',
  summary: 'List a project in its store',
  options: {
    branch: {
      type: 'string',
      value: '<name>',
      help: 'Main branch, whose graph the store keeps (default: the remote default)',
    },
    branches: {
      type: 'string',
      multiple: true,
      value: '<name>',
      help: 'Other branches to keep: protected, or names and patterns; may be repeated',
    },
    model: {
      type: 'string',
      value: '<policy>',
      help: 'Which model may read the files: none, local, gemini or claude',
    },
    exclude: {
      type: 'string',
      multiple: true,
      value: '<pattern>',
      help: 'Files to leave out of the graph; may be repeated',
    },
    'dry-run': { type: 'boolean', help: 'Show what would be listed and change nothing' },
  },
  positionals: [1, 1],
  example: 'sharedgraph add https://github.com/acme/app.git --branch main',
  async run({ args }) {
    const url = withoutCredentials(args.positionals[0] as string);
    const id = parseRemote(url);
    if (urlProblem(url)) throw usage('The URL cannot be saved.');
    const model = args.values.get('model')?.[0];
    const policy = MODEL_POLICIES.find((value) => value === model);
    if (model !== undefined && !policy) {
      throw usage(`--model must be one of ${MODEL_POLICIES.join(', ')}.`);
    }
    if (!isProjectName(id.name)) {
      throw new SharedgraphError(
        'config.invalid',
        'The repository name cannot be used in a store.',
      );
    }
    const store = await requireStore({ id, remote: url });
    const config = await store.readConfig();
    const taken = Object.entries(config.projects).find(
      ([name]) => name.toLowerCase() === id.name.toLowerCase(),
    );
    if (taken && keyOf(taken[1]) !== id.key) {
      throw new SharedgraphError(
        'config.invalid',
        `The store already lists another project named ${taken[0]}.`,
        { hint: 'Add it by hand under another name in sharedgraph.yml.' },
      );
    }
    const name = taken?.[0] ?? id.name;
    const previous = taken?.[1];
    const exclude = args.values.get('exclude');
    const branches = args.values.get('branches');
    if (branches && config.layout !== 'folders') {
      throw new SharedgraphError('config.invalid', '--branches needs a store with folders.', {
        hint: 'Run sharedgraph migrate first.',
      });
    }
    const entry: ProjectEntry = {
      ...previous,
      url,
      branch: args.values.get('branch')?.[0] ?? previous?.branch ?? (await defaultBranch(url)),
    };
    if (policy) entry.model = policy;
    if (exclude) entry.exclude = exclude;
    if (branches) {
      entry.branches =
        branches.length === 1 && branches[0] === 'protected' ? 'protected' : branches;
    }
    const next: StoreConfig = { ...config, projects: { ...config.projects, [name]: entry } };
    const dryRun = args.flags.has('dry-run');
    if (!dryRun) await store.writeConfig(next, `${previous ? 'update' : 'add'} ${name}`);
    const verb = previous ? 'update' : 'add';
    return {
      data: { dryRun, store: store.url, project: name, entry, updated: previous !== undefined },
      lines: [
        `${dryRun ? `Would ${verb}` : verb === 'add' ? 'Added' : 'Updated'} ${name} (branch ${entry.branch}) in ${store.url}`,
      ],
    };
  },
};

function keyOf(entry: ProjectEntry): string | null {
  try {
    return parseRemote(entry.url).key;
  } catch {
    return null;
  }
}
