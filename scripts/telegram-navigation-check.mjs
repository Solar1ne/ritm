import assert from 'node:assert/strict';
import { resolve } from 'node:path';

const standard = ['overview', 'week', 'journal', 'insights'];
const custom = ['overview', 'assistant', 'activities', 'nutrition'];
const more = page => page.getByRole('button', {name:'Ещё, все разделы', exact:true});
const nav = '.mobile-nav';
const dialog = 'dialog[open]';
const hrefs = locator => locator.evaluateAll(nodes => nodes.map(link => link.hash.slice(1)));
const pinned = page => hrefs(page.locator(nav + ' a'));

async function checkTargets(page, selector, width, minimumHeight) {
  const targets = await page.locator(selector).evaluateAll(nodes => nodes.map(element => {
    const {left, right, width, height} = element.getBoundingClientRect();
    return {label:element.textContent.trim(), left, right, width, height};
  }));
  assert.ok(targets.length, 'No controls found for ' + selector);
  for (const item of targets) {
    assert.ok(item.left >= -1 && item.right <= width + 1 && item.width >= 44 && item.height >= minimumHeight,
      'Unreachable or undersized control at ' + width + 'px: ' + JSON.stringify(item));
  }
}

async function editTabs(page) {
  await more(page).click();
  await page.getByRole('button', {name:'Настроить вкладки'}).click();
  const form = page.locator('#shortcut-form');
  assert.equal(await form.getByRole('combobox').count(), 3);
  return form;
}

async function choose(form, tabs) {
  for (const [index, value] of tabs.entries()) {
    await form.getByRole('combobox', {name:'Вкладка ' + (index + 1), exact:true}).selectOption(value);
  }
}

async function save(form) {
  await form.getByRole('button', {name:'Сохранить вкладки'}).click();
}

export async function visit(page, route) {
  const shortcut = page.locator(nav + ' a[href="#' + route + '"]');
  if (await shortcut.count()) {
    await shortcut.click();
    await page.waitForFunction(key => document.querySelector('.mobile-nav a[aria-current=page]')?.hash === '#' + key, route);
  } else {
    await more(page).click();
    await page.locator(dialog + ' [data-route="' + route + '"]').click();
    await page.waitForFunction(() => document.querySelector('.mobile-nav [data-action=menu]')?.classList.contains('active'));
  }
  await page.waitForFunction(key => location.hash.split('?')[0] === '#' + key, route);
}

// The desktop sidebar is the parity baseline, and a product-specific control checks
// that each destination actually loaded (including the async recipe catalog).
export const landmarks = {
  overview:'[data-action=checkin]', week:'[data-action=week-next]', journal:'.journal-entry',
  habits:'[data-action=habit-add]', insights:'.history-toolbar', activities:'[data-action=import-open]',
  gyms:'.gym-finder:has(.gym-map-pin) [data-venue-id]', exercises:'[data-action=exercise-open]', wellness:'[data-action=measurement-add]',
  nutrition:'#nutrition-filter-form', assistant:'[data-action=rules-helper], #coach-form',
  about:'a[href="#lab"]', lab:'[data-action=lab-all]',
};

async function websiteRoutes(browser, base) {
  const context = await browser.newContext({viewport:{width:1280,height:850}, locale:'ru-RU', reducedMotion:'reduce'});
  try {
    const page = await context.newPage();
    await page.goto(base);
    await page.locator('#welcome-title').waitFor();
    assert.equal(await page.locator('.sidebar').isVisible(), true);
    assert.equal(await page.locator(nav).isVisible(), false);
    const desktop = await hrefs(page.locator('.sidebar nav a'));
    assert.deepEqual([...desktop].sort(), Object.keys(landmarks).sort());
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.locator('.sidebar').isVisible(), false);
    assert.deepEqual(await pinned(page), standard);
    await visit(page, 'exercises');
    await page.locator('#main [data-action=exercise-open]').first().click();
    await page.locator(dialog + ' h2').first().waitFor();
    await page.keyboard.press('Escape');
    await page.locator('dialog').waitFor({state:'hidden'});
    return desktop;
  } finally {
    await context.close();
  }
}

export async function saveMiniHabit(page, today) {
  await visit(page, 'habits');
  await page.getByRole('button', {name:'Добавить привычку'}).first().click();
  await page.getByLabel('Название привычки').fill('Пройтись после обеда');
  await page.getByLabel('Цель на неделю').selectOption('3');
  await page.getByRole('button', {name:'Сохранить привычку'}).click();
  await page.locator('dialog').waitFor({state:'hidden'});
  const todayButton = page.locator(`[data-action="habit-check"][data-date="${today}"]`);
  await todayButton.click();
  await page.locator(`[data-action="habit-check"][data-date="${today}"][aria-pressed="true"]`).waitFor();
}

