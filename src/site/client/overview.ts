type OverviewModel = import('../../types/site.js').SiteModel;

/** Rows a list of the overview shows at first, and how many more each time. */
const OVERVIEW_ROWS = 8;
const MORE_ROWS = 50;

/**
 * A list that shows its first items and more on demand, so that a long one costs
 * nothing until it is asked for.
 *
 * @param total - How many items there are.
 * @param item - Makes one of them.
 * @param first - How many to show at first.
 * @param step - How many more each time.
 * @returns The list and its button.
 */
function moreList(
  total: number,
  item: (index: number) => HTMLLIElement,
  first: number,
  step: number,
): HTMLElement {
  const list = el('ul', { class: 'rows' });
  const more = button('', { class: 'more' }, () => {
    const from = list.children.length;
    add(step);
    list.children[from]?.querySelector<HTMLElement>('a, button')?.focus();
  });
  const add = (amount: number): void => {
    const end = Math.min(total, list.children.length + amount);
    for (let index = list.children.length; index < end; index += 1) list.append(item(index));
    const left = total - end;
    const next = Math.min(left, step).toLocaleString('en-US');
    const rest = left > step ? ` of ${left.toLocaleString('en-US')}` : '';
    more.textContent = `Show ${next} more${rest}`;
    more.hidden = left === 0;
  };
  add(first);
  return el('div', {}, list, more);
}

/** A row with a bar as long as its share of the largest. */
function barRow(label: Child, value: number, largest: number): HTMLLIElement {
  const row = el(
    'li',
    { class: 'bar' },
    label,
    el('span', { class: 'value' }, value.toLocaleString('en-US')),
  );
  row.style.setProperty('--share', `${largest ? (100 * value) / largest : 0}%`);
  return row;
}

/** Symbols counted by file and by folder, and the node of each file. */
function countFiles(model: OverviewModel) {
  const files = new Map<number, number>();
  const nodes = new Map<number, number>();
  for (let node = 0; node < model.count; node += 1) {
    const file = fileOf(model, node);
    if (file < 0) continue;
    if (kindOf(model, node) === 'file') nodes.set(file, node);
    else files.set(file, (files.get(file) ?? 0) + 1);
  }
  const folders = new Map<string, number>();
  for (const [file, symbols] of files) {
    const path = model.graph.files[file] ?? '';
    const folder = path.slice(0, path.lastIndexOf('/') + 1) || './';
    folders.set(folder, (folders.get(folder) ?? 0) + symbols);
  }
  const most = <K>(counts: Map<K, number>): [K, number][] =>
    [...counts].sort((a, b) => b[1] - a[1]);
  return { files: most(files), folders: most(folders), nodes };
}

function panel(title: string, content: HTMLElement): HTMLElement {
  return el('section', { class: 'card' }, el('h3', {}, title), content);
}

/** The most connected symbols, files left out. */
function connected(model: OverviewModel, base: string): HTMLElement {
  const symbols: [number, number][] = [];
  for (let node = 0; node < model.count; node += 1) {
    const degree = degreeOf(model, node);
    if (degree > 0 && kindOf(model, node) !== 'file') symbols.push([node, degree]);
  }
  symbols.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const largest = symbols[0]?.[1] ?? 0;
  const row = (index: number): HTMLLIElement => {
    const [node, degree] = symbols[index] as [number, number];
    const link = el(
      'a',
      { href: `${base}/${node}` },
      el('code', {}, nameOf(model, node)),
      el('small', {}, placeOf(model, node)),
    );
    return barRow(link, degree, largest);
  };
  return moreList(symbols.length, row, OVERVIEW_ROWS, MORE_ROWS);
}

function relationCounts(model: OverviewModel): HTMLElement {
  const counts = model.graph.relations.map(() => 0);
  for (let at = 2; at < model.graph.edges.length; at += 3) {
    const relation = model.graph.edges[at] as number;
    counts[relation] = (counts[relation] as number) + 1;
  }
  const order = counts
    .map((value, relation) => ({ value, relation }))
    .sort((a, b) => b.value - a.value);
  const row = (index: number): HTMLLIElement => {
    const { value, relation } = order[index] as { value: number; relation: number };
    return barRow(el('span', {}, relationKey(model, relation)), value, order[0]?.value ?? 0);
  };
  return moreList(order.length, row, OVERVIEW_ROWS, MORE_ROWS);
}

/**
 * What a project holds, before a symbol is chosen.
 *
 * @param model - The graph.
 * @param base - Address of the project view.
 * @param search - Searches for a text.
 * @returns The view.
 */
function overviewView(
  model: OverviewModel,
  base: string,
  search: (text: string) => void,
): HTMLElement {
  const { files, folders, nodes } = countFiles(model);
  const folderRow = (index: number): HTMLLIElement => {
    const [folder, symbols] = folders[index] as [string, number];
    const text = folder === './' ? '' : folder;
    const label = text
      ? button(folder, { class: 'link mono' }, () => search(text))
      : el('code', {}, folder);
    return barRow(label, symbols, folders[0]?.[1] ?? 0);
  };
  const fileRow = (index: number): HTMLLIElement => {
    const [file, symbols] = files[index] as [number, number];
    const path = el('code', {}, model.graph.files[file] ?? '');
    const node = nodes.get(file);
    const label = node === undefined ? path : el('a', { href: `${base}/${node}` }, path);
    return barRow(label, symbols, files[0]?.[1] ?? 0);
  };
  return el(
    'div',
    {},
    el('h2', { tabindex: '-1' }, 'Overview'),
    el(
      'p',
      { class: 'muted' },
      `${counted(model.count, 'node')} and ${counted(model.graph.edges.length / 3, 'edge')} in ${counted(model.graph.files.length, 'file')}.`,
    ),
    el(
      'div',
      { class: 'panels' },
      panel(
        'Folders by number of symbols',
        moreList(folders.length, folderRow, OVERVIEW_ROWS, MORE_ROWS),
      ),
      panel(
        'Files by number of symbols',
        moreList(files.length, fileRow, OVERVIEW_ROWS, MORE_ROWS),
      ),
      panel('Most connected symbols', connected(model, base)),
      panel('Relations', relationCounts(model)),
    ),
  );
}
