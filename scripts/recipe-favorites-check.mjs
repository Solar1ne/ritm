import assert from 'node:assert/strict';

export const breakfastID = 'oat-berry-soy-v1';
const bookmark = `button[data-action="nutrition-favorite"][data-recipe-id="${breakfastID}"]`;
const filter = name => `button[data-action="nutrition-catalog-filter"][data-filter="${name}"]`;

export async function selectRecipeList(page, name) {
  const button = page.locator(filter(name));
  await button.click();
  await page.locator(filter(name) + '[aria-pressed="true"]').waitFor();
}

export async function changeBreakfastFavorite(page, favorite) {
  const button = page.locator(bookmark);
  await button.waitFor();
  assert.equal(await button.getAttribute('aria-pressed'), String(!favorite));
  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'PUT' && new URL(r.url()).pathname === '/api/nutrition/favorite'),
    button.click(),
  ]);
  assert.equal(response.status(), 200);
  assert.equal(response.request().postDataJSON().recipeId, breakfastID);
  assert.equal(response.request().postDataJSON().favorite, favorite);
  assert.equal((await response.json()).favoriteRecipeIds.includes(breakfastID), favorite);
  if (favorite) await page.locator(bookmark + '[aria-pressed="true"]').waitFor();
}

export async function showFavoriteBreakfast(page) {
  await selectRecipeList(page, 'favorites');
  await page.locator(bookmark + '[aria-pressed="true"]').waitFor();
  assert.equal(await page.locator('.recipe-card').count(), 1);
  assert.equal(await page.locator('.recipe-card [data-action="nutrition-recipe"]').getAttribute('data-id'), breakfastID);
}

export async function expectFavoritesEmpty(page) {
  await page.locator('#recipe-list-empty').getByRole('heading', {name:'В избранном пока пусто'}).waitFor();
  assert.equal(await page.locator('.recipe-card').count(), 0);
}
