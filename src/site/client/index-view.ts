type SiteIndexData = import('../../types/site.js').SiteIndex;
type Project = import('../../types/site.js').SiteProject;

/** Projects from which the table can be filtered and sorted. */
const HANDFUL = 5;

const STATE_WORDS = { published: 'Published', none: 'No graph', unreadable: 'Unreadable' };

/** How the table is filtered and ordered, kept while other views are open. */
const table = { filter: '', column: 'name', down: false };

/** One column of the table of projects. */
interface Column {
  id: string;
  title: string;
  numeric?: boolean;
  value: (project: Project) => string | number;
  cell: (project: Project) => Child[];
}

const count = (value: number | undefined): string =>
  value === undefined ? '-' : value.toLocaleString('en-US');

function nameCell(project: Project): Child[] {
  const name =
    project.data === undefined
      ? el('span', { class: 'name' }, project.project)
      : el('a', { class: 'name', href: `#/p/${project.data}` }, project.project);
  const url = /^https?:\/\//i.test(project.url ?? '') ? project.url : undefined;
  if (!url) return [name];
  const link = { class: 'repo', href: url, rel: 'noopener noreferrer' };
  return [
    name,
    el('a', { ...link, 'aria-label': `Repository of ${project.project}` }, 'repository'),
  ];
}

function stateCell({ state, problem }: Project): Child[] {
  return [
    el('span', { class: `badge ${state}` }, STATE_WORDS[state]),
    problem ? el('small', {}, problem) : null,
  ];
}

const COLUMNS: Column[] = [
  { id: 'name', title: 'Project', value: (p) => p.project, cell: nameCell },
  { id: 'state', title: 'State', value: (p) => p.state, cell: stateCell },
  { id: 'branch', title: 'Branch', value: (p) => p.branch, cell: (p) => [p.branch] },
  {
    id: 'commit',
    title: 'Commit',
    value: (p) => Date.parse(p.committedAt ?? '') || 0,
    cell: (p) =>
      p.commit
        ? [el('code', {}, p.commit.slice(0, 10)), el('small', {}, ago(p.committedAt ?? ''))]
        : ['-'],
  },
  {
    id: 'built',
    title: 'Built',
    value: (p) => Date.parse(p.builtAt ?? '') || 0,
    cell: (p) => [p.builtAt ? ago(p.builtAt) : '-'],
  },
  {
    id: 'engine',
    title: 'Engine',
    value: (p) => engineText(p.engine),
    cell: (p) => [engineText(p.engine) || '-'],
  },
  { id: 'model', title: 'Model', value: (p) => p.model ?? '', cell: (p) => [p.model ?? '-'] },
  {
    id: 'nodes',
    title: 'Nodes',
    numeric: true,
    value: (p) => p.nodes ?? -1,
    cell: (p) => [count(p.nodes)],
  },
  {
    id: 'edges',
    title: 'Edges',
    numeric: true,
    value: (p) => p.edges ?? -1,
    cell: (p) => [count(p.edges)],
  },
  {
    id: 'bytes',
    title: 'Size',
    numeric: true,
    value: (p) => p.bytes ?? -1,
    cell: (p) => [p.bytes === undefined ? '-' : sizeText(p.bytes)],
  },
];

/** The projects the filter leaves, in the chosen order. */
function arranged(projects: Project[]): Project[] {
  const wanted = foldText(table.filter.trim());
  const column = COLUMNS.find(({ id }) => id === table.column) ?? (COLUMNS[0] as Column);
  const kept = projects.filter((p) =>
    foldText(`${p.project} ${p.branch} ${engineText(p.engine)} ${STATE_WORDS[p.state]}`).includes(
      wanted,
    ),
  );
  return kept.sort((a, b) => {
    const [left, right] = [column.value(a), column.value(b)];
    const order =
      typeof left === 'number' ? left - (right as number) : left.localeCompare(String(right), 'en');
    return (table.down ? -order : order) || a.project.localeCompare(b.project, 'en');
  });
}

function projectRow(project: Project): HTMLTableRowElement {
  const cells = COLUMNS.map((column) => {
    const attributes = { 'data-label': column.title, class: column.numeric ? 'number' : column.id };
    return el('td', attributes, el('div', {}, ...column.cell(project)));
  });
  return el('tr', {}, ...cells);
}

