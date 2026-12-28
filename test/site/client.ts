import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import type {
  SiteGraph,
  SiteModel,
  SiteNeighborhood,
  SiteSearchIndex,
} from '../../src/types/index.js';

/** The pure functions of the browser code. */
export interface Client {
  buildModel(graph: SiteGraph): SiteModel;
  nameOf(model: SiteModel, node: number): string;
  degreeOf(model: SiteModel, node: number): number;
  searchIndex(model: SiteModel): SiteSearchIndex;
  searchSymbols(
    model: SiteModel,
    index: SiteSearchIndex,
    text: string,
    limit: number,
  ): { nodes: number[]; total: number };
  neighborhood(model: SiteModel, node: number): SiteNeighborhood;
  sharePlaces(sizes: number[], places: number): number[];
}

/**
 * Runs compiled scripts of the page as a browser does, in one shared scope.
 *
 * @param scripts - Names of the scripts, in order.
 * @param globals - What the scope starts with.
 * @returns The scope.
 */
export function load(scripts: string[], globals: object = {}): Client {
  const context = createContext(globals);
  for (const name of scripts) {
    const url = new URL(`../../src/site/client/${name}.js`, import.meta.url);
    runInContext(readFileSync(url, 'utf8'), context);
  }
  return context as unknown as Client;
}

/** A value made in another scope, as one of this scope. */
export function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
