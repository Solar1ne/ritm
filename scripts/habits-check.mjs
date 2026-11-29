// Acceptance against an isolated local server. Each run uses fresh guest sessions.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { addDays } from '../frontend/static/format.js';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.RHYTHM_URL || 'http://127.0.0.1:18081';
assert.ok(['127.0.0.1','localhost'].includes(new URL(base).hostname));
const output = resolve(process.env.RHYTHM_EVIDENCE_DIR || '/tmp/rhythm-habits-browser');
await mkdir(output,{recursive:true});
const browser = await chromium.launch({channel:'chrome',headless:true});
const context = await browser.newContext({viewport:{width:1280,height:900},reducedMotion:'reduce'});
const page = await context.newPage();
const check = [], errors=[];
page.on('pageerror', err=>errors.push(err.message));
async function json(response) {
  assert.equal(response.status(),200,await response.text());
  return response.json();
}
async function read(session, path='/api/state', binding){
  const headers = binding ? {'X-Rhythm-Session': binding} : {};
  return json(await session.request.get(base+path,{headers}));
}
async function post(session, path, state, data){
  return json(await session.request.post(base+path,{headers:{Origin:base,'X-Rhythm-Session':state.sessionBinding},data:{...data,revision:state.revision}}));
}
const action=(name)=>page.locator(`[data-action="${name}"]`).filter({visible:true});
async function closed(){await page.locator('dialog').waitFor({state:'hidden'});}
try {
  let state=await read(context);
  state=await post(context,'/api/profile',state,{profile:{name:'Проверка привычек',goal:'tone',experience:'beginner',days:[0,2,4],minutes:30}});
  await page.goto(base+'/#habits');
  await action('habit-add').click();
  await page.getByLabel('Название привычки').fill('Прогулка после обеда');
  await page.getByLabel('Цель на неделю').selectOption('3');
  await page.getByLabel('Дата начала').fill(addDays(state.today,-10));
  await page.getByRole('button',{name:'Сохранить привычку'}).click();
  await closed();
  const today=page.locator(`[data-action=habit-check][data-date="${state.today}"]`);
  await today.click(); await page.waitForFunction(date=>document.querySelector(`[data-action=habit-check][data-date="${date}"]`)?.getAttribute('aria-pressed')==='true',state.today);
  await page.reload(); await today.waitFor(); assert.equal(await today.getAttribute('aria-pressed'),'true');
  await today.click(); await page.waitForFunction(date=>document.querySelector(`[data-action=habit-check][data-date="${date}"]`)?.getAttribute('aria-pressed')==='false',state.today);
  await today.click(); await page.waitForFunction(date=>document.querySelector(`[data-action=habit-check][data-date="${date}"]`)?.getAttribute('aria-pressed')==='true',state.today);
  await page.getByRole('button',{name:'Предыдущая неделя'}).click();
  const previous=page.locator('[data-action=habit-check]:not([disabled])').last();
  await previous.click(); await page.locator('[data-action=habit-check][aria-pressed=true]').waitFor();
  await page.getByRole('button',{name:'Текущая'}).click();
  check.push('Create, set and remove a check-in, reload, browse and edit history');
  await action('habit-edit').click(); await page.getByLabel('Цель на неделю').selectOption('5'); await page.getByRole('button',{name:'Сохранить привычку'}).click(); await closed();
  await action('habit-edit').click(); await action('habit-archive').click(); await closed();
  await action('habit-archive-list').click();
  assert.equal(await today.isDisabled(),true);
  await action('habit-edit').click(); await action('habit-archive').click(); await closed();
  assert.equal(await today.isDisabled(),false);
  const backup=await read(context,'/api/export',state.sessionBinding);
  assert.equal(backup.habits[0].weeklyTarget,5); assert.equal(backup.habits[0].dates.length,2);
  const other=await browser.newContext();
  const empty=await read(other); assert.equal(empty.habits.length,0);
  const restored=await post(other,'/api/restore',empty,{backup}); assert.deepEqual(restored.habits,backup.habits);
  await other.close(); check.push('Change target, archive/reopen, export and restore into isolated account');
  for (const width of [1280,390,320]) {
    await page.setViewportSize({width,height:900});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`horizontal overflow ${width}`);
    if(width===390)await page.screenshot({path:resolve(output,'habits-mobile.png')});
  }
  await action('habit-edit').click(); await action('habit-delete').click(); await page.getByRole('button',{name:'Удалить с отметками'}).click(); await closed();
  assert.equal((await read(context)).habits.length,0); assert.deepEqual(errors,[]);
  check.push('320/390/1280 layouts and confirmed delete');
  await writeFile(resolve(output,'browser.json'),JSON.stringify({passed:check},null,2));
  console.log(check.join('\n'));
} finally { await browser.close(); }
