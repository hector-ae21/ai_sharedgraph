type LegendModel = import('../../types/site.js').SiteModel;

/** How many line styles relations are told apart with. */
const STYLES = 6;

/**
 * The line style and the name of a relation, so that color is never the only
 * thing that tells one from another.
 *
 * @param model - The graph.
 * @param relation - Number of the relation.
 * @returns The key.
 */
function relationKey(model: LegendModel, relation: number): HTMLElement {
  const sample = svg(
    'svg',
    { class: 'sample', viewBox: '0 0 28 8', 'aria-hidden': 'true' },
    svg('path', { class: `edge style-${relation % STYLES}`, d: 'M1 4H27' }),
  );
  return el('span', { class: 'key' }, sample, model.graph.relations[relation] ?? '');
}
