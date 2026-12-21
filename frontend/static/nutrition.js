import { request } from './api.js';
import { escapeHTML as esc, addDays, dateLabel, weekLabel, plural } from './format.js';
import { icon } from './icons.js';
import { matchingRecipes, shoppingFor, quantityLabel, mealLabels } from './nutrition-data.js';

const hideBrokenRecipePhoto = event => {
  const image = event.target;
  if (!image?.classList?.contains('recipe-photo') && !image?.classList?.contains('recipe-dialog-photo')) return;
  image.remove();
};
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('error', hideBrokenRecipePhoto, true);
}

const errorBox = '<div id="form-error" class="form-error" role="alert"></div>';
function plateGuide(guidance) {
  const copy = guidance ? `<p>${esc(guidance)}</p>` : '';
  return `<section class="nutrition-guide panel" aria-labelledby="plate-guide-title">
  <div class="nutrition-guide-copy"><h2 id="plate-guide-title">Как собрать тарелку</h2>
    <ul class="plate-portions">
      <li><b>½</b> Овощи и фрукты</li><li><b>¼</b> Цельнозерновые</li><li><b>¼</b> Белковые продукты</li>
    </ul>
    ${copy}
  </div>
  <img class="nutrition-guide-photo" src="/chickpea-quinoa-plate.webp" width="768" height="512" alt="Киноа, нут, огурцы и помидоры на одной тарелке" decoding="async" loading="lazy">
</section>`;
}
function catalogFooter(catalog) {
  const portions = catalog.recipes.every(recipe => recipe.servings === 1)
    ? ''
    : ' Количества указаны для приготовления указанного числа порций, а не как персональная суточная норма.';
  return `<p class="small-print">${esc(catalog.recipeNotice)}${portions}</p>`;
}
function sourceList(sources) {
  if (!sources?.length) return '';
  return `<section class="nutrition-sources" aria-labelledby="nutrition-sources-title"><h2 id="nutrition-sources-title">Источники</h2><ul>${sources.map(source => `<li><a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.title)} ↗</a></li>`).join('')}</ul></section>`;
}
function recipePhoto(recipe, className) {
  if (!recipe.image) return '';
  return `<img class="${className}" src="${esc(recipe.image)}" alt="${esc(recipe.title)}" width="768" height="512" decoding="async" loading="lazy">`;
}
const initialFilters = () => ({ diet: 'balanced', maxMinutes: 30, excludedAllergens: [], meal: '' });
const readFilters = form => {
  const data = new FormData(form);
  return { diet: data.get('diet'), maxMinutes: Number(data.get('maxMinutes')), meal: data.get('meal'), excludedAllergens: data.getAll('allergen') };
};