export async function checkMobileNavigation(page, browser, base, output, check) {
  const desktop = await websiteRoutes(browser, base);
  await visit(page, 'overview');
  assert.deepEqual(await pinned(page), standard);
  for (const [width, height] of [[390, 844], [320, 568]]) {
    await page.setViewportSize({width, height});
    await checkTargets(page, nav + ' > *', width, 44);
    await more(page).click();
    const secondary = await hrefs(page.locator(dialog + ' .section-menu a'));
    assert.deepEqual([...standard, ...secondary].sort(), [...desktop].sort());
    await checkTargets(page, dialog + ' .section-menu a', width, 44);
    if (width === 320) {
      assert.ok(await page.locator(dialog).evaluate(menu =>
        menu.scrollHeight <= menu.clientHeight + 1 &&
        menu.querySelector('.menu-actions').getBoundingClientRect().bottom <= menu.getBoundingClientRect().bottom),
      'Every menu action should fit on a 320 × 568 phone before scrolling');
      await page.locator(dialog).screenshot({path:resolve(output,'navigation-menu-320.png')});
    }
    await page.evaluate(() => window.qaHost.back());
    await page.locator('dialog').waitFor({state:'hidden'});
    await page.waitForFunction(() => document.activeElement?.dataset.action === 'menu');
  }
  check('Desktop site and signed Mini App expose the same sections; mobile tabs, menu links and native Back work at 320 and 390 px');

  const form = await editTabs(page);
  await choose(form, ['week','week','nutrition']);
  await save(form);
  await form.getByRole('alert').getByText('Выберите три разных раздела.').waitFor();
  assert.deepEqual(await pinned(page), standard);
  await choose(form, custom.slice(1));
  await save(form);
  assert.deepEqual(await pinned(page), custom);
  await page.reload();
  await page.locator('#main [data-action=checkin]').first().waitFor();
  assert.deepEqual(await pinned(page), custom);
  await visit(page, 'assistant');
  await visit(page, 'week');
  await more(page).click();
  assert.deepEqual(await hrefs(page.locator(dialog + ' a[aria-current=page]')), ['week']);
  assert.deepEqual(await hrefs(page.locator(dialog + ' a')).then(keys => keys.filter(key => custom.includes(key))), []);
  await page.evaluate(() => window.qaHost.back());
  await page.locator('dialog').waitFor({state:'hidden'});
  await page.evaluate(() => window.qaHost.back());
  await page.waitForFunction(() => location.hash === '#assistant');
  check('Tab editor rejects duplicates, preserves custom order on reload and highlights displaced routes in More; native Back returns to the prior tab');

  for (const key of desktop) {
    assert.ok(landmarks[key], 'Add a working screen check for the desktop route ' + key);
    await visit(page, key);
    await page.locator('#main').locator(landmarks[key]).first().waitFor();
    if (key === 'activities') {
      await page.locator('#main [data-action="workout-new"]').first().waitFor();
      await page.locator('#main [data-action="movement-goal-edit"]').waitFor();
    }
    if (key === 'insights') await page.locator('#main [data-action="week-report-open"]').first().waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
      'Horizontal page overflow at 320 px in ' + key);
  }
  check('Each of the ' + desktop.length + ' website sections opens from the customized Telegram panel at 320 px with its working controls');

  const reset = await editTabs(page);
  await reset.getByRole('button', {name:'По умолчанию'}).click();
  await save(reset);
  assert.deepEqual(await pinned(page), standard);
  await page.context().addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {get() { throw new DOMException('Storage unavailable', 'SecurityError'); }});
  });
  await page.reload();
  await page.locator('#main [data-action=lab-all]').waitFor();
  assert.deepEqual(await pinned(page), standard);
  const ephemeral = await editTabs(page);
  await choose(ephemeral, custom.slice(1));
  await save(ephemeral);
  assert.deepEqual(await pinned(page), custom);
  await page.getByText('Вкладки изменены до закрытия приложения.', {exact:true}).waitFor();
  await visit(page, 'nutrition');
  await page.locator('#nutrition-filter-form').waitFor();
  await page.reload();
  await page.locator('#nutrition-filter-form').waitFor();
  assert.deepEqual(await pinned(page), standard);
  check('Reset restores standard tabs; a WebView denying localStorage can still navigate and customize tabs until reload');
}
