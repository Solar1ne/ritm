import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAccount } from '../static/account.js';
import { resetSessionBinding } from '../static/api.js';

const password = 'four quiet mornings together';
const recoveryCode = 'SYNTHETIC-RECOVERY';
const warning = 'Без кода доступ при забытом пароле не восстановить. Новый код можно выпустить позже в настройках аккаунта.';

function dialogHeader(title, subtitle = '', closeAction = 'close') {
  const close = closeAction ? `<button type="button" class="icon-button" data-action="${closeAction}" aria-label="Закрыть">x</button>` : '';
  return `<div class="dialog-header"><h2>${title}</h2>${subtitle ? `<p>${subtitle}</p>` : ''}${close}</div>`;
}
function harness() {
  let dialog = '', closed = 0, saved = false;
  const files = [];
  const account = createAccount({
    getState: () => ({ identity: 'guest', profile: { name: 'Synthetic' }, revision: 4, sessionBinding: 'guest' }),
    dialogHeader, openDialog: value => { dialog = value; }, closeDialog() { closed++; }, toast() {},
    dialogOpen: () => true, isBusy: () => false, isReady: () => true, setBusy() {}, beforeAuth() {}, onError() {},
    signedIn() {}, signedOut: async () => {}, recovered() {},
    saveFile(file, name) { files.push({ file, name }); },
    dialogElement: () => ({ querySelector(selector) {
      const sel = String(selector);
      if (sel.includes('saved')) return dialog.includes('name="saved"') ? { checked: saved } : null;
      if (sel.includes('account-code-saved-form')) return dialog.includes('id="account-code-saved-form"') ? {} : null;
      if (sel.includes('account-code-discard')) return dialog.includes('data-action="account-code-discard"') ? {} : null;
      return null;
    } }),
  });
  return { account, dialog: () => dialog, closed: () => closed, files, setSaved: value => { saved = value; } };
}
function event(id, values = {}) {
  const box = { textContent: '' };
  return { preventDefault() {}, target: { id, values, isConnected: true, querySelector: () => box, querySelectorAll: () => [], setAttribute() {}, removeAttribute() {} }, box };
}
function codeButton(saved = false) {
  const input = { checked: saved };
  const root = { querySelector: selector => String(selector).includes('saved') ? input : null };
  return { closest: () => root };
}
const ok = value => ({ ok: true, json: async () => value });
async function globals(fn) {
  const old = { fetch: globalThis.fetch, FormData: globalThis.FormData };
  globalThis.FormData = class { constructor(form) { this.values = form.values; } get(key) { return this.values[key] ?? null; } has(key) { return Object.hasOwn(this.values, key); } };
  resetSessionBinding();
  try { await fn(); } finally { Object.assign(globalThis, old); resetSessionBinding(); }
}
async function showCode(h) {
  await h.account.handleClick('account-register', {});
  globalThis.fetch = async () => ok({ identity: 'account', revision: 4, sessionBinding: 'owner', recoveryCode });
  await h.account.handleSubmit(event('account-register-form', { login: 'Owner', password, confirmPassword: password, keepGuestData: 'on' }));
}

test('recovery code screen uses account-code-close and keeps the saved form', async () => globals(async () => {
  const h = harness();
  await showCode(h);
  assert.match(h.dialog(), /data-action="account-code-close"/);
  assert.match(h.dialog(), /aria-label="Закрыть"/);
  assert.match(h.dialog(), /id="account-code-saved-form"/);
  assert.match(h.dialog(), /name="saved" required/);
  assert.match(h.dialog(), /Продолжить/);
  assert.match(h.dialog(), new RegExp(recoveryCode));
}));

