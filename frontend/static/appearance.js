export function applyAppearance(scheme) {
  const root = document.documentElement;
  root.dataset.theme = scheme === 'dark' ? 'dark' : 'light';
  const background = getComputedStyle(root).getPropertyValue('--bg').trim();
  document.querySelector('meta[name="theme-color"]').content = background;
  return background;
}

// The browser and WKWebView follow the OS. The Telegram host
// supplies its own preference, which can differ from the device preference.
export function followSystemAppearance() {
  const preference = window.matchMedia('(prefers-color-scheme: dark)');
  const update = () => applyAppearance(preference.matches ? 'dark' : 'light');
  update();
  preference.addEventListener('change', update);
  return () => preference.removeEventListener('change', update);
}
