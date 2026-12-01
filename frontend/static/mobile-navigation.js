// Only route names are stored. This preference belongs to this installation,
// so it works before sign-in and never contains diary or Telegram account data.
const preferenceKey = 'rhythm-mobile-tabs-v1';
export const defaultShortcuts = Object.freeze(['week', 'journal', 'insights']);

// initData must be the same value authenticated by /api/auth/telegram.
export function telegramStartDestination(initData, fragment, routes) {
  const section = fragment.slice(1).split('?', 1)[0];
  if (Object.hasOwn(routes, section)) return null;
  return new URLSearchParams(initData).get('start_param') === 'meetings' ? { route: 'gyms?view=meetings', checkin: false } : null;
}

export function validShortcuts(keys, routes) {
  return Array.isArray(keys) && keys.length === defaultShortcuts.length &&
    new Set(keys).size === keys.length &&
    keys.every(key => typeof key === 'string' && key !== 'overview' && Object.hasOwn(routes, key));
}

export function readShortcuts(routes) {
  try {
    const keys = JSON.parse(window.localStorage.getItem(preferenceKey));
    if (validShortcuts(keys, routes)) return keys;
  } catch { /* Some WebViews disable storage. The standard tabs still work. */ }
  return [...defaultShortcuts];
}

export function saveShortcuts(keys, routes) {
  if (!validShortcuts(keys, routes)) throw new Error('Выберите три разных раздела.');
  try {
    window.localStorage.setItem(preferenceKey, JSON.stringify(keys));
    return true;
  } catch {
    return false;
  }
}
