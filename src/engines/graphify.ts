import { copyFile, mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { longPathHint, SharedgraphError } from '../core/errors.js';
import { MODEL_POLICIES } from '../core/config.js';
import { run } from '../core/exec.js';
import { home } from '../core/paths.js';
import { clean, redact } from '../core/text.js';
import type { BuildRequest, BuildResult, Engine, ModelPolicy, RunResult } from '../types/index.js';

const MINIMUM = [0, 9, 134] as const;
const BUILD_TIMEOUT_MS = 30 * 60 * 1000;
const VERSION_TIMEOUT_MS = 30_000;
const INSTALL_HINT =
  'Install graphify 0.9.x (0.9.134 or later), or set engines.graphify in config.yml.';

const MODEL_VARIABLE =
  /^(?:ANTHROPIC_|OPENAI_|AZURE_|GEMINI_|GOOGLE_API_KEY$|DEEPSEEK_|MOONSHOT_|KIMI_|OLLAMA_|AWS_|GRAPHIFY_)|_API_KEY$/i;
const GEMINI_KEY = /^(?:GEMINI_API_KEY|GOOGLE_API_KEY)$/i;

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
        `The model policy "${clean(String(request.model))}" is not supported by graphify yet.`,
        { hint: 'Set the model of this project to none or gemini.' },
      );
    }
    const source = resolve(request.source);
    const output = resolve(request.output);
    const inside = relative(source, output);
    if (inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside)) {
      throw new SharedgraphError('engine.failed', 'The output folder is inside the sources.');
    }
    const found = await detect();
    if (!found) {
      throw new SharedgraphError('engine.missing', 'graphify was not found.', {
        hint: INSTALL_HINT,
      });
    }
    if (!supported(found.version)) {
      throw new SharedgraphError(
        'engine.unsupported',
        `graphify ${found.version} is not supported.`,
        { hint: INSTALL_HINT },
      );
    }
    await mkdir(output, { recursive: true });
    const invoke = async (args: string[], model: ModelPolicy): Promise<RunResult> => {
      try {
        return await exec(command, args, {
          cwd: output,
          env: environment(model),
          timeoutMs: BUILD_TIMEOUT_MS,
        });
      } catch (error) {
        throw failed(error instanceof Error ? error.message : String(error));
      }
    };
    const mode = request.model === 'none' ? ['--code-only'] : ['--backend', 'gemini'];
    const excludes = request.exclude.flatMap((pattern) => ['--exclude', pattern]);
    const result = await invoke(
      ['extract', source, ...mode, '--out', output, '--no-gitignore', ...excludes],
      request.model,
    );
    if (result.code !== 0) throw failed(result.stderr);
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
 * Variables for graphify. Those that configure a model are removed, except the
 * Gemini keys when the policy allows Gemini.
 */
function environment(model: ModelPolicy): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const name of Object.keys(process.env)) {
    if (MODEL_VARIABLE.test(name) && !(model === 'gemini' && GEMINI_KEY.test(name))) {
      env[name] = undefined;
    }
  }
  env.GIT_CEILING_DIRECTORIES = home();
  return env;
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
    throw failed('graph.json is missing or is not JSON');
  }
  throw failed('graph.json has no nodes and links');
}

function failed(detail: string): SharedgraphError {
  return new SharedgraphError(
    'engine.failed',
    `graphify failed: ${redact(clean(detail.trim())).slice(-1500)}`,
    longPathHint(detail),
  );
}
