/** Colors of the charts: no graph in neutral gray, Sharedgraph in the accent. */
export const THEMES = {
  light: {
    surface: '#ffffff',
    none: '#8b8d91',
    sharedgraph: '#2a78d6',
    text: '#1f2328',
    muted: '#59636e',
  },
  dark: {
    surface: '#0d1117',
    none: '#6e7681',
    sharedgraph: '#3987e5',
    text: '#e6edf3',
    muted: '#9198a1',
  },
};

const SERIES = [
  ['none', 'Without a graph'],
  ['sharedgraph', 'With Sharedgraph'],
];
const WIDTH = 720;
const LEFT = 130;
const RIGHT = 90;
const BAR = 10;
const GAP = 2;
const GROUP = 16;
const TOP = 62;

/**
 * A chart of horizontal bars, two for each category.
 *
 * @param options - `title`, the `theme` (`light` or `dark`), the `rows` as
 * `{ label, none, sharedgraph }`, each value as `{ value, text }`, and `max`,
 * the value of a full bar.
 * @returns The SVG document.
 */
export function barChart({ title, theme, rows, max }) {
  const color = THEMES[theme];
  const scale = (WIDTH - LEFT - RIGHT) / (max || 1);
  const step = SERIES.length * (BAR + GAP) + GROUP;
  const height = TOP + rows.length * step;
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" role="img" aria-label="${escape(title)}" font-family="-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="12">`,
    `<text x="0" y="16" font-size="14" font-weight="600" fill="${color.text}">${escape(title)}</text>`,
  ];
  SERIES.forEach(([key, name], index) => {
    const x = index * 150;
    parts.push(
      `<rect x="${x}" y="31" width="10" height="10" rx="3" fill="${color[key]}"/>`,
      `<text x="${x + 16}" y="40" fill="${color.muted}">${name}</text>`,
    );
  });
  rows.forEach((row, index) => {
    const top = TOP + index * step;
    parts.push(
      `<text x="${LEFT - 10}" y="${top + BAR + GAP + 3}" text-anchor="end" fill="${color.text}">${escape(row.label)}</text>`,
    );
    SERIES.forEach(([key], series) => {
      const y = top + series * (BAR + GAP);
      const length = Math.max(row[key].value * scale, BAR / 2);
      parts.push(
        `<path d="${bar(LEFT, y, length)}" fill="${color[key]}"/>`,
        `<text x="${number(LEFT + length + 6)}" y="${y + BAR - 1}" font-size="11" fill="${color.muted}">${escape(row[key].text)}</text>`,
      );
    });
  });
  parts.push('</svg>');
  return `${parts.join('\n')}\n`;
}

/** A bar with a square start and a rounded end. */
function bar(x, y, length) {
  const radius = BAR / 2;
  const straight = number(length - radius);
  return `M${x} ${y}h${straight}a${radius} ${radius} 0 0 1 0 ${BAR}h-${straight}z`;
}

function number(value) {
  return Number(value.toFixed(1));
}

function escape(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
}
