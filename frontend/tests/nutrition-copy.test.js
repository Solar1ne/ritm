import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createNutrition } from '../static/nutrition.js';
import { resetSessionBinding } from '../static/api.js';

const plateGuidance = 'PLATE-GUIDANCE-SENTINEL';
const allergenNotice = 'ALLERGEN-NOTICE-SENTINEL';
const recipeNotice = 'RECIPE-NOTICE-SENTINEL';
const sources = [
  { title: 'Health Canada plate', url: 'https://example.com/plate' },
  { title: 'Allergen labelling', url: 'https://example.com/allergens' },
];
const salad = {
  id: 'chickpea-quinoa-salad-v1', title: 'Салат с нутом и киноа', meals: ['lunch'],
  diets: ['balanced', 'vegetarian', 'vegan'], prepMinutes: 25, servings: 1, allergens: [],
  ingredients: [{ name: 'Киноа', amount: '40 г' }, { name: 'Нут', amount: '100 г' }, { name: 'Огурец', amount: '100 г' }],
  steps: ['Сварить.', 'Смешать.'], image: '/chickpea-quinoa-plate.webp', components: ['hidden-component-xyz'],
};
const plain = {
  id: 'oat-v1', title: 'Каша', meals: ['breakfast'], diets: ['balanced', 'vegan'],
  prepMinutes: 10, servings: 1, allergens: ['gluten'],
  ingredients: [{ name: 'Овёс', amount: '50 г' }, { name: 'Вода', amount: '200 мл' }, { name: 'Ягоды', amount: '50 г' }],
  steps: ['Сварить.', 'Подать.'], components: ['hidden-component-xyz'],
};
const catalog = {
  recipes: [salad, plain],
  diets: [{ id: 'balanced', label: 'Любые продукты' }],
  allergens: [{ id: 'gluten', label: 'Глютен' }],
  plateGuidance, allergenNotice, recipeNotice, sources,
};

function harness(overrides = {}) {
  let state = { profile: {}, revision: 1, sessionBinding: 'a', today: '2026-10-17', historyEditableFrom: '2026-07-20', mealSelections: [] };
  let dialog = '';
  const controller = createNutrition({
    getState: () => state, isActive: () => true, render() {}, dialogOpen: () => true, toast() {}, navigate() {},
    profileDialog() {}, onError() {}, isBusy: () => false, closeDialog() {}, dialogHeader: () => '',
    openDialog: html => { dialog = html; }, mutate: async () => true, ...overrides,
  });
  return { controller, get: () => state, set: next => { state = next; }, dialog: () => dialog };
}
const event = (id, values) => ({ preventDefault() {}, target: { id, values, isConnected: true, querySelector: () => ({ textContent: '', isConnected: true }) } });
const ok = body => ({ ok: true, json: async () => body });
async function globals(fn) {
  const old = { FormData: globalThis.FormData, document: globalThis.document, fetch: globalThis.fetch };
  globalThis.FormData = class { constructor(form) { this.values = form.values; } get(key) { return this.values[key] ?? null; } getAll(key) { return this.values[key] || []; } };
  globalThis.document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null };
  resetSessionBinding();
  try { await fn(); } finally { Object.assign(globalThis, old); resetSessionBinding(); }
}
function articles(html) {
  return html.split(/<article\b/).slice(1).map(chunk => '<article' + chunk.split('</article>')[0]);
}

