type NeighborModel = import('../../types/site.js').SiteModel;
type Neighbors = import('../../types/site.js').SiteNeighbors;
type Neighborhood = import('../../types/site.js').SiteNeighborhood;

/** The other ends of some edges, grouped by relation. */
function groupEdges(model: NeighborModel, edges: Int32Array, otherEnd: 0 | 1): Neighbors[] {
  const groups = new Map<number, Set<number>>();
  for (const edge of edges) {
    const node = model.graph.edges[edge * 3 + otherEnd] as number;
    const relation = model.graph.edges[edge * 3 + 2] as number;
    const known = groups.get(relation);
    if (known) known.add(node);
    else groups.set(relation, new Set([node]));
  }
  return [...groups]
    .map(([relation, nodes]) => ({
      relation,
      nodes: [...nodes].sort(
        (a, b) => nameOf(model, a).localeCompare(nameOf(model, b), 'en') || a - b,
      ),
    }))
    .sort((a, b) => b.nodes.length - a.nodes.length || a.relation - b.relation);
}

/**
 * What is next to a node.
 *
 * @param model - The model.
 * @param node - The node.
 * @returns Its neighbors in each direction.
 */
function neighborhood(model: NeighborModel, node: number): Neighborhood {
  const into = model.into.subarray(model.intoStart[node], model.intoStart[node + 1]);
  const out = model.out.subarray(model.outStart[node], model.outStart[node + 1]);
  return { incoming: groupEdges(model, into, 0), outgoing: groupEdges(model, out, 1) };
}

/**
 * Shares a number of places between groups, one at a time, so that every group
 * gets one before any gets two.
 *
 * @param sizes - How many each group holds.
 * @param places - How many can be shown.
 * @returns How many of each group to show.
 */
function sharePlaces(sizes: number[], places: number): number[] {
  const shown = sizes.map(() => 0);
  let left = places;
  for (let given = true; given && left > 0;) {
    given = false;
    for (let group = 0; group < sizes.length && left > 0; group += 1) {
      if ((shown[group] as number) >= (sizes[group] as number)) continue;
      shown[group] = (shown[group] as number) + 1;
      left -= 1;
      given = true;
    }
  }
  return shown;
}
