// Снимает каждый артборд доски в frames/<ID>.png.
// Запуск из корня репозитория: node docs/design/redesign-2026-12/render.mjs [ID ...]
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'frames');
const only = new Set(process.argv.slice(2));
await mkdir(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1900, height: 1200 }, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(join(here, 'index.html')).href);
await page.waitForFunction(() => document.documentElement.dataset.ready === '1');
await page.evaluate(() => document.fonts.ready);
await page.waitForLoadState('networkidle');

const frames = await page.$$('.frame');
let count = 0;
for (const frame of frames) {
  const id = (await frame.$eval('.frame-meta b', (el) => el.textContent.trim())).replace(/\s+/g, '');
  if (only.size && !only.has(id)) continue;
  const board = await frame.$('.artboard');
  await board.screenshot({ path: join(out, `${id}.png`) });
  count += 1;
}
await page.screenshot({ path: join(out, '_board-overview.png'), fullPage: false });
await browser.close();
console.log(`frames: ${count}`);
