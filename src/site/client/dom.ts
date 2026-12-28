/** What may be put inside an element. */
type Child = Node | string | null;

/** Fills an element. Text goes in as text, never as markup. */
function filled<T extends Element>(
  element: T,
  attributes: Record<string, string>,
  children: Child[],
): T {
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children.filter((child) => child !== null));
  return element;
}

/**
 * A new element.
 *
 * @param tag - Its name.
 * @param attributes - Its attributes.
 * @param children - Elements and texts.
 * @returns The element.
 */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  return filled(document.createElement(tag), attributes, children);
}

/** A new element of a drawing. */
function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string | number> = {},
  ...children: Child[]
): SVGElementTagNameMap[K] {
  const texts = Object.fromEntries(
    Object.entries(attributes).map(([name, value]) => [name, String(value)]),
  );
  return filled(document.createElementNS('http://www.w3.org/2000/svg', tag), texts, children);
}

/** A button that runs an action. */
function button(label: string, attributes: Record<string, string>, action: () => void) {
  const element = el('button', { type: 'button', ...attributes }, label);
  element.addEventListener('click', action);
  return element;
}

/** A count with its noun. */
function counted(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
}

/** A size in the largest unit that keeps it above one. */
function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kilo = bytes / 1024;
  if (kilo < 1024) return `${kilo.toFixed(kilo < 10 ? 1 : 0)} KB`;
  return `${(kilo / 1024).toFixed(1)} MB`;
}

/** An engine with its version, empty when a project has none. */
function engineText(engine: { id: string; version: string } | undefined): string {
  return engine ? `${engine.id} ${engine.version}` : '';
}

/** A date and time as people write them, in the zone of the reader. */
function dateText(iso: string): string {
  return new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
}

/** How long ago a moment was. */
function agoText(iso: string, now = Date.now()): string {
  const seconds = (Date.parse(iso) - now) / 1000;
  const format = new Intl.RelativeTimeFormat('en-US', { numeric: 'auto' });
  const units = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['day', 86_400],
    ['hour', 3600],
    ['minute', 60],
  ] as const;
  const unit = units.find(([, size]) => Math.abs(seconds) >= size);
  return unit ? format.format(Math.trunc(seconds / unit[1]), unit[0]) : 'just now';
}

/** A moment shown as how long ago it was, with the date in its title. */
function ago(iso: string): HTMLTimeElement {
  return el('time', { datetime: iso, title: dateText(iso) }, agoText(iso));
}
