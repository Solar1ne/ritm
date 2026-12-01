import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { addDays } from '../frontend/static/format.js';
import { confirmImport } from './import-check-helpers.mjs';

async function openSection(page, route) {
  await page.getByRole('button', {name:'Ещё, все разделы', exact:true}).click();
  await page.locator('dialog [data-route="' + route + '"]').click();
}

export async function checkFirstWorkout({page, ctx, base, output, width, method}) {
  await page.setViewportSize({width, height:844});
  await page.goto(base);
  await page.locator('#welcome-title').waitFor();
  const state = async () => {
    const response = await ctx.request.get(base + '/api/state');
    assert.equal(response.status(), 200);
    return response.json();
  };
  assert.equal((await state()).profile, null);
  await openSection(page, 'activities');
  const manual = method === 'manual';
  const begin = page.locator('[data-action="' + (manual ? 'workout-new' : 'import-open') + '"]').first();
  await begin.click();
  await page.getByLabel('Как к вам обращаться?').fill('UI fixture Первый старт');
  await page.locator('#profile-form button[type=submit]').click();
  const form = page.locator(manual ? '#workout-form' : '#import-preview-form');
  await form.waitFor();
  assert.equal(await page.locator('#dialog-title').evaluate(el => el === document.activeElement), true);
  assert.equal(await form.evaluate(el => el.closest('dialog').scrollWidth <= el.closest('dialog').clientWidth + 1), true);
  const { today, workouts } = await state();
  assert.equal(workouts.length, 0);
  await page.locator('#dialog').screenshot({path:resolve(output,'first-workout-' + method + '-' + width + '.png')});
  if (manual) {
    await form.locator('[name=date]').fill(addDays(today, -1));
    await form.locator('[name=minutes]').fill('20');
    await form.locator('[name=startTime]').fill('08:00');
    await form.locator('[type=submit]').click();
    await page.locator('#dialog').waitFor({state:'hidden'});
  } else {
    await form.locator('input[type=file]').setInputFiles({name:'first-workout.csv', mimeType:'text/csv',
      buffer:Buffer.from('id,date,kind,minutes,distance\nfirst-walk,' + today + ',walking,20,1000\n')});
    await form.locator('button[value=preview]').click();
    await confirmImport(page);
  }
  const saved = await state();
  assert.equal(saved.workouts.length, 1);
  assert.equal(saved.workouts[0].minutes, 20);
  await openSection(page, 'assistant');
  await page.locator('[data-action=assistant-ask]').first().click();
  await page.locator('.assistant-answer .answer-text').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.equal((await state()).revision, saved.revision);
}

export async function checkFirstHabit({page, ctx, base, output}) {
  await page.setViewportSize({width:320, height:844});
  await page.goto(base);
  await page.locator('#welcome-title').waitFor();
  await openSection(page, 'activities');
  await page.locator('[data-action=import-open]').first().click();
  await page.getByRole('button', {name:'Пока не сейчас'}).click();
  await page.locator('dialog').waitFor({state:'hidden'});

  await openSection(page, 'habits');
  await page.locator('[data-action=habit-add]').first().click();
  await page.getByLabel('Как к вам обращаться?').fill('UI fixture Первая привычка');
  const profile = page.locator('#profile-form');
  // The action may resume only after the server has accepted the profile.
  await page.route('**/api/profile', route => route.fulfill({status:503, contentType:'application/json',
    body:JSON.stringify({error:{code:'storage',message:'Не удалось сохранить профиль.'}})}), {times:1});
  await profile.locator('button[type=submit]').click();
  await profile.getByRole('alert').getByText('Не удалось сохранить профиль.').waitFor();
  assert.equal(await page.locator('dialog[open] #habit-form').count(), 0);
  await profile.locator('button[type=submit]').click();
  const habit = page.locator('#habit-form');
  await habit.waitFor();
  assert.equal(await page.locator('dialog[open] #import-preview-form').count(), 0);
  const snapshot = async () => (await ctx.request.get(base + '/api/state')).json();
  assert.equal((await snapshot()).habits?.length || 0, 0);
  await page.locator('#dialog').screenshot({path:resolve(output, 'first-habit-320.png')});
  await habit.getByLabel('Название привычки').fill('Прогулка после обеда');
  await habit.locator('button[type=submit]').click();
  await page.locator('dialog').waitFor({state:'hidden'});
  assert.deepEqual((await snapshot()).habits.map(item => item.name), ['Прогулка после обеда']);
}
