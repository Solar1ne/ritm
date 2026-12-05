import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNutrition } from '../static/nutrition.js';
import { resetSessionBinding } from '../static/api.js';

const recipe = { id: 'oat-v1', title: 'Каша', meals: ['breakfast'], diets: ['balanced', 'vegetarian', 'vegan'], prepMinutes: 10, servings: 1, allergens: ['gluten'], ingredients: [{ name: 'Овёс', amount: '50 г' }], steps: ['Приготовить.'] };
const catalog = { recipes: [recipe], diets: [{ id: 'balanced', label: 'Любые продукты' }, { id: 'vegan', label: 'Растительные' }], allergens: [{ id: 'milk', label: 'Молоко' }] };
function harness({ isActive = () => true, render = () => {}, ...overrides } = {}) {
  let state = { profile: {}, revision: 1, sessionBinding: 'a', today: '2026-10-17', historyEditableFrom: '2026-07-20', mealSelections: [] }, dialog = '', writes = [];
  const controller = createNutrition({ getState: () => state, isActive, render, openDialog: html => { dialog = html; }, dialogHeader: () => '', closeDialog() {}, dialogOpen: () => true, toast() {}, navigate() {}, profileDialog() {}, onError() {}, isBusy: () => false, mutate: async (...args) => { writes.push(args); return true; }, ...overrides });
  return { controller, get: () => state, set: next => { state = next; }, dialog: () => dialog, writes };
}
const event = (id, values) => ({ preventDefault() {}, target: { id, values, isConnected: true, querySelector: () => ({ textContent: '', isConnected: true }) } });
const ok = body => ({ ok: true, json: async () => body });
async function globals(fn) {
  const old = { FormData: globalThis.FormData, document: globalThis.document, fetch: globalThis.fetch };
  globalThis.FormData = class { constructor(form) { this.values = form.values; } get(key) { return this.values[key] ?? null; } getAll(key) { return this.values[key] || []; } };
  globalThis.document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null }; resetSessionBinding();
  try { await fn(); } finally { Object.assign(globalThis, old); resetSessionBinding(); }
}

test('weekly preview uses visible unsaved filters and never persists without confirmation', async () => globals(async () => {
  const h = harness(), calls = [];
  const selections = [{ date: h.get().today, slot: 'breakfast', recipeId: recipe.id }];
  globalThis.fetch = async (path, options) => { calls.push({ path, options }); return ok(path.includes('catalog') ? catalog : { selections }); };
  await h.controller.load();
  await h.controller.handleClick('nutrition-week', { closest: () => ({ values: { diet: 'vegan', maxMinutes: '15', meal: 'breakfast', allergen: ['milk'] } }) });
  await h.controller.handleSubmit(event('nutrition-week-form', { startDate: h.get().today }));
  assert.deepEqual(JSON.parse(calls[1].options.body).filters, { diet: 'vegan', maxMinutes: 15, meal: '', excludedAllergens: ['milk'] });
  assert.equal(h.writes.length, 0); assert.match(h.dialog(), /Сохранить меню на неделю/);
  await h.controller.handleSubmit(event('nutrition-confirm-form', {}));
  assert.equal(h.writes.length, 1); assert.deepEqual(h.writes[0][1], { revision: 1, selections });
}));

test('stale weekly consent and changed identity cannot save the prepared menu', async () => globals(async () => {
  const h = harness(); globalThis.fetch = async path => ok(path.includes('catalog') ? catalog : { selections: [{ date: h.get().today, slot: 'breakfast', recipeId: recipe.id }] });
  await h.controller.load(); await h.controller.handleClick('nutrition-week', {});
  await h.controller.handleSubmit(event('nutrition-week-form', { startDate: h.get().today }));
  h.set({ ...h.get(), revision: 2 }); await h.controller.handleSubmit(event('nutrition-confirm-form', {})); assert.equal(h.writes.length, 0);
  h.controller.reset(); h.set({ ...h.get(), sessionBinding: 'b' }); await h.controller.handleSubmit(event('nutrition-confirm-form', {})); assert.equal(h.writes.length, 0);
}));

test('late preview cannot overwrite a different dialog or an account reset', async () => globals(async () => {
  const h = harness(); let release;
  globalThis.fetch = async path => path.includes('catalog') ? ok(catalog) : new Promise(resolve => { release = resolve; });
  await h.controller.load(); await h.controller.handleClick('nutrition-week', {});
  const form = event('nutrition-week-form', { startDate: h.get().today }); const pending = h.controller.handleSubmit(form);
  form.target.isConnected = false; release(ok({ selections: [] })); await pending; assert.doesNotMatch(h.dialog(), /Ваша неделя на рассмотрение/);
}));

