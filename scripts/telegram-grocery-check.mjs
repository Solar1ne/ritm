import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { breakfastID, changeBreakfastFavorite, expectFavoritesEmpty, selectRecipeList, showFavoriteBreakfast } from './recipe-favorites-check.mjs';

const berries = 'Ягоды';
const seeds = 'Тыквенные семечки';

async function visitMenu(page) {
  await page.getByRole('button', {name:'Ещё, все разделы', exact:true}).click();
  await page.locator('dialog [data-route=nutrition]').click();
}

async function saveBreakfast(page) {
  await page.locator(`.recipe-card [data-action="nutrition-recipe"][data-id="${breakfastID}"]`).click();
  await page.locator('#recipe-save-form button[type=submit]').click();
  await page.locator('#dialog').waitFor({state:'hidden'});
}

function ingredient(page, name) {
  return page.locator(`.shopping-list [data-shopping-item="${name}"]`);
}

async function closeList(page) {
  await page.evaluate(() => window.qaHost.back());
  await page.locator('#dialog').waitFor({state:'hidden'});
}

async function purchase(page, name) {
  const item = ingredient(page, name);
  assert.equal(await item.isChecked(), false);
  const [result] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'PUT' && new URL(r.url()).pathname === '/api/nutrition/shopping'),
    item.check(),
  ]);
  assert.equal(result.status(), 200);
  await page.locator(`.shopping-list [data-shopping-item="${name}"][data-saved=true]`).waitFor();
  assert.equal(await item.isChecked(), true);
}

export async function saveMiniGroceries(page, output) {
  await visitMenu(page);
  await changeBreakfastFavorite(page, true);
  await showFavoriteBreakfast(page);
  await saveBreakfast(page);
  await page.getByRole('button', {name:'Список продуктов', exact:true}).click();
  await purchase(page, berries);
  await page.getByRole('button', {name:'Купить', exact:true}).click();
  await ingredient(page, seeds).waitFor();
  assert.equal(await ingredient(page, berries).count(), 0);
  assert.equal(await page.locator('.shopping-summary strong').textContent(), '3 из 4');
  await page.locator('#shopping-checklist').screenshot({path:resolve(output, 'mini-groceries.png')});
  await closeList(page);
}

export async function checkReopenedGroceries(page) {
  await visitMenu(page);
  await page.locator('[data-action="nutrition-jump-favorites"]').click();
  await page.locator('[data-filter="favorites"][aria-pressed="true"]').waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'recipe-catalog-title');
  assert.equal(await page.locator('.recipe-card [data-action="nutrition-recipe"]').getAttribute('data-id'), breakfastID);
  await page.getByRole('button', {name:'Список продуктов', exact:true}).click();
  assert.equal(await ingredient(page, berries).isChecked(), true);
  assert.equal(await ingredient(page, seeds).isChecked(), false);
  await closeList(page);
}

export async function checkSeparateGroceries(page) {
  await page.getByRole('button', {name:'Создать мой план', exact:true}).click();
  await page.getByLabel('Как к вам обращаться?').fill('Второй QA');
  await page.locator('#profile-form button[type=submit]').click();
  await page.locator('#dialog').waitFor({state:'hidden'});
  await visitMenu(page);
  await selectRecipeList(page, 'favorites');
  await expectFavoritesEmpty(page);
  await selectRecipeList(page, 'all');
  await saveBreakfast(page);
  await page.getByRole('button', {name:'Список продуктов', exact:true}).click();
  assert.equal(await ingredient(page, berries).isChecked(), false);
  await purchase(page, seeds);
}
