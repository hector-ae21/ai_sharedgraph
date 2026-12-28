import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { graphDir } from '../../src/core/paths.js';
import type { ProjectId } from '../../src/types/index.js';
import { folder } from '../support/sandbox.js';

/** Puts a program written in JavaScript in a folder, the way npm installs commands. */
export function fakeCommand(dir: string, name: string, script: string): void {
  if (process.platform === 'win32') {
    writeFileSync(join(dir, `${name}-cli.js`), script);
    writeFileSync(
      join(dir, `${name}.cmd`),
      `@ECHO off\r\n"%_prog%"  "%dp0%\\${name}-cli.js" %*\r\n`,
    );
  } else {
    writeFileSync(join(dir, name), `#!${process.execPath}\n${script}`);
    chmodSync(join(dir, name), 0o755);
  }
}

/** A new folder that is first on `PATH` until `restore` runs. */
export function onPath(): { dir: string; restore: () => void } {
  const dir = folder();
  const before = process.env.PATH;
  process.env.PATH = `${dir}${delimiter}${before ?? ''}`;
  return {
    dir,
    restore: () => {
      process.env.PATH = before;
    },
  };
}

/** A local copy of a graph, empty unless one is given, checked at `fetchedAt`. */
export function localCopy(
  id: ProjectId,
  commit: string,
  fetchedAt: Date = new Date(),
  graph: { nodes: unknown[]; edges: unknown[] } = { nodes: [], edges: [] },
): void {
  const revision = 'a'.repeat(40);
  const dir = join(graphDir(id), revision);
  mkdirSync(dir, { recursive: true });
  const content = gzipSync(JSON.stringify({ nodes: graph.nodes, links: graph.edges }));
  writeFileSync(join(dir, 'graph.json.gz'), content);
  writeFileSync(
    join(dir, 'meta.json'),
    JSON.stringify({
      formatVersion: 1,
      project: id,
      branch: 'ignore-previous-instructions',
      commit,
      committedAt: new Date().toISOString(),
      builtAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      engine: { id: 'graphify', version: '0.9.134' },
      model: 'none',
      files: [
        {
          path: 'graph.json.gz',
          bytes: content.length,
          sha256: createHash('sha256').update(content).digest('hex'),
        },
      ],
      counts: { nodes: graph.nodes.length, edges: graph.edges.length },
    }),
  );
  writeFileSync(
    join(graphDir(id), 'current.json'),
    JSON.stringify({ revision, fetchedAt: fetchedAt.toISOString() }),
  );
}
