type SearchModel = import('../../types/site.js').SiteModel;
type SearchIndex = import('../../types/site.js').SiteSearchIndex;

/**
 * A text without accents or case, for comparing what people type.
 *
 * @param text - Any text.
 * @returns It folded.
 */
function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** A name without the dot of a method or the parentheses of a function. */
function plainName(name: string): string {
  return name.replace(/^\./, '').replace(/\(\)$/, '');
}

/**
 * Folds the names of a model once.
 *
 * @param model - The model.
 * @returns The index.
 */
function searchIndex(model: SearchModel): SearchIndex {
  const names: string[] = [];
  for (let node = 0; node < model.count; node += 1) {
    names.push(foldText(plainName(nameOf(model, node))));
  }
  return { names, files: model.graph.files.map(foldText) };
}

/** `0` for the exact name, `1` a prefix, `2` a substring, `3` a match of the path only. */
function scoreOf(name: string, path: string, query: string): number {
  const at = name.indexOf(query);
  if (at === 0) return name.length === query.length ? 0 : 1;
  if (at > 0) return 2;
  return path.includes(query) ? 3 : -1;
}

/**
 * The nodes whose name or file matches, the closest matches and then the most
 * connected first.
 *
 * @param model - The model.
 * @param index - Its folded names.
 * @param text - What was typed.
 * @param limit - Most nodes to return.
 * @returns The nodes and how many matched.
 */
function searchSymbols(
  model: SearchModel,
  index: SearchIndex,
  text: string,
  limit: number,
): { nodes: number[]; total: number } {
  const query = plainName(foldText(text.trim()).replace(/\\/g, '/'));
  if (!query) return { nodes: [], total: 0 };
  const found: { node: number; score: number; degree: number }[] = [];
  for (let node = 0; node < model.count; node += 1) {
    const path = index.files[fileOf(model, node)] ?? '';
    const score = scoreOf(index.names[node] ?? '', path, query);
    if (score >= 0) found.push({ node, score, degree: degreeOf(model, node) });
  }
  found.sort(
    (a, b) =>
      a.score - b.score ||
      b.degree - a.degree ||
      (index.names[a.node] ?? '').length - (index.names[b.node] ?? '').length ||
      a.node - b.node,
  );
  return { nodes: found.slice(0, limit).map(({ node }) => node), total: found.length };
}
