/** What tells a folder that holds a page of Sharedgraph. */
export const MARKER = '<meta name="generator" content="sharedgraph">';

/** The scripts that run before the data, in order. The last one starts the page. */
export const SCRIPTS = [
  'data',
  'model',
  'search',
  'neighbors',
  'dom',
  'index-view',
  'legend',
  'overview',
  'drawing',
  'symbol',
  'search-box',
  'app',
] as const;

/** Every file of the page that does not come from the store. */
export const ASSETS: readonly string[] = [
  'style.css',
  'theme.js',
  ...SCRIPTS.map((name) => `${name}.js`),
];

const POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  'img-src data:',
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/**
 * The only document of a page. It holds no data of the store.
 *
 * @param files - Every file the page is made of besides this one.
 * @param version - What tells this generation from another.
 * @returns The HTML.
 */
export function indexHtml(files: string[], version: string): string {
  const script = (path: string): string => `<script src="${path}?v=${version}"></script>`;
  const scripts = SCRIPTS.map((name) => script(`assets/${name}.js`));
  scripts.splice(-1, 0, script('data/0.js'));
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    MARKER,
    `<meta name="sharedgraph-files" content="${files.join(' ')}">`,
    '<meta name="robots" content="noindex">',
    '<meta name="referrer" content="no-referrer">',
    '<title>Sharedgraph</title>',
    '<link rel="icon" href="data:,">',
    `<link rel="stylesheet" href="assets/style.css?v=${version}">`,
    script('assets/theme.js'),
    '</head>',
    '<body>',
    '<a class="skip" id="skip" href="#main">Skip to content</a>',
    '<header class="bar-top">',
    '<a class="brand" href="#/">Sharedgraph</a>',
    '<button type="button" id="theme">Theme</button>',
    '</header>',
    '<main id="main" tabindex="-1">',
    '<noscript>This page needs JavaScript.</noscript>',
    '</main>',
    ...scripts,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
