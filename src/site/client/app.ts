type AppIndex = import('../../types/site.js').SiteIndex;
type AppProject = import('../../types/site.js').SiteProject;
type AppGraph = import('../../types/site.js').SiteGraph;
type AppModel = import('../../types/site.js').SiteModel;

/** The project view on screen. */
interface OpenProject {
  id: number;
  search: SearchBox;
  content: HTMLElement;
}

const models = new Map<number, AppModel>();
let opened: OpenProject | null = null;

/** Shows a view in the main area. */
function showMain(view: HTMLElement): void {
  document.getElementById('main')?.replaceChildren(view);
}

/** Puts the keyboard on the heading of a view that replaced another one. */
function focusHeading(view: HTMLElement, selector: string): void {
  window.scrollTo(0, 0);
  view.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
}

function message(title: string, text: string): HTMLElement {
  return el(
    'div',
    {},
    el('p', {}, el('a', { href: '#/' }, 'All projects')),
    el('h1', { tabindex: '-1' }, title),
    el('p', { role: 'status' }, text),
  );
}

function projectHeader(project: AppProject): HTMLElement {
  const facts = el(
    'p',
    { class: 'muted' },
    `Branch ${project.branch}, commit `,
    el('code', {}, project.commit?.slice(0, 10) ?? '-'),
    project.committedAt ? ' of ' : null,
    project.committedAt
      ? el('time', { datetime: project.committedAt }, dateText(project.committedAt))
      : null,
    ', built ',
    project.builtAt ? ago(project.builtAt) : '-',
    ` with ${engineText(project.engine) || '-'}`,
  );
  return el(
    'header',
    {},
    el('p', {}, el('a', { href: '#/' }, 'All projects')),
    el('h1', { tabindex: '-1' }, project.project),
    facts,
  );
}

/** Shows the overview of an open project, or one of its symbols. */
function showContent(model: AppModel, view: OpenProject, node: number | null): void {
  const base = `#/p/${view.id}`;
  view.search.close();
  const content =
    node === null
      ? overviewView(model, base, view.search.search)
      : node < model.count
        ? symbolView(model, node, base)
        : el('p', {}, 'The graph has no such symbol.');
  view.content.replaceChildren(content);
}

function showProject(
  project: AppProject,
  id: number,
  model: AppModel,
  node: number | null,
  moved: boolean,
): void {
  const same = opened?.id === id;
  if (!same) {
    const search = searchBox(model, `#/p/${id}`);
    opened = { id, search, content: el('div') };
    showMain(el('div', {}, projectHeader(project), search.element, opened.content));
  }
  const view = opened as OpenProject;
  showContent(model, view, node);
  if (!moved) return;
  const main = document.getElementById('main') as HTMLElement;
  focusHeading(main, same || node !== null ? 'h2' : 'h1');
}

/** Shows what the address asks for, loading the graph of a project the first time. */
async function route(index: AppIndex, moved: boolean): Promise<void> {
  const asked = location.hash;
  const found = /^#\/p\/(\d{1,9})(?:\/(\d{1,9}))?$/.exec(asked);
  const id = Number(found?.[1]);
  const project = found ? index.projects.find((entry) => entry.data === id) : undefined;
  document.title = project ? `${project.project} - Sharedgraph` : `${index.store} - Sharedgraph`;
  if (!project) {
    opened = null;
    const view = found ? message('Not found', 'The page holds no such project.') : indexView(index);
    showMain(view);
    if (moved) focusHeading(view, 'h1');
    return;
  }
  const node = found?.[2] === undefined ? null : Number(found[2]);
  let model = models.get(id);
  if (!model) {
    opened = null;
    showMain(message(project.project, 'Loading the graph...'));
    try {
      model = buildModel((await loadData(id, index.generatedAt)) as AppGraph);
    } catch {
      if (location.hash === asked) {
        showMain(message(project.project, 'The graph of this project could not be loaded.'));
      }
      return;
    }
    models.set(id, model);
  }
  if (location.hash === asked) showProject(project, id, model, node, moved);
}

/** The theme on screen. */
function darkNow(): boolean {
  const chosen = document.documentElement.dataset.theme;
  return chosen ? chosen === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Switches between light and dark and remembers it where the browser allows it. */
function themeToggle(toggle: HTMLButtonElement): void {
  const label = (): void => {
    toggle.textContent = darkNow() ? 'Light theme' : 'Dark theme';
  };
  toggle.addEventListener('click', () => {
    const next = darkNow() ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    label();
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      return;
    }
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', label);
  label();
}

/** Starts the page. */
function start(): void {
  themeToggle(document.getElementById('theme') as HTMLButtonElement);
  document.getElementById('skip')?.addEventListener('click', (event) => {
    event.preventDefault();
    document.getElementById('main')?.focus();
  });
  const index = payloads.get(0) as AppIndex | undefined;
  if (!index) return showMain(message('Sharedgraph', 'The data of the page could not be loaded.'));
  window.addEventListener('hashchange', () => void route(index, true));
  void route(index, false);
}

start();