/** The table of projects, with its controls when there are many. */
function projectTable(projects: Project[]): HTMLElement {
  const body = el('tbody');
  const shown = el('p', { class: 'muted', role: 'status' });
  const headers = COLUMNS.map((column) =>
    el('th', { scope: 'col', class: column.numeric ? 'number' : '' }),
  );
  const many = projects.length > HANDFUL;
  const order = el('select', { id: 'order' });
  const update = (): void => {
    const rows = arranged(projects);
    body.replaceChildren(...rows.map(projectRow));
    shown.textContent =
      rows.length === projects.length
        ? ''
        : `${rows.length} of ${counted(projects.length, 'project')}`;
    COLUMNS.forEach((column, index) => {
      const sorted = column.id === table.column;
      const direction = table.down ? 'descending' : 'ascending';
      if (sorted) headers[index]?.setAttribute('aria-sort', direction);
      else headers[index]?.removeAttribute('aria-sort');
    });
    order.value = table.column;
  };
  const sortBy = (id: string): void => {
    table.down = table.column === id ? !table.down : false;
    table.column = id;
    update();
  };
  COLUMNS.forEach((column, index) => {
    const title = many
      ? button(column.title, { class: 'sort' }, () => sortBy(column.id))
      : column.title;
    headers[index]?.append(title);
    order.append(el('option', { value: column.id }, column.title));
  });
  order.addEventListener('change', () => sortBy(order.value));
  const filter = el('input', { id: 'filter', type: 'search', autocomplete: 'off' });
  filter.value = table.filter;
  filter.addEventListener('input', () => {
    table.filter = filter.value;
    update();
  });
  const controls = el(
    'div',
    { class: 'controls' },
    el('div', {}, el('label', { for: 'filter' }, 'Filter projects'), filter),
    el('div', { class: 'narrow' }, el('label', { for: 'order' }, 'Sort by'), order),
  );
  update();
  const head = el('thead', {}, el('tr', {}, ...headers));
  const wrapper = el('div', { class: 'table' }, el('table', {}, head, body));
  return el('section', { 'aria-label': 'Projects' }, many ? controls : null, shown, wrapper);
}

function totals(projects: Project[]): HTMLElement {
  const sum = (key: 'nodes' | 'edges' | 'bytes'): number =>
    projects.reduce((held, project) => held + (project[key] ?? 0), 0);
  const published = projects.filter((project) => project.state === 'published').length;
  const tiles = [
    ['Projects', projects.length.toLocaleString('en-US')],
    ['Published', published.toLocaleString('en-US')],
    ['Nodes', sum('nodes').toLocaleString('en-US')],
    ['Edges', sum('edges').toLocaleString('en-US')],
    ['Graph size', sizeText(sum('bytes'))],
  ] as const;
  const items = tiles.map(([title, value]) =>
    el('div', {}, el('dt', {}, title), el('dd', {}, value)),
  );
  return el('dl', { class: 'totals' }, ...items);
}

function groupList(index: SiteIndexData): HTMLElement | null {
  if (!index.groups.length) return null;
  const byName = new Map(index.projects.map((project) => [project.project, project]));
  const items = index.groups.map((group) => {
    const members = group.projects.map((name) => {
      const data = byName.get(name)?.data;
      return el(
        'li',
        {},
        data === undefined ? el('span', {}, name) : el('a', { href: `#/p/${data}` }, name),
      );
    });
    return el('div', { class: 'card' }, el('h3', {}, group.name), el('ul', {}, ...members));
  });
  const grid = el('div', { class: 'groups' }, ...items);
  return el('section', { 'aria-labelledby': 'groups' }, el('h2', { id: 'groups' }, 'Groups'), grid);
}

/**
 * The first view: the store, its totals, groups and projects.
 *
 * @param index - What the page holds.
 * @returns The view.
 */
function indexView(index: SiteIndexData): HTMLElement {
  const when = el('time', { datetime: index.generatedAt }, dateText(index.generatedAt));
  return el(
    'div',
    {},
    el('h1', { tabindex: '-1' }, index.store),
    el('p', { class: 'muted' }, 'Generated ', when),
    totals(index.projects),
    groupList(index),
    index.projects.length
      ? projectTable(index.projects)
      : el('p', {}, 'The store lists no project.'),
  );
}
