import { applyAppearance } from './appearance.js';

// Capture the launch parameters before a user can change the route during SDK loading.
const fragment = location.hash.slice(1);
// Telegram appends its fields after '?' when the Mini App URL already has a route.
const launchParams = new URLSearchParams(fragment.slice(fragment.indexOf('?') + 1));
const telegramFields = params => [...params.keys()].some(key => key.startsWith('tgWebApp'));
const nativeLaunch = telegramFields(launchParams);
const miniPath = ['/mini', '/mini/'].includes(location.pathname);
export const telegramEntry = miniPath || nativeLaunch || Boolean(window.Telegram?.WebApp?.initData);

// Native clients expose a bridge, Telegram Web runs in a frame, and the router
// marks existing verified history entries so a reload can reuse the SDK launch.
function hasTelegramHost() {
  if (window.TelegramWebviewProxy != null || typeof window.external?.notify === 'function' || history.state?.rhythmMiniEntry) return true;
  if (window.parent === window) return false;
  try { return window.parent.location.origin !== location.origin; }
  catch { return true; } // A cross-origin Telegram Web frame.
}

async function loadSDK() {
  let sectionURL, patchedURL;
  function restoreLaunchFields() {
    if (!nativeLaunch || location.hash.slice(1) === fragment) return;
    const [section, query = ''] = location.hash.slice(1).split('?', 2);
    if (telegramFields(new URLSearchParams(query || section))) return;
    const current = new URLSearchParams(query);
    for (const [key, value] of launchParams) {
      if (key.startsWith('tgWebApp')) current.set(key, value);
    }
    // The external script parses the live URL at execution. Restore the signed
    // fragment locally for its read without adding a browser history entry.
    sectionURL = location.href;
    history.replaceState(history.state, '', '#' + section + '?' + current);
    patchedURL = location.href;
  }
  restoreLaunchFields();
  window.addEventListener('hashchange', restoreLaunchFields);
  try {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const timeout = setTimeout(() => { script.remove(); reject(new Error('Telegram SDK не загрузился. Проверьте соединение и нажмите «Повторить».')); }, 8000);
      script.src = 'https://telegram.org/js/telegram-web-app.js?65';
      script.onload = () => { clearTimeout(timeout); resolve(); };
      script.onerror = () => { clearTimeout(timeout); script.remove(); reject(new Error('Не удалось подключиться к Telegram.')); };
      document.head.append(script);
    });
  } finally {
    window.removeEventListener('hashchange', restoreLaunchFields);
    if (location.href === patchedURL) history.replaceState(history.state, '', sectionURL);
  }
}

export async function initializeTelegram(onBack, stopSystemAppearance) {
  if (!telegramEntry) return { app: null, preview: false };
  if (!window.Telegram?.WebApp) {
    if (!nativeLaunch && !hasTelegramHost()) return { app: null, preview: true };
    await loadSDK();
  }
  const app = window.Telegram?.WebApp;
  // The SDK fills missing URL fields from sessionStorage on reload. A new native
  // launch must provide its own signature, even if a previous user's value is cached.
  if ((nativeLaunch && (!launchParams.get('tgWebAppData') || app?.initData !== launchParams.get('tgWebAppData')))
      || (!app?.initData && (hasTelegramHost() || (app?.platform && app.platform !== 'unknown')))) {
    throw new Error('Telegram не передал данные для входа. Откройте Mini App из меню бота ещё раз.');
  }
  if (!app?.initData) return { app: null, preview: true };
  stopSystemAppearance();
  document.body.classList.add('telegram');
  const applyTheme = () => {
    const color = applyAppearance(app.colorScheme) || 'bg_color';
    // CSS reacts to the theme attribute without rebuilding forms or losing focus.
    if (!app.isVersionAtLeast('6.1')) return;
    app.setHeaderColor(app.isVersionAtLeast('6.9') ? color : 'bg_color');
    app.setBackgroundColor(color);
    if (app.isVersionAtLeast('7.10')) app.setBottomBarColor(color);
  };
  applyTheme();
  app.onEvent('themeChanged', applyTheme);
  if (app.isVersionAtLeast('6.1')) app.BackButton.onClick(onBack);
  app.ready();
  app.expand();
  return { app, preview: false };
}
