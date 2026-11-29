import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { addDays } from '../frontend/static/format.js';
import { confirmImport } from './import-check-helpers.mjs';

export async function checkMiniTraining(page, today, output) {
  await page.getByRole('button', {name:'Ещё, все разделы',exact:true}).click();
  await page.locator('dialog [data-route=activities]').click();
  await page.locator('[data-action=import-open]').click();
  const file = [
    'id,date,kind,minutes,distance',
    `mini-run-a,${addDays(today,-2)},running,20,3000`,
    `mini-run-b,${addDays(today,-1)},running,30,4500`,
  ].join('\n');
  await page.locator('#import-preview-form input[type=file]').setInputFiles({
    name:'runs.csv', mimeType:'text/csv', buffer:Buffer.from(file),
  });
  await page.locator('#import-preview-form button[value=preview]').click();
  await confirmImport(page);
  const pace = page.locator('[data-sport=run] [data-record=pace]');
  await pace.waitFor();
  assert.match(await pace.innerText(), /6:40 мин\/км/);
  await pace.locator('.record-ties > summary').click();
  const sources = pace.getByRole('button');
  assert.equal(await sources.count(), 2);
  const button = sources.nth(1);
  const id = await button.getAttribute('data-id');
  await page.setViewportSize({width:320,height:844});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.locator('#toast').waitFor({state:'hidden'});
  await page.locator('.workout-records').evaluate(element => element.scrollIntoView({block:'start'}));
  await page.locator('.workout-records').screenshot({path:resolve(output,'training-records.png')});
  await button.click();
  await page.waitForFunction(id => document.activeElement?.id === 'workout-source-' + id, id);
  assert.equal(new URL(page.url()).hash, '#activities');
}
