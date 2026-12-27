import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { currentProject } from '../../src/core/project.js';
import type { CallOptions, Graph, QueryContext } from '../../src/types/index.js';
import { gitIn, project } from '../support/sandbox.js';

export const OPTIONS: CallOptions = { deep: false, tests: false, limit: 30 };

/** A node: `[id, label, file, line]`, or a class when the label has no parentheses. */
export type Node = [string, string, string, number];
/** An edge: `[source, target, relation, file, line]`. */
export type Edge = [string, string, string, string?, number?];

export function graph(nodes: Node[], edges: Edge[] = []): Graph {
  return {
    nodes: nodes.map(([id, label, file, line]) => ({
      id,
      label,
      source_file: file,
      source_location: `L${line}`,
      _callable: true,
      ...(label.endsWith(')') ? {} : { _callable_class: true }),
    })),
    edges: edges.map(([source, target, relation, file, line]) => ({
      source,
      target,
      relation,
      ...(file ? { source_file: file, source_location: `L${line}` } : {}),
    })),
  };
}

/** A repository with the files, and a graph built at its first commit. */
export async function context(files: Record<string, string>, built: Graph): Promise<QueryContext> {
  const root = project('https://example.invalid/acme/app.git', files);
  const found = await currentProject(root);
  if (!found) throw new Error('the fixture is not a project');
  return {
    graph: built,
    project: found,
    meta: {
      formatVersion: 1,
      project: found.id,
      branch: 'main',
      commit: found.head,
      committedAt: new Date().toISOString(),
      builtAt: new Date().toISOString(),
      engine: { id: 'graphify', version: '0.9.134' },
      model: 'none',
      files: [],
      counts: { nodes: built.nodes.length, edges: built.edges.length },
    },
  };
}

export function commit(root: string, name: string, content: string): void {
  mkdirSync(dirname(join(root, name)), { recursive: true });
  writeFileSync(join(root, name), content);
  gitIn(root, 'add', name);
  gitIn(root, 'commit', '--quiet', '-m', name);
}

export function lines(...source: string[]): string {
  return `${source.join('\n')}\n`;
}
