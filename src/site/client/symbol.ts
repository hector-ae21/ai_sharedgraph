type SymbolModel = import('../../types/site.js').SiteModel;
type SymbolSide = import('../../types/site.js').SiteNeighbors[];

/** Neighbors a group lists at first, and how many more each time. */
const LIST_ROWS = 15;
const LIST_MORE = 100;

function neighborRow(model: SymbolModel, node: number, base: string): HTMLLIElement {
  return el(
    'li',
    {},
    el(
      'a',
      { href: `${base}/${node}` },
      el('code', {}, nameOf(model, node)),
      el('small', {}, placeOf(model, node)),
    ),
  );
}

/** One direction as lists, one for each relation. */
function sideLists(model: SymbolModel, title: string, side: SymbolSide, base: string): HTMLElement {
  const groups = side.map(({ relation, nodes }) => {
    const row = (index: number) => neighborRow(model, nodes[index] as number, base);
    return el(
      'div',
      { 'data-group': `${title.toLowerCase()}-${relation}` },
      el(
        'h4',
        {},
        relationKey(model, relation),
        el('span', { class: 'muted' }, ` ${nodes.length.toLocaleString('en-US')}`),
      ),
      moreList(nodes.length, row, LIST_ROWS, LIST_MORE),
    );
  });
  const none = el('p', { class: 'muted' }, 'None in this graph.');
  return el(
    'section',
    { class: 'card' },
    el('h3', {}, title),
    ...(groups.length ? groups : [none]),
  );
}

/** Lists more of one relation and puts the keyboard on what appeared. */
function expandGroup(side: string, relation: number): void {
  const group = document.querySelector(`[data-group="${side}-${relation}"]`);
  group?.scrollIntoView({ block: 'start' });
  group?.querySelector<HTMLButtonElement>('button.more')?.click();
}

/** The drawing of a symbol, drawn again when the width of its place changes. */
function figure(model: SymbolModel, node: number, base: string): HTMLElement {
  const holder = el('div', { class: 'canvas' });
  let drawn = 0;
  const observer = new ResizeObserver(() => {
    const width = Math.floor(holder.clientWidth);
    if (!holder.isConnected) return observer.disconnect();
    if (width === drawn || width === 0) return;
    drawn = width;
    holder.replaceChildren(drawing(model, node, width, base, expandGroup));
  });
  observer.observe(holder);
  return holder;
}

/** The relations around a symbol, as a legend. */
function legend(model: SymbolModel, sides: SymbolSide[]): HTMLElement {
  const relations = [...new Set(sides.flat().map(({ relation }) => relation))].sort(
    (a, b) => a - b,
  );
  const items = relations.map((relation) => el('li', {}, relationKey(model, relation)));
  return el('ul', { class: 'legend', 'aria-label': 'Relation kinds' }, ...items);
}

/**
 * One symbol: what it is, a drawing of what is next to it and the same as lists.
 *
 * @param model - The graph.
 * @param node - The symbol.
 * @param base - Address of the project view.
 * @returns The view.
 */
function symbolView(model: SymbolModel, node: number, base: string): HTMLElement {
  const { incoming, outgoing } = neighborhood(model, node);
  const kind = kindOf(model, node);
  const around = incoming.length + outgoing.length > 0;
  return el(
    'div',
    {},
    el('p', {}, el('a', { href: base }, 'Overview')),
    el('h2', { class: 'symbol', tabindex: '-1' }, nameOf(model, node)),
    el(
      'p',
      { class: 'place' },
      kind ? el('span', { class: 'badge' }, kind) : null,
      el('code', {}, placeOf(model, node) || 'No file in the graph'),
    ),
    around
      ? el(
          'div',
          { class: 'card figure' },
          legend(model, [incoming, outgoing]),
          figure(model, node, base),
        )
      : null,
    el(
      'div',
      { class: 'sides' },
      sideLists(model, 'Incoming', incoming, base),
      sideLists(model, 'Outgoing', outgoing, base),
    ),
  );
}