test('repeating a saved menu copies only selected free meals and checks the original revision', async () => globals(async () => {
  const h = harness();
  const source = '2026-10-16', destination = h.get().today;
  const stew = { ...recipe, id: 'stew', title: 'Рагу', meals: ['lunch', 'dinner'] };
  const meals = [
    { date: source, slot: 'breakfast', recipeId: recipe.id },
    { date: source, slot: 'lunch', recipeId: stew.id },
    { date: source, slot: 'dinner', recipeId: stew.id },
    { date: destination, slot: 'breakfast', recipeId: recipe.id },
  ];
  globalThis.fetch = async () => ok({ ...catalog, recipes: [recipe, stew] });
  await h.controller.load();
  assert.doesNotMatch(h.controller.view(), /data-action="nutrition-repeat"/);
  h.set({ ...h.get(), mealSelections: meals });
  assert.match(h.controller.view(), /data-action="nutrition-repeat"/);
  await h.controller.handleClick('nutrition-repeat', {});
  assert.match(h.dialog(), /value="breakfast" disabled/);
  assert.match(h.dialog(), /value="lunch" checked/);
  assert.equal(h.writes.length, 0);

  const submit = () => h.controller.handleSubmit(event('nutrition-repeat-form', { source, destination, slot: ['breakfast', 'dinner'] }));
  await submit();
  assert.deepEqual(h.writes, [['/api/meals/batch', { revision: 1, selections: [
    { date: destination, slot: 'dinner', recipeId: stew.id },
  ] }, 'POST', 'Блюда добавлены в меню.']]);

  h.set({ ...h.get(), revision: 2 });
  await submit();
  assert.equal(h.writes.length, 1);
  h.controller.reset();
  await submit();
  assert.equal(h.writes.length, 1);
}));


test('a late recipe catalog is cached without redrawing a different page', async () => globals(async () => {
  let active = true, draws = 0, respond;
  const h = harness({ isActive: () => active, render: () => draws++ });
  globalThis.fetch = () => new Promise(resolve => { respond = resolve; });
  const pending = h.controller.load();
  assert.equal(draws, 1);
  active = false;
  respond(ok(catalog));
  await pending;
  assert.equal(draws, 1);
  active = true;
  await h.controller.load();
  assert.match(h.controller.view(), /Каша/);
}));

function bookmark(pressed = false) {
  const attrs = new Map([['aria-pressed', String(pressed)]]);
  return { id:'recipe-bookmark-' + recipe.id, dataset:{recipeId:recipe.id}, isConnected:true,
    getAttribute: key => attrs.get(key), setAttribute:(key, value) => attrs.set(key, value),
    removeAttribute:key => attrs.delete(key), focus() {} };
}

test('favorite filter intersects applied diet, meal, preparation time and exclusions, and resets with the diary', async () => globals(async () => {
  const h = harness();
  const stew = {...recipe, title:'Тушёные овощи', id:'stew', meals:['dinner'], prepMinutes:40, allergens:[]};
  const soup = {...recipe, title:'Суп', id:'soup', meals:['lunch'], allergens:[]};
  globalThis.fetch = async () => ok({...catalog, recipes:[recipe, stew, soup]});
  await h.controller.load();
  assert.doesNotMatch(h.controller.view(), /data-action="nutrition-jump-favorites"/);
  const selectFavorites = () => h.controller.handleClick('nutrition-catalog-filter', {dataset:{filter:'favorites'}});
  await selectFavorites();
  assert.match(h.controller.view(), /В избранном пока пусто/);

  h.set({...h.get(), favoriteRecipeIds:[recipe.id, stew.id, 'removed']});
  const title = {focus() {this.focused = true;}, scrollIntoView() {this.scrolled = true;}};
  globalThis.document.getElementById = id => id === 'recipe-catalog-title' ? title : null;
  await h.controller.handleClick('nutrition-jump-favorites', {dataset:{}});
  assert.ok(title.focused && title.scrolled);
  let html = h.controller.view();
  assert.match(html, /Избранные рецепты \(2\)/);
  assert.match(html, /data-recipe-id="oat-v1" aria-pressed="true"/);
  assert.doesNotMatch(html, /data-recipe-id="soup"|data-recipe-id="stew"/);
  const values = {diet:'balanced', maxMinutes:'0', meal:'dinner', allergen:[]};
  h.controller.handleChange({target:{form:{id:'nutrition-filter-form', values}}});
  await selectFavorites();
  html = h.controller.view();
  assert.match(html, /data-recipe-id="stew" aria-pressed="true"/);
  assert.doesNotMatch(html, /data-recipe-id="oat-v1"/);
  await h.controller.handleSubmit(event('nutrition-filter-form', {...values, meal:'breakfast', allergen:['gluten']}));
  assert.match(h.controller.view(), /Нет избранных рецептов с такими фильтрами/);
  h.controller.reset(); h.set({...h.get(), sessionBinding:'b', favoriteRecipeIds:[]}); await h.controller.load();
  assert.match(h.controller.view(), /data-filter="all" aria-pressed="true"/);
  assert.doesNotMatch(h.controller.view(), /data-action="nutrition-jump-favorites"/);
}));

