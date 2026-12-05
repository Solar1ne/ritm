// A fresh browser behind the deployed proxy must be able to load every module for Meetings.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = new URL(process.env.RHYTHM_URL || 'http://127.0.0.1:8080').origin;
const entry = origin + '/#gyms?view=meetings';

async function check(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const errors = [];
  const files = new Set();
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin !== origin || !['document', 'script', 'stylesheet'].includes(response.request().resourceType())) return;
    if (response.status() >= 400) errors.push(url.pathname + ' HTTP ' + response.status());
    else files.add(url.pathname);
  });
  await page.route(url => url.origin !== origin, route => route.abort());
  await page.goto(entry, { waitUntil: 'load' });
  try {
    await page.locator('#main [data-action="account-login"]:visible').first().click({ timeout: 15000 });
    await page.locator('#account-login-form [name=login]').waitFor({ timeout: 5000 });
  } catch (error) {
    if (errors.length) throw new Error(errors.join('\n'), { cause: error });
    throw error;
  }
  assert.deepEqual(errors, []);
  assert.ok(files.has('/gym-finder.js'), 'Gym finder module must load');
  return files.size;
}

for (const name of process.argv.length > 2 ? process.argv.slice(2) : ['chromium', 'webkit']) {
  assert.ok(['chromium', 'webkit'].includes(name), 'Choose chromium or webkit');
  const browser = name === 'chromium' ? await chromium.launch({ channel: 'chrome' }) : await webkit.launch();
  try {
    console.log(name, 'PASS', await check(browser), 'public resources; guest sign-in form opened');
  } finally {
    await browser.close();
  }
}
