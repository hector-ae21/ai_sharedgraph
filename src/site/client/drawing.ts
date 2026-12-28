type DrawingModel = import('../../types/site.js').SiteModel;
type DrawingSide = import('../../types/site.js').SiteNeighbors[];

/** Width under which the drawing is a single column. */
const NARROW = 620;

const BOX = 30;
const GAP = 6;
const HEADING = 22;
const CHARACTER = 7.3;

/** One line of a side of the drawing: a title, a relation, a neighbor or what is left out. */
interface Row {
  relation: number;
  node?: number;
  expand?: boolean;
  title?: boolean;
  text: string;
  top: number;
}

/** What opens the list of a relation on one side. */
type Expand = (side: 'incoming' | 'outgoing', relation: number) => void;

/** The rows of one side, and the height they take. */
function rowsOf(model: DrawingModel, side: DrawingSide, places: number, title: string) {
  const shown = sharePlaces(
    side.map(({ nodes }) => nodes.length),
    places,
  );
  const rows: Row[] = [];
  let top = 0;
  const add = (height: number, row: Omit<Row, 'top'>): void => {
    rows.push({ ...row, top });
    top += height;
  };
  if (side.length) add(HEADING, { relation: 0, title: true, text: title });
  side.forEach(({ relation, nodes }, group) => {
    const name = model.graph.relations[relation] ?? '';
    const visible = shown[group] ?? 0;
    add(HEADING, { relation, text: `${name} (${nodes.length.toLocaleString('en-US')})` });
    for (const node of nodes.slice(0, visible)) {
      add(BOX + GAP, { relation, node, text: nameOf(model, node) });
    }
    const left = nodes.length - visible;
    if (left > 0) {
      add(HEADING, { relation, expand: true, text: `${left.toLocaleString('en-US')} more` });
    }
  });
  return { rows, height: top };
}

/** A text cut to what fits in a width. */
function fitted(text: string, width: number): string {
  const most = Math.max(4, Math.floor((width - 16) / CHARACTER));
  return text.length > most ? `${text.slice(0, most - 1)}\u2026` : text;
}

function box(text: string, x: number, y: number, width: number, kind: string): SVGGElement {
  return svg(
    'g',
    { class: `box ${kind}` },
    svg('title', {}, text),
    svg('rect', { x, y, width, height: BOX, rx: 6 }),
    svg('text', { x: x + 8, y: y + 19 }, fitted(text, width)),
  );
}

/** A box that leads to its symbol. It is left out of the tab order: the lists do that. */
function rowElement(
  row: Row,
  x: number,
  y: number,
  width: number,
  base: string,
  expand: () => void,
): SVGElement {
  if (row.node !== undefined) {
    const link = { href: `${base}/${row.node}`, tabindex: -1 };
    return svg('a', link, box(row.text, x, y, width, 'next'));
  }
  const kind = row.expand ? 'action' : row.title ? 'side' : 'note';
  const text = svg('text', { class: kind, x, y: y + 15 }, row.text);
  if (row.expand) text.addEventListener('click', expand);
  return text;
}

function line(relation: number, path: string): SVGPathElement {
  return svg('path', { class: `edge style-${relation % STYLES}`, d: path });
}

function curve(x1: number, y1: number, x2: number, y2: number): string {
  const middle = (x1 + x2) / 2;
  return `M${x1} ${y1}C${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`;
}

function arrow(x: number, y: number): SVGPathElement {
  return svg('path', { class: 'head', d: `M${x} ${y}l-7 -4v8z` });
}

/** Incoming on the left, the symbol in the middle and outgoing on the right. */
function wideShapes(
  model: DrawingModel,
  node: number,
  sides: [DrawingSide, DrawingSide],
  width: number,
  base: string,
  expand: Expand,
) {
  const [left, right] = [
    rowsOf(model, sides[0], 14, 'Incoming'),
    rowsOf(model, sides[1], 14, 'Outgoing'),
  ];
  const column = Math.min(320, Math.floor(width * 0.29));
  const height = Math.max(left.height, right.height, 3 * BOX);
  const center = (width - column) / 2;
  const middle = height / 2;
  const lines: SVGElement[] = [];
  const boxes: SVGElement[] = [];
  const place = (side: ReturnType<typeof rowsOf>, x: number, incoming: boolean): void => {
    const offset = (height - side.height) / 2;
    for (const row of side.rows) {
      const y = offset + row.top;
      const open = (): void => expand(incoming ? 'incoming' : 'outgoing', row.relation);
      boxes.push(rowElement(row, x, y, column, base, open));
      if (row.node === undefined) continue;
      const end = y + BOX / 2;
      lines.push(
        line(
          row.relation,
          incoming
            ? curve(column, end, center, middle)
            : curve(center + column, middle, x - 6, end),
        ),
      );
      if (!incoming) lines.push(arrow(x, end));
    }
  };
  place(left, 0, true);
  place(right, width - column, false);
  if (left.rows.length) lines.push(arrow(center, middle));
  boxes.push(box(nameOf(model, node), center, middle - BOX / 2, column, 'self'));
  return { height, shapes: [...lines, ...boxes] };
}

/** One column: incoming above the symbol and outgoing below it, joined by a spine. */
function narrowShapes(
  model: DrawingModel,
  node: number,
  sides: [DrawingSide, DrawingSide],
  width: number,
  base: string,
  expand: Expand,
) {
  const [above, below] = [
    rowsOf(model, sides[0], 7, 'Incoming'),
    rowsOf(model, sides[1], 7, 'Outgoing'),
  ];
  const self = above.height + GAP;
  const height = self + BOX + 2 * GAP + below.height;
  const lines: SVGElement[] = [];
  const boxes: SVGElement[] = [];
  const place = (
    side: ReturnType<typeof rowsOf>,
    offset: number,
    spine: number,
    direction: 'incoming' | 'outgoing',
  ): void => {
    for (const row of side.rows) {
      const y = offset + row.top;
      const open = (): void => expand(direction, row.relation);
      boxes.push(rowElement(row, 24, y, width - 25, base, open));
      if (row.node === undefined) continue;
      lines.push(line(row.relation, `M24 ${y + BOX / 2}H8V${spine}`));
    }
  };
  place(above, 0, self + BOX / 2, 'incoming');
  place(below, self + BOX + 2 * GAP, self + BOX / 2, 'outgoing');
  lines.push(line(0, `M8 ${self + BOX / 2}H24`));
  boxes.push(box(nameOf(model, node), 24, self, width - 25, 'self'));
  return { height, shapes: [...lines, ...boxes] };
}

/**
 * Draws a symbol and what is next to it for a width. It is hidden from assistive
 * technology, which reads the same data in the lists.
 *
 * @param model - The graph.
 * @param node - The symbol.
 * @param width - Width available, in pixels.
 * @param base - Address of the project view.
 * @param expand - Lists more of a relation.
 * @returns The drawing.
 */
function drawing(
  model: DrawingModel,
  node: number,
  width: number,
  base: string,
  expand: Expand,
): SVGSVGElement {
  const { incoming, outgoing } = neighborhood(model, node);
  const shapes = width < NARROW ? narrowShapes : wideShapes;
  const made = shapes(model, node, [incoming, outgoing], width, base, expand);
  return svg(
    'svg',
    {
      class: 'drawing',
      viewBox: `0 0 ${width} ${made.height}`,
      width,
      height: made.height,
      'aria-hidden': 'true',
    },
    ...made.shapes,
  );
}
