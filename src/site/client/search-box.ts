type BoxModel = import('../../types/site.js').SiteModel;
type BoxIndex = import('../../types/site.js').SiteSearchIndex;

/** Most results listed at once. */
const RESULTS = 50;

/** The search of a project view. */
interface SearchBox {
  element: HTMLElement;
  search: (text: string) => void;
  close: () => void;
}

function resultOption(model: BoxModel, node: number, position: number): HTMLLIElement {
  const kind = kindOf(model, node);
  return el(
    'li',
    { id: `result-${position}`, role: 'option', 'aria-selected': 'false', 'data-node': `${node}` },
    el('code', {}, nameOf(model, node)),
    kind ? el('span', { class: 'badge' }, kind) : null,
    el('small', {}, placeOf(model, node)),
  );
}

/** Marks the result the keyboard is on. */
function select(input: HTMLInputElement, list: HTMLElement, position: number): void {
  const options = [...list.children];
  options.forEach((option, at) => option.setAttribute('aria-selected', String(at === position)));
  const chosen = options[position];
  if (chosen) input.setAttribute('aria-activedescendant', chosen.id);
  else input.removeAttribute('aria-activedescendant');
  chosen?.scrollIntoView({ block: 'nearest' });
}

/** Moves through the results, opens one or closes the list. */
function searchKey(
  event: KeyboardEvent,
  input: HTMLInputElement,
  list: HTMLElement,
  actions: { open: (option: Element) => void; show: () => void; close: () => void },
): void {
  const options = [...list.children];
  const at = options.findIndex((option) => option.getAttribute('aria-selected') === 'true');
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (list.hidden) return actions.show();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    if (options.length) select(input, list, (at + step + options.length) % options.length);
  } else if (event.key === 'Enter') {
    event.preventDefault();
    const chosen = options[Math.max(at, 0)];
    if (chosen && !list.hidden) actions.open(chosen);
  } else if (event.key === 'Escape' && !list.hidden) {
    event.preventDefault();
    actions.close();
  }
}

/**
 * A search by symbol or file name, with a list that the keyboard moves through.
 *
 * @param model - The graph.
 * @param base - Address of the project view.
 * @returns The box.
 */
function searchBox(model: BoxModel, base: string): SearchBox {
  let index: BoxIndex | undefined;
  const input = el('input', {
    id: 'search',
    type: 'text',
    role: 'combobox',
    'aria-controls': 'results',
    'aria-expanded': 'false',
    'aria-autocomplete': 'list',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: 'Symbol or file name',
  });
  const list = el('ul', { id: 'results', role: 'listbox', 'aria-label': 'Results' });
  const status = el('p', { class: 'muted status', role: 'status', 'aria-live': 'polite' });
  list.hidden = true;
  const close = (): void => {
    list.hidden = true;
    status.textContent = '';
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const show = (): void => {
    index ??= searchIndex(model);
    const { nodes, total } = searchSymbols(model, index, input.value, RESULTS);
    if (!input.value.trim()) return close();
    list.replaceChildren(...nodes.map((node, at) => resultOption(model, node, at)));
    list.hidden = nodes.length === 0;
    input.setAttribute('aria-expanded', String(nodes.length > 0));
    const more = total > nodes.length ? `, the first ${nodes.length} listed` : '';
    status.textContent = total ? `${counted(total, 'result')}${more}` : 'No results';
    if (nodes.length) select(input, list, 0);
  };
  const open = (option: Element): void => {
    close();
    location.hash = `${base}/${option.getAttribute('data-node')}`;
  };
  input.addEventListener('input', show);
  input.addEventListener('keydown', (event) =>
    searchKey(event, input, list, { open, show, close }),
  );
  list.addEventListener('mousedown', (event) => event.preventDefault());
  list.addEventListener('click', (event) => {
    const option = (event.target as Element).closest('[role="option"]');
    if (option) open(option);
  });
  input.addEventListener('blur', close);
  const search = (text: string): void => {
    input.value = text;
    input.focus();
    show();
  };
  const element = el(
    'div',
    { class: 'search', role: 'search' },
    el('label', { for: 'search' }, 'Search this project'),
    input,
    status,
    list,
  );
  return { element, search, close };
}