test('nutrition.js drops allergenNote and renders server copy identifiers', () => {
  const source = readFileSync(new URL('../static/nutrition.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\ballergenNote\b/);
  assert.doesNotMatch(source, /Ориентир Health Canada/);
  assert.match(source, /\bplateGuidance\b/);
  assert.match(source, /\ballergenNotice\b/);
  assert.match(source, /\brecipeNotice\b/);
  assert.match(source, /\bsources\b/);
});

test('catalog copy stays hidden until load, then the plate, notices and sources use the server', async () => globals(async () => {
  const files = [];
  const h = harness({ saveFile: blob => files.push(blob) });
  globalThis.fetch = async path => ok(String(path).includes('catalog') ? catalog : { selections: [{ date: h.get().today, slot: 'lunch', recipeId: salad.id }] });
  assert.doesNotMatch(h.controller.view(), /PLATE-GUIDANCE-SENTINEL|ALLERGEN-NOTICE-SENTINEL|RECIPE-NOTICE-SENTINEL|Источники/);
  await h.controller.load();
  const html = h.controller.view();
  const guide = html.slice(html.indexOf('id="plate-guide-title"'), html.indexOf('id="nutrition-filter-form"'));
  const filter = html.slice(html.indexOf('id="nutrition-filter-form"'), html.indexOf('id="recipe-catalog-title"'));
  const sourcesAt = html.indexOf('>Источники<');
  assert.match(guide, /<li><b>½<\/b>[\s\S]*PLATE-GUIDANCE-SENTINEL/);
  assert.doesNotMatch(guide, /Ориентир Health Canada|canada\.ca/);
  assert.match(filter, /ALLERGEN-NOTICE-SENTINEL/);
  assert.ok(sourcesAt > html.indexOf('RECIPE-NOTICE-SENTINEL'));
  const sourceHtml = html.slice(sourcesAt);
  assert.match(sourceHtml, /href="https:\/\/example\.com\/plate" target="_blank" rel="noopener noreferrer">Health Canada plate ↗/);
  assert.match(sourceHtml, /href="https:\/\/example\.com\/allergens" target="_blank" rel="noopener noreferrer">Allergen labelling ↗/);
  assert.doesNotMatch(html, /hidden-component-xyz|а не как персональная суточная норма|allergenNote/);
  const [photoCard, tileCard] = [articles(html).find(card => card.includes(salad.id)), articles(html).find(card => card.includes(plain.id))];
  assert.match(photoCard, /<img class="recipe-photo" src="\/chickpea-quinoa-plate.webp" alt="Салат с нутом и киноа"/);
  assert.match(photoCard, /class="recipe-visual /);
  assert.match(tileCard, /class="recipe-visual /);
  assert.doesNotMatch(tileCard, /<img/);

  await h.controller.handleClick('nutrition-recipe', { dataset: { id: salad.id } });
  const pictured = h.dialog();
  assert.ok(pictured.indexOf('<img') >= 0 && pictured.indexOf('<img') < pictured.indexOf('class="recipe-detail"'));
  assert.match(pictured, /class="recipe-dialog-photo" src="\/chickpea-quinoa-plate.webp" alt="Салат с нутом и киноа"/);
  assert.match(pictured, /ALLERGEN-NOTICE-SENTINEL/);
  await h.controller.handleClick('nutrition-recipe', { dataset: { id: plain.id } });
  assert.doesNotMatch(h.dialog(), /<img/);
  assert.match(h.dialog(), /ALLERGEN-NOTICE-SENTINEL/);

  h.set({ ...h.get(), mealSelections: [{ date: h.get().today, slot: 'lunch', recipeId: salad.id }] });
  await h.controller.handleClick('nutrition-shopping', {});
  await h.controller.handleClick('nutrition-download', {});
  assert.match(await files[0].text(), /ALLERGEN-NOTICE-SENTINEL/);
  await h.controller.handleClick('nutrition-week', {});
  await h.controller.handleSubmit(event('nutrition-week-form', { startDate: h.get().today }));
  assert.match(h.dialog(), /ALLERGEN-NOTICE-SENTINEL/);
  assert.doesNotMatch(h.dialog(), /Фильтр исключает указанные ингредиенты, но не гарантирует отсутствие следов/);
}));

test('a catalog with mixed servings keeps the portion count beside recipeNotice', async () => globals(async () => {
  const h = harness();
  globalThis.fetch = async () => ok({ ...catalog, recipes: [{ ...plain, servings: 2 }, salad] });
  await h.controller.load();
  const html = h.controller.view();
  assert.match(html, /RECIPE-NOTICE-SENTINEL Количества указаны для приготовления указанного числа порций, а не как персональная суточная норма\./);
  assert.doesNotMatch(html, /hidden-component-xyz/);
}));

test('recipe photo rules are appended to design.css', () => {
  const css = readFileSync(new URL('../static/design.css', import.meta.url), 'utf8');
  const marker = css.lastIndexOf('/* recipe photos */');
  assert.ok(marker > 0 && marker === css.indexOf('/* recipe photos */'));
  const added = css.slice(marker);
  assert.match(added, /\.recipe-photo[\s\S]*aspect-ratio:\s*3\s*\/\s*2/);
  assert.match(added, /object-fit:\s*cover/);
  assert.match(added, /\.recipe-dialog-photo/);
  assert.match(added, /max-width:\s*600px[\s\S]*64px/);
  assert.doesNotMatch(css.slice(0, marker), /recipe-photo/);
});
