import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildGraph } from '../../src/sync/build.js';
import type { Engine, GraphBundle, ProjectId } from '../../src/types/index.js';
import { fakeEngine } from '../storage/fixtures.js';
import { folder } from '../support/sandbox.js';

export const ID: ProjectId = {
  host: 'example.invalid',
  owner: 'acme',
  name: 'app',
  key: 'example.invalid/acme/app',
};

/** Builds a graph of a project whose nodes and report are the ones given. */
export function buildWith(
  root: string,
  nodes: Record<string, unknown>[],
  report?: string,
  id: ProjectId = ID,
): Promise<GraphBundle> {
  const engine: Engine = {
    ...fakeEngine(),
    build: async ({ output }) => {
      mkdirSync(output, { recursive: true });
      const graphFile = join(output, 'graph.json');
      writeFileSync(graphFile, JSON.stringify({ nodes, links: [] }));
      const counts = { nodes: nodes.length, edges: 0 };
      if (report === undefined) return { graphFile, counts };
      const reportFile = join(output, 'report.md');
      writeFileSync(reportFile, report);
      return { graphFile, reportFile, counts };
    },
  };
  const settings = { engine: 'graphify', model: 'none' as const, exclude: [] };
  return buildGraph({ id, root, ref: 'HEAD' }, settings, engine);
}

/** A new SSH key pair without passphrase. */
export function sshKey(): { path: string; public: string } {
  const path = join(folder(), 'key');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'test', '-f', path]);
  const [type, value] = readFileSync(`${path}.pub`, 'utf8').split(' ');
  return { path, public: `${type} ${value}` };
}
