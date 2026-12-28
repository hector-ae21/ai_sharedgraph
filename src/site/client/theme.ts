/** The key under which the chosen theme is kept. */
const THEME_KEY = 'sharedgraph-theme';

/** Applies the theme chosen before, when the browser lets the page read it. */
function restoreTheme(): void {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
  } catch {
    return;
  }
}

restoreTheme();
