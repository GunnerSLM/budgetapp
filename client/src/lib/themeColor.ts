// Matches --bg-canvas in client/src/index.css (:root light / .dark)
const THEME_COLOR_LIGHT = '#faf8f5';
const THEME_COLOR_DARK = '#161514';

function getThemeColor(isDark: boolean): string {
  return isDark ? THEME_COLOR_DARK : THEME_COLOR_LIGHT;
}

export function syncThemeColorMeta(isDark: boolean): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', getThemeColor(isDark));
  }
}