test('favorite writes carry the current revision and desired state and keep the last confirmed choice on failure', async () => globals(async () => {
  const attempts = [];
  const h = harness({mutate:async (url,command,method) => {
    attempts.push({url,command,method});
    if (attempts.length === 1) {
      h.set({...h.get(), revision:5}); // Another edit was loaded in response to the conflict.
      return false;
    }
    h.set({...h.get(), revision:command.revision + 1, favoriteRecipeIds:command.favorite ? [recipe.id] : []});
    return true;
  }});
  globalThis.fetch = async () => ok(catalog); await h.controller.load();
  const button = bookmark();
  await h.controller.handleClick('nutrition-favorite', button);
  assert.match(h.controller.view(), /Дневник обновился\. Проверьте закладку/);
  assert.match(h.controller.view(), /data-recipe-id="oat-v1" aria-pressed="false"/);
  await h.controller.handleClick('nutrition-favorite', button);
  assert.match(h.controller.view(), /data-recipe-id="oat-v1" aria-pressed="true"/);
  assert.doesNotMatch(h.controller.view(), /role="alert"/);
  await h.controller.handleClick('nutrition-favorite', button); // An obsolete unchecked DOM control cannot undo a saved favorite.
  await h.controller.handleClick('nutrition-favorite', bookmark(true));
  assert.deepEqual(attempts.map(({command}) => command), [
    {revision:1, recipeId:recipe.id, favorite:true}, {revision:5, recipeId:recipe.id, favorite:true},
    {revision:6, recipeId:recipe.id, favorite:false},
  ]);
  assert.ok(attempts.every(({url,method}) => url === '/api/nutrition/favorite' && method === 'PUT'));
}));

test('creating a profile from a bookmark returns to the recipe and requires explicit saving', async () => globals(async () => {
  let afterCreate, focused = false;
  const h = harness({profileDialog:resume => { afterCreate = resume; }});
  h.set({...h.get(), profile:null});
  globalThis.fetch = async () => ok(catalog); await h.controller.load();
  globalThis.document.getElementById = () => ({focus() {focused = true;}});
  await h.controller.handleClick('nutrition-favorite', bookmark());
  assert.equal(h.writes.length, 0);
  h.set({...h.get(), profile:{}, revision:2});
  afterCreate();
  assert.equal(focused, true);
  assert.equal(h.writes.length, 0);
  await h.controller.handleClick('nutrition-favorite', bookmark());
  assert.equal(h.writes.length, 1);
}));

test('pending bookmark cannot expose errors or restore focus in a replacement profile', async () => globals(async () => {
  let finish, restored = false;
  const h = harness({mutate:() => new Promise(resolve => { finish = resolve; })});
  globalThis.fetch = async () => ok(catalog);
  globalThis.document.getElementById = () => ({focus() {restored = true;}});
  await h.controller.load();
  const old = bookmark();
  const request = h.controller.handleClick('nutrition-favorite', old);
  assert.equal(old.getAttribute('aria-busy'), 'true');
  h.controller.reset(); h.set({...h.get(), sessionBinding:'new', favoriteRecipeIds:[]});
  await h.controller.load();
  finish(false); await request;
  assert.equal(restored, false);
  assert.doesNotMatch(h.controller.view(), /Не удалось обновить избранное/);
}));

test('removing a bookmark from the filtered list puts focus on its neighbor or on the selected filter', async () => globals(async () => {
  const stew = {...recipe, id:'stew', title:'Рагу'};
  const h = harness({mutate:async (_, {recipeId}) => {
    const current = h.get();
    h.set({...current, revision:current.revision + 1, favoriteRecipeIds:current.favoriteRecipeIds.filter(id => id !== recipeId)});
    return true;
  }});
  h.set({...h.get(), favoriteRecipeIds:[recipe.id, stew.id]});
  globalThis.fetch = async () => ok({...catalog, recipes:[recipe, stew]});
  await h.controller.load();
  await h.controller.handleClick('nutrition-catalog-filter', {dataset:{filter:'favorites'}});
  let focused;
  const first = bookmark(true), next = bookmark(true);
  next.dataset.recipeId = stew.id; next.id = 'recipe-bookmark-' + stew.id; next.focus = () => {focused = 'next';};
  const {document} = globalThis;
  document.body = {}; document.activeElement = document.body;
  document.querySelectorAll = () => [first,next].filter(item => h.get().favoriteRecipeIds.includes(item.dataset.recipeId));
  document.getElementById = id => document.querySelectorAll().find(item => item.id === id);
  document.querySelector = () => ({focus() {focused = 'filter';}});
  await h.controller.handleClick('nutrition-favorite', first);
  assert.equal(focused, 'next');
  await h.controller.handleClick('nutrition-favorite', next);
  assert.equal(focused, 'filter');
  assert.match(h.controller.view(), /В избранном пока пусто/);
}));