test('unsaved close opens the loss warning and back keeps the same code', async () => globals(async () => {
  const h = harness();
  await showCode(h);
  await h.account.handleClick('account-code-close', codeButton(false));
  assert.match(h.dialog(), /Закрыть без сохранения кода\?/);
  assert.match(h.dialog(), /Этот код больше не появится на экране\./);
  assert.match(h.dialog(), new RegExp(warning));
  assert.match(h.dialog(), /class="notice warning"/);
  assert.match(h.dialog(), /data-action="account-code-discard"/);
  assert.match(h.dialog(), /class="button danger-outline"/);
  assert.match(h.dialog(), /Закрыть без кода/);
  assert.match(h.dialog(), /data-action="account-code-back"/);
  assert.match(h.dialog(), /class="button primary"/);
  assert.match(h.dialog(), /Вернуться к коду/);
  assert.match(h.dialog(), /autofocus/);
  assert.doesNotMatch(h.dialog(), /data-action="close"/);
  assert.doesNotMatch(h.dialog(), /aria-label="Закрыть"/);
  assert.equal(h.closed(), 0);
  await h.account.handleClick('account-code-back', {});
  assert.match(h.dialog(), new RegExp(recoveryCode));
  assert.match(h.dialog(), /data-action="account-code-close"/);
  assert.match(h.dialog(), /data-action="account-code-download"/);
  await h.account.handleClick('account-code-download', {});
  assert.equal(h.files.length, 1);
  assert.match(await h.files[0].file.text(), new RegExp(recoveryCode));
  assert.equal(h.closed(), 0);
}));

test('actions outside account- still clear the code, while close and back do not', async () => globals(async () => {
  const h = harness();
  await showCode(h);
  await h.account.handleClick('settings', {});
  await h.account.handleClick('account-code-download', {});
  assert.equal(h.files.length, 0);
  await showCode(h);
  await h.account.handleClick('account-code-close', codeButton(false));
  await h.account.handleClick('account-code-back', {});
  await h.account.handleClick('account-code-download', {});
  assert.equal(h.files.length, 1);
  assert.match(await h.files[0].file.text(), new RegExp(recoveryCode));
}));

test('discard erases the recovery code and closes the dialog', async () => globals(async () => {
  const h = harness();
  await showCode(h);
  await h.account.handleClick('account-code-close', codeButton(false));
  await h.account.handleClick('account-code-discard', {});
  assert.equal(h.closed(), 1);
  await h.account.handleClick('account-code-download', {});
  assert.equal(h.files.length, 0);
  await h.account.handleClick('account-code-back', {});
  assert.doesNotMatch(h.dialog(), new RegExp(recoveryCode));
}));

test('a checked acknowledgement closes without the warning', async () => globals(async () => {
  const h = harness();
  await showCode(h);
  h.setSaved(true);
  await h.account.handleClick('account-code-close', codeButton(true));
  assert.equal(h.closed(), 1);
  assert.match(h.dialog(), new RegExp(recoveryCode));
  assert.doesNotMatch(h.dialog(), /Закрыть без сохранения кода\?/);
  await h.account.handleClick('account-code-download', {});
  assert.equal(h.files.length, 0);
}));

test('escape and telegram back are intercepted until the code is saved or discarded', async () => globals(async () => {
  const h = harness();
  await showCode(h);
  assert.equal(h.account.interceptDismiss?.(), true);
  assert.match(h.dialog(), /Закрыть без сохранения кода\?/);
  assert.equal(h.closed(), 0);
  assert.equal(h.account.interceptDismiss(), true);
  assert.match(h.dialog(), new RegExp(recoveryCode));
  assert.match(h.dialog(), /data-action="account-code-download"/);
  h.setSaved(true);
  assert.equal(h.account.interceptDismiss(), false);
  assert.equal(h.closed(), 0);
  await h.account.handleClick('account-code-download', {});
  assert.equal(h.files.length, 0);
}));

test('dialog dismiss wiring keeps the default close action for other dialogs', () => {
  const app = readFileSync(new URL('../static/app.js', import.meta.url), 'utf8');
  assert.match(app, /function dialogHeader\(title, subtitle = '', closeAction = 'close'\)/);
  assert.match(app, /esc\(closeAction\)/);
  assert.match(app, /closeAction \?/);
  assert.match(app, /else if \(dialog\.open\)[\s\S]{0,120}account\.interceptDismiss\(\)/);
  assert.match(app, /addEventListener\('cancel'[\s\S]{0,240}account\.interceptDismiss\(\)/);
  assert.match(app, /querySelector\('\[autofocus\]'\)/);
});
