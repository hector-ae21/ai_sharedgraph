import { copyFile, mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { isIP } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { SharedgraphError } from '../core/errors.js';
import { MODEL_POLICIES } from '../core/config.js';
import { run, withoutSecrets } from '../core/exec.js';
import { home } from '../core/paths.js';
import { clean } from '../core/text.js';
import type {
  BuildRequest,
  BuildResult,
  Engine,
  EngineJob,
  ModelPolicy,
  RunResult,
} from '../types/index.js';
import { NothingToAnalyze, engineFailed, prepareBuild } from './common.js';

const MINIMUM = [0, 9, 134] as const;
const BUILD_TIMEOUT_MS = 30 * 60 * 1000;
const VERSION_TIMEOUT_MS = 30_000;
const INSTALL_HINT =
  'Install graphify 0.9.x (0.9.134 or later), or set engines.graphify in config.yml.';

const MODEL_VARIABLE =
  /^(?:ANTHROPIC_|OPENAI_|AZURE_|GEMINI_|GOOGLE_API_KEY$|DEEPSEEK_|MOONSHOT_|KIMI_|OLLAMA_|AWS_|GRAPHIFY_)|_API_KEY$/i;
const ALLOWED: Readonly<Record<ModelPolicy, RegExp | null>> = {
  none: null,
  local: /^(?:OLLAMA_MODEL|OLLAMA_API_KEY)$/i,
  gemini: /^(?:GEMINI_API_KEY|GOOGLE_API_KEY)$/i,
  claude: /^ANTHROPIC_API_KEY$/i,
};
const BACKEND: Readonly<Record<Exclude<ModelPolicy, 'none'>, string>> = {
  local: 'ollama',
  gemini: 'gemini',
  claude: 'claude',
};
const EMPTY = /^\[graphify extract\] graph is empty\b.*produced no nodes/m;
const BROKEN = /extraction failed|chunks? failed/i;
const PROXY = /^(?:http|https|all|no)_proxy$/i;
const PACKAGE = 'graphifyy==0.9.134';

/** How a scheduled job installs graphify. */
export const GRAPHIFY_JOB: EngineJob = {
  python: '3.13',
  workflow: [`python -m pip install ${PACKAGE}`],
  pipeline: [
    'apt-get update',
    'apt-get install -y --no-install-recommends python3-venv',
    'python3 -m venv /opt/graphify',
    `/opt/graphify/bin/pip install ${PACKAGE}`,
    'export PATH="/opt/graphify/bin:$PATH"',
  ],
};

/**
 * The graphify engine.
 *
 * @param options - `command` replaces the `graphify` found on `PATH`; `exec`
 * replaces the process runner.
 * @returns The engine.
 */
export function createGraphifyEngine(
  options: { command?: string; exec?: typeof run } = {},
): Engine {
  const exec = options.exec ?? run;
  const configured = options.command;
  const command =
    configured === undefined
      ? 'graphify'
      : /[\\/]/.test(configured)
        ? resolve(configured)
        : configured;

  const detect = async (): Promise<{ command: string; version: string } | null> => {
    try {
      const result = await exec(command, ['--version'], {
        env: environment('none'),
        timeoutMs: VERSION_TIMEOUT_MS,
      });
      const version = /\b(\d+\.\d+\.\d+)\b/.exec(result.stdout.toString('utf8'))?.[1];
      return result.code === 0 && version ? { command, version } : null;
    } catch {
      return null;
    }
  };

  /**
   * Extracts every file anew: graphify's incremental modes do not give the nodes
   * and edges of a full build. The graph returned is the one extraction wrote;
   * clustering is run only for its report.
   */
  const build = async (request: BuildRequest): Promise<BuildResult> => {
    if (!MODEL_POLICIES.includes(request.model)) {
      throw new SharedgraphError(
        'model.denied',
        `The model policy "${clean(String(request.model))}" is not supported by graphify.`,
        { hint: `Set the model of this project to one of ${MODEL_POLICIES.join(', ')}.` },
      );
    }
    if (request.model === 'local') localEndpoint();
    const { source, output } = await prepareBuild(
      { id: 'graphify', detect, supported },
      request,
      INSTALL_HINT,
    );
    await mkdir(output, { recursive: true });
    const invoke = async (args: string[], model: ModelPolicy): Promise<RunResult> => {
      try {
        return await exec(command, args, {
          cwd: output,
          env: environment(model),
          timeoutMs: BUILD_TIMEOUT_MS,
        });
      } catch (error) {
        throw engineFailed('graphify', error instanceof Error ? error.message : String(error));
      }
    };
    const mode = request.model === 'none' ? ['--code-only'] : ['--backend', BACKEND[request.model]];
    const excludes = request.exclude.map((pattern) => `--exclude=${pattern}`);
    const result = await invoke(
      ['extract', source, ...mode, '--out', output, '--no-gitignore', ...excludes],
      request.model,
    );
    if (result.code !== 0) {
      const empty = EMPTY.test(result.stderr) && !BROKEN.test(result.stderr);
      if (empty) throw new NothingToAnalyze('graphify', result.stderr);
      throw engineFailed('graphify', result.stderr);
    }
    const folder = join(output, 'graphify-out');
    const graphFile = join(folder, 'graph.json');
    const counts = await count(graphFile);
    const report = join(folder, 'GRAPH_REPORT.md');
    const extracted = join(output, 'extracted-graph.json');
    await copyFile(graphFile, extracted);
    const clustered = await invoke(['cluster-only', output, '--no-viz', '--no-label'], 'none');
    await rm(graphFile, { force: true });
    await mkdir(dirname(graphFile), { recursive: true });
    await rename(extracted, graphFile);
    const hasReport =
      clustered.code === 0 &&
      (await stat(report).then(
        (info) => info.isFile(),
        () => false,
      ));
    return { graphFile, counts, ...(hasReport ? { reportFile: report } : {}) };
  };

  return { id: 'graphify', detect, supported, build };
}

function supported(version: string): boolean {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) return false;
  const [major, minor, patch] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return major === MINIMUM[0] && minor === MINIMUM[1] && patch >= MINIMUM[2];
}