export function createNutrition(ctx) {
  const state = ctx.getState;
  let catalog = null, busy = false, error = '', generation = 0;
  let filters = initialFilters(), draftFilters = null, favoritesOnly = false, favoriteError = null;
  let menuStart = '', command = null, shoppingText = '', shoppingReview = null, pendingOnly = false;
  function reset() { generation++; catalog = null; busy = false; error = ''; filters = initialFilters(); draftFilters = null; favoritesOnly = false; favoriteError = null; menuStart = ''; command = null; shoppingText = ''; shoppingReview = null; pendingOnly = false; }
  async function load() {
    if (catalog || busy || !state().sessionBinding) return;
    const id = ++generation, binding = state().sessionBinding;
    busy = true; error = ''; ctx.render();
    try {
      const result = await request('/api/nutrition/catalog');
      if (id !== generation || binding !== state().sessionBinding) return;
      catalog = result;
    } catch (problem) { if (id === generation) { error = problem.message; if (problem.code === 'session_changed') ctx.onError(problem); } }
    finally {
      if (id === generation) {
        busy = false;
        if (ctx.isActive()) ctx.render();
      }
    }
  }
  const recipeByID = id => catalog?.recipes.find(recipe => recipe.id === id);
  const labelAllergens = ids => ids.map(id => catalog.allergens.find(item => item.id === id)?.label || id).join(', ');
  const menuEntries = () => (state().mealSelections || []).filter(selection => selection.date >= menuStart && selection.date <= addDays(menuStart, 6));

  function menuMarkup(selections, start, interactive) {
    return `<div class="meal-week">${Array.from({ length: 7 }, (_, index) => addDays(start, index)).map(date => `<section class="meal-day"><h3>${dateLabel(date, { weekday: 'short', day: 'numeric', month: 'short' })}${date === state().today ? '<span>сегодня</span>' : ''}</h3>${Object.entries(mealLabels).map(([slot, label]) => {
      const selection = selections.find(item => item.date === date && item.slot === slot), recipe = selection && recipeByID(selection.recipeId);
      return `<div class="meal-slot"><small>${label}</small>${recipe ? `<${interactive ? 'button' : 'p'} ${interactive ? `data-action="nutrition-recipe" data-id="${esc(recipe.id)}" data-date="${date}" data-slot="${slot}"` : ''}>${esc(recipe.title)}</${interactive ? 'button' : 'p'}>${interactive ? `<button class="meal-remove" data-action="nutrition-remove" data-date="${date}" data-slot="${slot}" aria-label="Убрать ${label.toLowerCase()} за ${dateLabel(date)}">${icon('close')}</button>` : ''}` : '<p class="meal-unselected">Ещё не выбран</p>'}</div>`;
    }).join('')}</section>`).join('')}</div>`;
  }

  function view() {
    if (!menuStart) menuStart = state().today || '';
    const heading = '<div class="page-heading"><div><h1>Питание в вашем ритме</h1><p class="subtitle">Сохраните любимые рецепты и соберите список продуктов из меню на неделю.</p></div></div>';
    if (!catalog) return `${heading}<div class="empty-state">${icon('plate')}<h2>${busy ? 'Собираем идеи блюд…' : 'Подберите блюда под свой день'}</h2><p>${error ? esc(error) : 'Рецепты с составом, шагами приготовления и фильтрами предпочтений.'}</p>${busy ? '' : '<button class="button primary" data-action="nutrition-load">Загрузить рецепты</button>'}</div>`;
    const savedIDs = new Set(state().favoriteRecipeIds || []);
    const favorites = new Set(catalog.recipes.filter(recipe => savedIDs.has(recipe.id)).map(recipe => recipe.id));
    const recipes = matchingRecipes(catalog.recipes, filters).filter(recipe => !favoritesOnly || favorites.has(recipe.id));
    const selections = menuStart ? menuEntries() : [];
    const fields = draftFilters || filters;
    const historyFrom = (state().mealSelections || []).reduce((first, item) => item.date < first ? item.date : first, state().historyEditableFrom || state().today);
    const hasMenu = Boolean(state().mealSelections?.length);
    const savedMenu = `<section class="nutrition-plan"><div class="section-title"><div><h2>Ваше сохранённое меню</h2><p class="small-print">Выбранные блюда — план, а не отметка о том, что вы съели.</p></div><div class="feature-toolbar">${hasMenu ? '<button class="button outline" data-action="nutrition-repeat">Повторить меню</button>' : ''}<button class="button outline" data-action="nutrition-shopping" ${selections.length ? '' : 'disabled'}>${icon('book')} Список продуктов</button></div></div><label class="meal-date-picker"><span>Показать 7 дней начиная с</span><input type="date" id="meal-week-start" min="${historyFrom}" max="${addDays(state().today, 8)}" value="${menuStart}"></label>${menuMarkup(selections, menuStart, true)}</section>`;
    const favoriteShortcut = favorites.size ? `<button type="button" class="text-link favorite-shortcut" data-action="nutrition-jump-favorites">Избранные рецепты (${favorites.size}) ${icon('arrow')}</button>` : '';
    return `${heading}${favoriteShortcut}${hasMenu ? savedMenu : ''}${plateGuide(catalog.plateGuidance)}
      <section class="panel nutrition-filters"><h2>Что подойдёт вам?</h2><form id="nutrition-filter-form"><div class="nutrition-filter-grid"><label class="field"><span class="field-label">Предпочтения</span><select name="diet">${catalog.diets.map(item => `<option value="${esc(item.id)}" ${fields.diet === item.id ? 'selected' : ''}>${esc(item.label)}</option>`).join('')}</select></label><label class="field"><span class="field-label">Время на готовку</span><select name="maxMinutes">${[[15, 'До 15 минут'], [30, 'До 30 минут'], [60, 'До часа'], [0, 'Без ограничения']].map(([value, label]) => `<option value="${value}" ${fields.maxMinutes === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label><label class="field"><span class="field-label">Приём пищи</span><select name="meal"><option value="">Любой</option>${Object.entries(mealLabels).map(([id, label]) => `<option value="${id}" ${fields.meal === id ? 'selected' : ''}>${label}</option>`).join('')}</select></label></div><details class="allergen-picker"><summary>Исключить ингредиенты · ${fields.excludedAllergens.length} групп</summary><fieldset><legend class="sr-only">Исключаемые аллергены</legend>${catalog.allergens.map(item => `<label><input type="checkbox" name="allergen" value="${esc(item.id)}" ${fields.excludedAllergens.includes(item.id) ? 'checked' : ''}>${esc(item.label)}</label>`).join('')}</fieldset><p>${esc(catalog.allergenNotice)}</p></details><div class="feature-toolbar"><button type="submit" class="button primary">Подобрать блюда ${icon('arrow')}</button><button type="button" class="button outline" data-action="nutrition-week">Собрать меню на 7 дней</button></div></form><p class="small-print">Подбор учитывает выбранные предпочтения, время и исключения. Это идеи блюд, не индивидуальный расчёт калорий или лечебный рацион.</p></section>
      <div class="section-title nutrition-section-title"><h2 id="recipe-catalog-title" tabindex="-1">Идеи для вашего меню <span class="meta">${recipes.length} ${plural(recipes.length, ['рецепт', 'рецепта', 'рецептов'])}</span></h2>
        <div class="period-switch recipe-filter" role="group" aria-label="Каталог рецептов">
          <button type="button" data-action="nutrition-catalog-filter" data-filter="all" aria-pressed="${!favoritesOnly}">Все рецепты</button>
          <button type="button" data-action="nutrition-catalog-filter" data-filter="favorites" aria-pressed="${favoritesOnly}">Избранное</button>
        </div></div>
      ${recipes.length ? `<div class="recipe-grid">${recipes.map(recipe => recipeCard(recipe, favorites.has(recipe.id))).join('')}</div>` : emptyCatalog(favorites.size)}
      ${hasMenu ? '' : savedMenu}
      ${catalogFooter(catalog)}
      ${sourceList(catalog.sources)}`;
  }

  function recipeCard(recipe, favorite) {
    const id = esc(recipe.id), title = esc(recipe.title);
    const tone = recipe.meals.includes('breakfast') ? 'breakfast' : recipe.diets.includes('vegan') ? 'plant' : 'dinner';
    return `<article class="recipe-card"><div class="recipe-visual tone-${tone}">${icon(recipe.diets.includes('vegan') ? 'leaf' : 'plate')}<span>${recipe.prepMinutes} мин</span>${recipePhoto(recipe, 'recipe-photo')}</div>
      <div class="recipe-copy"><div class="recipe-heading"><p class="eyebrow">${recipe.meals.map(meal => mealLabels[meal]).join(' · ')}</p>
        <button type="button" class="recipe-bookmark" id="recipe-bookmark-${id}" data-action="nutrition-favorite" data-recipe-id="${id}" aria-pressed="${favorite}"
          aria-label="Избранный рецепт «${title}»" title="${favorite ? 'Убрать из избранного' : 'Добавить в избранное'}">
          ${icon('bookmark')}
        </button></div>
        <h3>${title}</h3><p>${recipe.ingredients.slice(0, 3).map(item => esc(item.name)).join(' · ')}</p>
        <small>${recipe.allergens.length ? 'Содержит: ' + esc(labelAllergens(recipe.allergens)) : 'В рецепте не отмечены перечисленные аллергены'}</small>
        ${favoriteError?.id === recipe.id ? `<p class="recipe-save-error" role="alert">${esc(favoriteError.message)}</p>` : ''}
        <button class="button ghost" data-action="nutrition-recipe" data-id="${id}">Рецепт и выбор в меню ${icon('arrow')}</button></div></article>`;
  }

  function emptyCatalog(count) {
    if (!favoritesOnly) return '<div id="recipe-list-empty" class="empty-state"><h2>Таких сочетаний пока нет в каталоге</h2><p>Посмотрите другие приёмы пищи или время готовки. Ваши исключения сохранятся.</p></div>';
    if (!count) return '<div id="recipe-list-empty" class="empty-state"><h2>В избранном пока пусто</h2><p>Нажмите закладку на карточке рецепта, чтобы вернуться к нему здесь.</p><button type="button" class="button outline" data-action="nutrition-show-all">Смотреть все рецепты</button></div>';
    return '<div id="recipe-list-empty" class="empty-state"><h2>Нет избранных рецептов с такими фильтрами</h2><p>Попробуйте изменить время приготовления или приём пищи.</p><button type="button" class="button outline" data-action="nutrition-edit-filters">Изменить фильтры</button></div>';
  }

  function selectCatalog(favorites, jumpToHeading = false) {
    favoritesOnly = favorites;
    if (draftFilters) { filters = draftFilters; draftFilters = null; }
    favoriteError = null;
    ctx.render();
    if (jumpToHeading) {
      const heading = document.getElementById('recipe-catalog-title');
      heading?.scrollIntoView({block:'start'});
      heading?.focus({preventScroll:true});
    } else document.querySelector('.recipe-filter [aria-pressed="true"]')?.focus();
  }

  async function toggleFavorite(button) {
    const id = button.dataset.recipeId;
    if (!button.isConnected || ctx.isBusy() || !recipeByID(id)) return;
    const current = state(), owner = generation;
    const desired = button.getAttribute('aria-pressed') !== 'true';
    const bookmark = () => document.getElementById('recipe-bookmark-' + id);
    if (!current.profile) {
      ctx.profileDialog(() => {
        bookmark()?.focus();
        ctx.toast('Нажмите закладку, чтобы сохранить рецепт в избранном.');
      });
      return;
    }
    if (Boolean(current.favoriteRecipeIds?.includes(id)) === desired) {
      ctx.render(); bookmark()?.focus(); return;
    }
    const buttons = [...document.querySelectorAll('.recipe-bookmark')];
    const index = buttons.indexOf(button);
    const nextID = buttons[index + 1]?.id || buttons[index - 1]?.id;
    favoriteError = null;
    button.setAttribute('aria-busy', 'true');
    const saved = await ctx.mutate('/api/nutrition/favorite', { revision: current.revision, recipeId: id, favorite: desired },
      'PUT', desired ? 'Рецепт добавлен в избранное.' : 'Рецепт убран из избранного.');
    if (owner !== generation || !ctx.isActive() || current.sessionBinding !== state().sessionBinding || !state().profile) return;
    if (!saved && Boolean(state().favoriteRecipeIds?.includes(id)) !== desired) {
      const message = state().revision === current.revision
        ? 'Не удалось обновить избранное. Нажмите закладку ещё раз.'
        : 'Дневник обновился. Проверьте закладку и повторите действие.';
      favoriteError = { id, message };
      ctx.render();
    }
    button.removeAttribute('aria-busy');
    if (document.activeElement === button || document.activeElement === document.body) {
      const target = bookmark() || (nextID && document.getElementById(nextID)) || document.querySelector('.recipe-filter [aria-pressed="true"]');
      target?.focus();
    }
  }

  function recipeDialog(id, date = '', slot = '') {
    const recipe = recipeByID(id); if (!recipe) return;
    command = { revision: state().revision, binding: state().sessionBinding, recipeID: id };
    ctx.openDialog(`${ctx.dialogHeader(recipe.title, `${recipe.prepMinutes} минут · ${recipe.servings} порция`)}${recipePhoto(recipe, 'recipe-dialog-photo')}<div class="recipe-detail"><h3>Что понадобится</h3><ul class="ingredient-list">${recipe.ingredients.map(item => `<li><span>${esc(item.name)}</span><strong>${esc(item.amount)}</strong></li>`).join('')}</ul><h3>Как приготовить</h3><ol class="recipe-steps">${recipe.steps.map(step => `<li>${esc(step)}</li>`).join('')}</ol><p class="small-print">${recipe.allergens.length ? 'Содержит: ' + esc(labelAllergens(recipe.allergens)) + '. ' : ''}${esc(catalog.allergenNotice)}</p></div>${state().profile ? `<form id="recipe-save-form"><div class="two-col"><label class="field"><span class="field-label">Дата в меню</span><input type="date" name="date" min="${state().historyEditableFrom}" max="${addDays(state().today, 14)}" value="${date || state().today}" required></label><label class="field"><span class="field-label">Приём пищи</span><select name="slot">${recipe.meals.map(meal => `<option value="${meal}" ${meal === slot ? 'selected' : ''}>${mealLabels[meal]}</option>`).join('')}</select></label></div><p class="small-print">Если на эту дату и приём пищи уже выбрано блюдо, оно заменится после сохранения.</p>${errorBox}<div class="dialog-actions"><button type="button" class="button outline" data-action="close">Закрыть</button><button type="submit" class="button primary">Сохранить выбор ${icon('check')}</button></div></form>` : `<div class="dialog-actions"><button class="button primary" data-action="nutrition-profile" data-id="${esc(id)}" data-date="${esc(date)}" data-slot="${esc(slot)}">Создать профиль для своего меню</button></div>`}`);
  }

  function mealsToRepeat(source, destination) {
    const meals = state().mealSelections || [];
    const occupied = new Set(meals.filter(meal => meal.date === destination).map(meal => meal.slot));
    return Object.keys(mealLabels).flatMap(slot => {
      const meal = meals.find(item => item.date === source && item.slot === slot);
      if (!meal) return [];
      return [{ slot, recipe: recipeByID(meal.recipeId), occupied: occupied.has(slot) }];
    });
  }

  function repeatOptions(choices) {
    return choices.map(({ slot, recipe, occupied }) => {
      const status = occupied ? ' · уже запланировано блюдо' : '';
      return `<label><input type="checkbox" name="slot" value="${slot}" ${occupied || !recipe ? 'disabled' : 'checked'}> <span>${mealLabels[slot]} · ${recipe ? esc(recipe.title) : 'Рецепт недоступен'}${status}</span></label>`;
    }).join('');
  }

  function repeatDialog() {
    const { today, historyEditableFrom, revision, sessionBinding, mealSelections } = state();
    const dates = [...new Set((mealSelections || []).map(meal => meal.date))].sort().reverse();
    if (!dates.length) return;
    const source = dates.find(date => date < today) || dates[dates.length - 1];
    const destination = source === today ? addDays(today, 1) : today;
    const choices = mealsToRepeat(source, destination);
    command = { revision, binding: sessionBinding };
    ctx.openDialog(`${ctx.dialogHeader('Повторить меню', 'Выберите блюда для другой даты. Уже занятые приёмы пищи сохранятся.')}
      <form id="nutrition-repeat-form">
        <div class="two-col">
          <label class="field"><span class="field-label">Взять меню за</span><select name="source">${dates.map(date => `<option value="${esc(date)}" ${date === source ? 'selected' : ''}>${dateLabel(date, { day: 'numeric', month: 'long', year: 'numeric' })}</option>`).join('')}</select></label>
          <label class="field"><span class="field-label">Повторить на</span><input type="date" name="destination" value="${destination}" min="${historyEditableFrom}" max="${addDays(today, 14)}" required></label>
        </div>
        <fieldset class="repeat-meals"><legend class="field-label">Блюда</legend><div id="repeat-options" aria-live="polite">${repeatOptions(choices)}</div></fieldset>
        ${errorBox}<div class="dialog-actions"><button type="button" class="button outline" data-action="close">Отмена</button><button type="submit" class="button primary" ${choices.some(item => item.recipe && !item.occupied) ? '' : 'disabled'}>Добавить в меню</button></div>
      </form>`);
  }

  function weeklyDialog() {
    if (!state().profile) { ctx.profileDialog(weeklyDialog); return; }
    command = { revision: state().revision, binding: state().sessionBinding, filters: { ...filters, excludedAllergens: [...filters.excludedAllergens], meal: '' } };
    const start = menuStart >= state().today ? menuStart : state().today;
    ctx.openDialog(`${ctx.dialogHeader('Собрать неделю питания', 'Подготовим завтрак, обед и ужин на каждый день. Вы увидите всё меню перед сохранением.')}<p class="panel-description">${esc(catalog.diets.find(item => item.id === filters.diet)?.label)} · ${filters.maxMinutes ? 'до ' + filters.maxMinutes + ' мин' : 'любое время готовки'} · исключений: ${filters.excludedAllergens.length}. Фильтр конкретного приёма пищи здесь не применяется: нужны все три.</p><form id="nutrition-week-form"><label class="field"><span class="field-label">Первый день меню</span><input type="date" name="startDate" min="${state().today}" max="${addDays(state().today, 8)}" value="${start}" required></label>${errorBox}<div class="dialog-actions"><button type="button" class="button outline" data-action="close">Отмена</button><button type="submit" class="button primary">Посмотреть меню</button></div></form>`);
  }

  function showShopping(focusName, notice = '') {
    const items = shoppingFor(menuEntries(), catalog.recipes);
    const pending = items.filter(item => item.remaining.length > 0);
    const visible = pendingOnly ? pending : items;
    const editable = menuStart >= (state().historyEditableFrom || '');
    shoppingReview = { revision: state().revision, binding: state().sessionBinding, startDate: menuStart };
    shoppingText = `Ритм · продукты на ${weekLabel(menuStart)}\n\n${items.map(item => {
      const full = quantityLabel(item);
      const remainder = quantityLabel({ quantities: item.remaining });
      return `${remainder ? '□' : '☑'} ${item.name}: ${full}${remainder && remainder !== full ? ` · докупить ${remainder}` : ''}`;
    }).join('\n')}\n\n${catalog.allergenNotice ?? ''}\n`;
    ctx.openDialog(`${ctx.dialogHeader('Список продуктов', weekLabel(menuStart))}
      <section id="shopping-checklist" aria-label="Покупки по сохранённому меню">
        <div class="shopping-summary"><span>Осталось купить</span><strong>${pending.length} из ${items.length}</strong></div>
        <div class="period-switch shopping-filter" role="group" aria-label="Показывать продукты">
          <button data-action="nutrition-shopping-filter" data-filter="all" aria-pressed="${!pendingOnly}">Все продукты</button>
          <button data-action="nutrition-shopping-filter" data-filter="pending" aria-pressed="${pendingOnly}">Купить</button>
        </div>
        ${editable ? '' : '<p class="small-print">Архивный список доступен для просмотра.</p>'}
        <div class="shopping-list">${visible.map(item => {
          const checked = !item.remaining.length, full = quantityLabel(item);
          const remainder = quantityLabel({ quantities: item.remaining });
          return `<label><input type="checkbox" data-shopping-item="${esc(item.name)}" data-saved="${checked}" ${checked ? 'checked' : ''} ${editable ? '' : 'disabled'}>
            <span>${esc(item.name)}<small>${esc(full)}</small>${!checked && remainder !== full ? `<small class="shopping-remainder">Докупить ${esc(remainder)}</small>` : ''}</span></label>`;
        }).join('') || '<p class="small-print">Все продукты куплены.</p>'}</div>
      </section>
      <div id="form-error" class="form-error" role="alert">${esc(notice)}</div>
      <div class="dialog-actions"><button class="button outline" data-action="close">Закрыть</button><button class="button primary" data-action="nutrition-download">${icon('download')} Скачать список</button></div>`);
    if (focusName !== undefined) {
      const inputs = [...document.querySelectorAll('[data-shopping-item]')];
      const target = inputs.find(input => input.dataset.shoppingItem === focusName)
        || document.querySelector('.shopping-filter [aria-pressed="true"]');
      target?.focus({ preventScroll: true });
    }
  }

  async function saveShoppingItem(input) {
    const review = shoppingReview;
    const purchased = input.checked, ingredient = input.dataset.shoppingItem;
    if (!review || !ctx.dialogOpen() || review.binding !== state().sessionBinding || ctx.isBusy()) {
      input.checked = input.dataset.saved === 'true';
      return;
    }
    if (review.revision !== state().revision) {
      showShopping(ingredient, 'Меню обновилось. Проверьте количество и повторите отметку.');
      return;
    }
    const scrollTop = input.closest('dialog')?.scrollTop;
    const saved = await ctx.mutate('/api/nutrition/shopping', {
      revision: review.revision, startDate: review.startDate, ingredient, purchased,
    }, 'PUT', purchased ? 'Продукт отмечен как купленный.' : 'Продукт вернулся в список покупок.', undefined, { keepDialogOpen: true });
    if (shoppingReview !== review || !ctx.dialogOpen() || review.binding !== state().sessionBinding || !input.isConnected) return;
    if (saved || state().revision !== review.revision) {
      showShopping(ingredient, saved ? '' : 'Меню обновилось. Проверьте количество и повторите отметку.');
      if (scrollTop != null) document.getElementById('shopping-checklist').closest('dialog').scrollTop = scrollTop;
    } else {
      input.checked = input.dataset.saved === 'true';
    }
  }

  async function handleClick(action, button) {
    if (!action.startsWith('nutrition-')) return false;
    if (action === 'nutrition-open') { ctx.closeDialog(); ctx.navigate('nutrition'); await load(); }
    if (action === 'nutrition-load') await load();
    if (action === 'nutrition-favorite') await toggleFavorite(button);
    if (action === 'nutrition-jump-favorites') selectCatalog(true, true);
    if (action === 'nutrition-catalog-filter' || action === 'nutrition-show-all') selectCatalog(button.dataset.filter === 'favorites');
    if (action === 'nutrition-edit-filters') document.querySelector('#nutrition-filter-form [name=meal]')?.focus();
    if (action === 'nutrition-recipe') recipeDialog(button.dataset.id, button.dataset.date, button.dataset.slot);
    if (action === 'nutrition-profile') {
      const { id, date, slot } = button.dataset;
      ctx.profileDialog(() => recipeDialog(id, date, slot));
    }
    if (action === 'nutrition-repeat') repeatDialog();
    if (action === 'nutrition-week') { const form = button.closest?.('#nutrition-filter-form'); if (form) { filters = readFilters(form); draftFilters = null; ctx.render(); } weeklyDialog(); }
    if (action === 'nutrition-remove') {
      command = { revision: state().revision, binding: state().sessionBinding, date: button.dataset.date, slot: button.dataset.slot };
      ctx.openDialog(`${ctx.dialogHeader('Убрать блюдо из меню?', `${dateLabel(command.date)} · ${mealLabels[command.slot]}`)}<form id="meal-remove-form">${errorBox}<div class="dialog-actions"><button type="button" class="button outline" data-action="close">Оставить</button><button type="submit" class="button danger">Убрать из меню</button></div></form>`);
    }
    if (action === 'nutrition-shopping' || action === 'nutrition-shopping-filter') {
      pendingOnly = action === 'nutrition-shopping-filter' && button.dataset.filter === 'pending';
      try { showShopping(action === 'nutrition-shopping-filter' ? '' : undefined); }
      catch (problem) { ctx.toast(problem.message); }
    }
    if (action === 'nutrition-download' && shoppingText) ctx.saveFile(new Blob([shoppingText], { type: 'text/plain;charset=utf-8' }), `rhythm-products-${menuStart}.txt`);
    return true;
  }

  async function handleSubmit(event) {
    const form = event.target;
    if (!['nutrition-filter-form', 'recipe-save-form', 'nutrition-week-form', 'nutrition-confirm-form', 'nutrition-repeat-form', 'meal-remove-form'].includes(form.id)) return false;
    event.preventDefault(); if (ctx.isBusy()) return true;
    const data = new FormData(form), box = form.querySelector('#form-error'); if (box) box.textContent = '';
    if (form.id === 'nutrition-filter-form') {
      filters = readFilters(form); draftFilters = null; favoriteError = null;
      ctx.render(); document.querySelector('.nutrition-section-title')?.scrollIntoView({ block: 'start' }); return true;
    }
    try {
      if (!command || command.binding !== state().sessionBinding || command.revision !== state().revision) throw new Error('Меню или дневник изменились. Закройте окно и проверьте свежие данные перед сохранением.');
      if (form.id === 'recipe-save-form') {
        await ctx.mutate('/api/meals', { revision: command.revision, selection: { date: data.get('date'), slot: data.get('slot'), recipeId: command.recipeID } }, 'POST', 'Блюдо сохранено в вашем меню.');
      } else if (form.id === 'nutrition-repeat-form') {
        const source = data.get('source'), destination = data.get('destination');
        const { today, historyEditableFrom } = state();
        if (!destination || destination < historyEditableFrom || destination > addDays(today, 14)) throw new Error('Выберите доступную дату.');
        const slots = data.getAll('slot');
        const selections = mealsToRepeat(source, destination)
          .filter(item => item.recipe && !item.occupied && slots.includes(item.slot))
          .map(item => ({ date: destination, slot: item.slot, recipeId: item.recipe.id }));
        if (!selections.length) throw new Error('Выберите свободный приём пищи.');
        if (await ctx.mutate('/api/meals/batch', { revision: command.revision, selections }, 'POST', 'Блюда добавлены в меню.')) {
          if (!menuStart || destination < menuStart || destination > addDays(menuStart, 6)) {
            const latestStart = addDays(today, 8);
            menuStart = destination > latestStart ? latestStart : destination;
            ctx.render();
          }
        }
      } else if (form.id === 'meal-remove-form') {
        await ctx.mutate('/api/meals', { revision: command.revision, date: command.date, slot: command.slot }, 'DELETE', 'Блюдо убрано из меню.');
      } else if (form.id === 'nutrition-week-form') {
        const id = ++generation, current = command, submit = form.querySelector('[type=submit]'); submit.disabled = true;
        try {
          const preview = await request('/api/nutrition/preview', { startDate: data.get('startDate'), filters: current.filters });
          if (id !== generation || current.binding !== state().sessionBinding || !form.isConnected || !ctx.dialogOpen()) return true;
          if (current.revision !== state().revision) throw new Error('История обновилась. Соберите меню ещё раз.');
          command = { ...current, selections: preview.selections, startDate: data.get('startDate') };
          const replacing = (state().mealSelections || []).filter(item => preview.selections.some(next => next.date === item.date && next.slot === item.slot)).length;
          ctx.openDialog(`${ctx.dialogHeader('Ваша неделя на рассмотрение', `${weekLabel(command.startDate)} · ${preview.selections.length} выбранных блюд`)}<p class="panel-description">${replacing ? `После подтверждения заменится ранее выбранных блюд: ${replacing}. ` : ''}Просмотрите меню. После сохранения любое блюдо можно заменить отдельно через каталог.</p>${menuMarkup(preview.selections, command.startDate, false)}<p class="small-print">${esc(catalog.allergenNotice)}</p><form id="nutrition-confirm-form">${errorBox}<div class="dialog-actions"><button type="button" class="button outline" data-action="close">Пока не сохранять</button><button type="submit" class="button primary">Сохранить меню на неделю ${icon('check')}</button></div></form>`);
        } finally { submit.disabled = false; }
      } else if (form.id === 'nutrition-confirm-form' && command.selections) {
        const savedStart = command.startDate;
        if (await ctx.mutate('/api/meals/batch', { revision: command.revision, selections: command.selections }, 'POST', 'Меню на неделю сохранено.')) { menuStart = savedStart; ctx.render(); }
      }
    } catch (problem) { if (problem.code === 'session_changed') ctx.onError(problem); else if (box?.isConnected) box.textContent = problem.message; }
    return true;
  }
  function handleChange(event) {
    if (event.target.dataset?.shoppingItem) return saveShoppingItem(event.target);
    const { form, name } = event.target;
    if (form?.id === 'nutrition-filter-form') { draftFilters = readFilters(form); return; }
    if (form?.id === 'nutrition-repeat-form') {
      if (name === 'source' || name === 'destination') {
        const destination = form.elements.destination;
        const choices = destination.validity.valid ? mealsToRepeat(form.elements.source.value, destination.value) : [];
        form.querySelector('#repeat-options').innerHTML = repeatOptions(choices);
      }
      form.querySelector('[type=submit]').disabled = !form.querySelector('[name=slot]:checked:enabled');
      return;
    }
    if (event.target.id !== 'meal-week-start' || !event.target.value || !event.target.checkValidity()) return;
    menuStart = event.target.value; ctx.render(); document.querySelector('#meal-week-start')?.focus();
  }
  return { view, load, handleClick, handleSubmit, handleChange, reset };
}