/**
 * Variables for graphify, which must not update the skill it installs for coding
 * agents. The secrets of a job are removed, and those that configure a model, except
 * the key the policy allows. For `local` the address of Ollama is set to one on this
 * computer and no proxy is used.
 */
function environment(model: ModelPolicy): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = withoutSecrets();
  const allowed = ALLOWED[model];
  for (const name of Object.keys(process.env)) {
    if (MODEL_VARIABLE.test(name) && !allowed?.test(name)) env[name] = undefined;
    if (model === 'local' && PROXY.test(name)) env[name] = undefined;
  }
  if (model === 'local') {
    env.OLLAMA_BASE_URL = localEndpoint();
    env.NO_PROXY = '*';
  }
  env.GIT_CEILING_DIRECTORIES = home();
  env.GRAPHIFY_NO_AUTO_REFRESH = '1';
  return env;
}

/**
 * The address of Ollama for the policy `local`, from `OLLAMA_BASE_URL` or
 * `OLLAMA_HOST` as graphify reads them. It has to be this computer, and the model
 * must not be one Ollama runs in its cloud.
 *
 * @throws {@link SharedgraphError} `model.denied`.
 */
function localEndpoint(): string {
  const denied = (problem: string): SharedgraphError =>
    new SharedgraphError('model.denied', `The model policy "local" was refused: ${problem}.`, {
      hint: 'Point OLLAMA_BASE_URL at this computer and name a model that runs on it.',
    });
  if (/(?:^|[:-])cloud$/i.test(process.env.OLLAMA_MODEL?.trim() ?? '')) {
    throw denied('OLLAMA_MODEL names a model that runs in the cloud');
  }
  const base = process.env.OLLAMA_BASE_URL?.trim();
  const host = process.env.OLLAMA_HOST?.trim();
  let address = base || 'http://localhost:11434/v1';
  if (!base && host) {
    const full = /^:?\d+$/.test(host) ? `localhost:${host.replace(':', '')}` : host;
    const url = URL.parse(/^https?:\/\//i.test(full) ? full : `http://${full}`);
    if (!url) throw denied('OLLAMA_HOST is not an address');
    if (url.hostname === '0.0.0.0') url.hostname = '127.0.0.1';
    if (!url.port && !/:\d+(?:\/|$)/.test(full)) url.port = '11434';
    const path = url.pathname.replace(/\/+$/, '');
    url.pathname = path.endsWith('/v1') ? path : `${path}/v1`;
    address = url.href;
  }
  const url = URL.parse(address);
  const name = url?.hostname.replace(/^\[|\]$/g, '') ?? '';
  const here =
    name === 'localhost' || name === '::1' || (isIP(name) === 4 && name.startsWith('127.'));
  if (!url || !/^https?:$/.test(url.protocol) || !here) {
    throw denied('the address of Ollama is not on this computer');
  }
  return url.href;
}

async function count(graphFile: string): Promise<{ nodes: number; edges: number }> {
  try {
    const graph = JSON.parse(await readFile(graphFile, 'utf8')) as {
      nodes?: unknown;
      links?: unknown;
      edges?: unknown;
    };
    const edges = graph.links ?? graph.edges;
    if (Array.isArray(graph.nodes) && Array.isArray(edges)) {
      return { nodes: graph.nodes.length, edges: edges.length };
    }
  } catch {
    throw engineFailed('graphify', 'graph.json is missing or is not JSON');
  }
  throw new NothingToAnalyze('graphify', 'graph.json has no nodes and links');
}
