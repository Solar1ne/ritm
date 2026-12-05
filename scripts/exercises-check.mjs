// Acceptance against an owned local Go/PostgreSQL fixture; no external AI/media.
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { EXERCISES } from '../frontend/static/exercises-data.js';
import { checkAnimatedGIF, checkInlinePlayback, inspectCheckpoints, openExerciseGIF } from './exercise-media-check.mjs';
import { getDemoPhases } from '../frontend/static/exercise-demo.js';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.RHYTHM_URL || 'http://127.0.0.1:18081';
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname));
const output = resolve(process.env.RHYTHM_EVIDENCE_DIR || '/tmp/rhythm-exercises-browser');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
await context.addInitScript(() => {
  const request = window.requestAnimationFrame.bind(window), cancel = window.cancelAnimationFrame.bind(window);
  const active = new Set();
  window.requestAnimationFrame = callback => {
    const id = request(time => { active.delete(id); callback(time); });
    active.add(id); return id;
  };
  window.cancelAnimationFrame = id => { active.delete(id); cancel(id); };
  window.exerciseQAActiveFrames = () => active.size;
});
const page = await context.newPage();
page.setDefaultTimeout(12000);
const checks = [], errors = [], writes = [], externalMedia = [], motionRequests = [], focusRequests = [], illustrations = [];
const check = name => { checks.push({ name, passed: true }); console.log(`PASS ${name}`); };
page.on('pageerror', error => errors.push(error.message));
const snapshot = async () => {
  const response = await context.request.get(`${base}/api/state`);
  assert.equal(response.status(), 200); return response.json();
};
const close = async () => { await page.locator('dialog [data-action=close]').first().click(); await page.locator('dialog').waitFor({ state: 'hidden' }); };
const open = async id => { await page.locator(`.exercise-card [data-action=exercise-open][data-id="${id}"]`).click(); await page.locator('.exercise-detail video').waitFor(); };
const manual = async () => {
  const positions = page.locator('.exercise-positions');
  const wasOpen = await positions.evaluate(element => element.open);
  await positions.locator('summary').click();
  // Native details dispatches its toggle event in a later task.
  await page.locator('.exercise-player').waitFor({state:wasOpen ? 'visible' : 'hidden'});
};
const frames = () => page.evaluate(() => window.exerciseQAActiveFrames());
try {
  let current = await snapshot();
  const created = await context.request.post(`${base}/api/profile`, {
    headers: { Origin: base, 'X-Rhythm-Session': current.sessionBinding },
    data: { revision: current.revision, profile: { name: 'Exercise QA fixture', goal: 'tone', experience: 'beginner', days: [0, 2, 4], minutes: 45 } },
  });
  assert.equal(created.status(), 200);
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin === base && !['GET', 'HEAD'].includes(request.method())) writes.push(url.pathname);
    if (url.origin === base && /^\/exercise-media\/.+\.(mp4|gif)$/.test(url.pathname)) motionRequests.push(url.pathname);
    if (url.origin === base && /-focus-\d+(?:-detail)?\.webp$/.test(url.pathname)) focusRequests.push(url.pathname);
    if (url.origin !== base && ['image', 'media'].includes(request.resourceType())) externalMedia.push(url.href);
  });
  await page.goto(`${base}/#week`, { waitUntil: 'networkidle' });
  await page.getByRole('link', { name: 'Техника упражнений', exact: true }).click();
  await page.locator('[data-exercise-library]').waitFor();
  const baseline = await snapshot();
  assert.equal(await page.locator('.exercise-card').count(), EXERCISES.length);
  const posterLinks = await page.locator('.exercise-card img').evaluateAll(images =>
    images.map(img => img.getAttribute('src')));
  assert.deepEqual(posterLinks.sort(), EXERCISES.map(({id}) => `/exercise-media/${id}.webp`).sort());
  await page.locator('.exercise-card img').first().evaluate(img => img.decode());
  check('Week opens the complete exercise catalog with local previews');

  const search = page.getByRole('searchbox', { name: 'Найти упражнение' });
  const gym = page.getByRole('button', { name: 'В зале', exact: true });
  await page.setViewportSize({width:390, height:844});
  await gym.focus();
  await gym.press('Enter');
  assert.equal(await gym.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.exercise-card').count(), 7);
  await page.screenshot({path:resolve(output, 'gym-catalog-390.png')});
  const filterToggle = page.locator('[data-action="exercise-filters"]');
  await filterToggle.click();
  const equipment = page.getByLabel('Инвентарь', {exact:true});
  for (const [kind, count] of [['cable', 3], ['barbell', 4]]) {
    await equipment.selectOption(kind);
    assert.equal(await page.locator('.exercise-card').count(), count);
  }
  await equipment.selectOption('');
  await filterToggle.click();
  await search.fill('OHP');
  assert.equal(await page.locator('.exercise-card h2').allTextContents().then(names => names.join()), 'Армейский жим стоя');
  await open('barbell-overhead-press');
  await close();
  await page.locator('[data-id="barbell-overhead-press"]:focus').waitFor();
  assert.equal(await search.inputValue(), 'OHP');
  await search.fill('');
  await page.getByRole('button', { name: 'Все упражнения', exact: true }).click();
  await page.setViewportSize({width:1440, height:1000});
  check('Gym scope exposes seven movements; OHP opens the barbell press and returns to the same selection');
  await search.pressSequentially('PLANK');
  assert.equal(await page.locator('.exercise-card [data-id="plank"]').count(), 1);
  assert.equal(await search.evaluate(input => input === document.activeElement), true);
  assert.equal(await search.evaluate(input => input.selectionStart), 5);
  await search.fill('подъем на носки');
  assert.equal(await page.locator('.exercise-card').count(), 1);
  await search.fill('');
  await page.getByLabel('Группа мышц', { exact: true }).selectOption('arms');
  await page.getByLabel('Инвентарь', { exact: true }).selectOption('dumbbells');
  assert.equal(await page.locator('.exercise-card').count(), EXERCISES.filter(item => item.muscles.includes('arms') && item.equipment.includes('dumbbells')).length);
  await search.fill('неттакогоупражнения');
  assert.match(await page.locator('#exercise-results').innerText(), /Пока ничего не нашлось/);
  await page.getByRole('button', { name: 'Сбросить фильтры', exact: true }).click();
  assert.equal(await page.locator('.exercise-card').count(), EXERCISES.length);
  assert.equal(await search.inputValue(), '');
  await search.press('Enter');
  assert.equal(new URL(page.url()).hash, '#exercises');
  check('Search preserves focus/caret, normalizes aliases and ё, combines filters and clears an empty result');

  for (const [width, height] of [[320, 800], [390, 844], [768, 850], [1280, 640], [1440, 1000]]) {
    await page.setViewportSize({ width, height });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `catalog overflow ${width}`);
    for (const rect of await page.locator('.exercise-card button:visible, .exercise-filters input:visible, .exercise-filters select:visible, .exercise-filters button:visible').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().height))) assert.ok(rect >= 44, `target ${rect}px at ${width}`);
    if (width <= 390) {
      await page.evaluate(() => window.scrollTo(0, 0));
      assert.ok((await page.locator('.exercise-card img').first().boundingBox()).y < height / 2, `First exercise visible above fold at ${width}px`);
      assert.equal(await page.locator('[data-action=exercise-filters]').getAttribute('aria-expanded'), 'false');
    }
    await page.screenshot({ path: resolve(output, `catalog-${width}.png`), fullPage: true });
  }
  check('Catalog fits 320–1440px with 44px controls and a scrollable desktop sidebar');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: resolve(output, 'exercise-catalog-1440.png') });

  assert.deepEqual(motionRequests, [], 'Browsing and filtering exercise cards must load posters only');
  assert.deepEqual(focusRequests, [], 'Browsing must not fetch annotated stills for unopened exercises');
  await open('squat');
  assert.deepEqual(motionRequests, [], 'Opening a paused exercise must not request video or GIF');
  await checkInlinePlayback(page, 'squat');
  await page.screenshot({ path: resolve(output, 'exercise-technique-1440.png') });
  const firstVideo = await page.locator('.exercise-detail video').elementHandle();
  await page.locator('.exercise-detail video').evaluate(player => player.play());
  await openExerciseGIF(page, 'squat');
  assert.equal(await firstVideo.evaluate(player => player.paused), true, 'GIF mode pauses video');
  await page.locator('[data-exercise-video]').click();
  assert.equal(await page.locator('.exercise-detail img[src$=".gif"]').count(), 0);
  await page.locator('.exercise-detail video').evaluate(player => player.play());
  await manual();
  assert.equal(await firstVideo.evaluate(player => player.paused), true, 'Manual phase mode pauses video');
  await manual();
  await page.locator('.exercise-detail video').evaluate(player => player.play());
  await close();
  assert.equal(await firstVideo.evaluate(player => player.paused), true, 'Dismissal stops the clip');
  await firstVideo.dispose();
  check('Motion is on demand; the local clip plays, freezes and seeks; GIF, phase selection and dismissal release prior playback');

  for (const exercise of EXERCISES) {
    await open(exercise.id);
    const detail = page.locator('.exercise-detail');
    assert.equal(await detail.locator('.exercise-steps li').count(), exercise.steps.length);
    assert.match(await detail.innerText(), /Частые ошибки/);
    assert.match(await detail.innerText(), /Как упростить/);
    const video = detail.locator('video');
    assert.equal(await video.getAttribute('poster'), `/exercise-media/${exercise.id}.webp`);
    assert.equal(await video.evaluate(player => player.paused && player.currentTime === 0), true);
    assert.equal(await detail.locator(`a[href="/exercise-media/${exercise.id}.gif"]`).count(), 1);
    if (exercise.id === 'barbell-overhead-press') await checkInlinePlayback(page, exercise.id);
    await checkAnimatedGIF(page, exercise.id);
    await inspectCheckpoints(page, exercise, exercise.id === 'step-up' ? resolve(output, 'step-up-comparison.png') : undefined);
    if (exercise.id === 'barbell-overhead-press') {
      await page.setViewportSize({width:390, height:844});
      await detail.locator('[data-checkpoint="2"]').click();
      await detail.locator('[data-checkpoint-image]').evaluate(img => img.decode());
      await page.locator('dialog').evaluate(dialog => { dialog.scrollTop = 0; });
      await page.screenshot({path:resolve(output, 'gym-overhead-press-390.png')});
      await page.setViewportSize({width:1440, height:1000});
    }
    if (exercise.id === 'step-up') {
      await detail.locator('[data-checkpoint="1"]').click();
      await page.locator('dialog').evaluate(dialog => { dialog.scrollTop = 0; });
      await page.screenshot({ path: resolve(output, 'annotated-step-up-1440.png') });
      await detail.locator('[data-checkpoint-zoom]').click();
      await detail.locator('[data-checkpoint-image]').evaluate(img => img.decode());
      await page.screenshot({ path: resolve(output, 'step-up-foot-detail-1440.png') });
    }
    await manual();
    const sources = await detail.locator('.exercise-sources a').evaluateAll(links => links.map(link => ({ href: link.href, target: link.target, rel: link.rel })));
    assert.equal(sources.length, exercise.sources.length);
    for (const source of sources) { assert.equal(new URL(source.href).protocol, 'https:'); assert.equal(source.target, '_blank'); assert.match(source.rel, /noopener/); assert.match(source.rel, /noreferrer/); }
    const poses = [];
    const range = page.locator('[data-demo-range]');
    if (getDemoPhases(exercise.id).length === 1) {
      assert.equal(await range.count(), 0);
      assert.equal(await detail.locator('[data-demo-action=play]').count(), 0);
      poses.push(await detail.locator('[data-demo-stage] svg').evaluate(svg => svg.outerHTML));
    } else {
      assert.equal(await range.inputValue(), '0');
      assert.equal(await page.locator('[data-demo-action=play]').isDisabled(), true);
      assert.equal(await frames(), 0);
      poses.push(await detail.locator('[data-demo-stage] svg').evaluate(svg => svg.outerHTML));
      const phases = getDemoPhases(exercise.id);
      for (let phase = 1; phase < phases.length; phase++) {
        await page.getByRole('button', { name: 'Следующее положение', exact: true }).click();
        assert.equal(await range.inputValue(), String(Math.round(100 * phase / (phases.length - 1))));
        assert.equal(await detail.locator('[data-demo-phase]').innerText(), phases[phase]);
        poses.push(await detail.locator('[data-demo-stage] svg').evaluate(svg => svg.outerHTML));
      }
      await page.getByRole('button', { name: 'Вернуть исходное положение', exact: true }).click();
      assert.equal(await range.inputValue(), '0');
    }
    illustrations.push({ name: exercise.name, poses });
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.locator('dialog').evaluate(dialog => dialog.scrollWidth > dialog.clientWidth + 1), false, `detail ${exercise.id} overflow ${width}`);
    }
    if (exercise.id === 'reverse-lunge') await page.locator('dialog').screenshot({ path: resolve(output, 'lunge-detail.png') });
    await close();
    assert.equal(await frames(), 0);
  }
  check('Each exercise opens its own GIF, annotated keyframes, matching coaching cues and manual positions');
  await open('wall-push-up');
  await page.locator('.exercise-variants [data-id="knee-push-up"]').click();
  await page.locator('video[poster$="knee-push-up.webp"]').waitFor();
  await page.locator('.exercise-variants [data-id="push-up"]').click();
  await page.locator('video[poster$="/push-up.webp"]').waitFor();
  await close();
  await page.locator('.exercise-card [data-id="wall-push-up"]:focus').waitFor();
  check('Switching wall, knee and floor push-ups returns focus to the original catalog entry');
  await page.setViewportSize({width:390, height:844});
  await page.route('**/exercise-media/reverse-lunge.mp4', route => route.abort());
  await open('reverse-lunge');
  const playerError = await page.locator('.exercise-detail video').evaluate(player => player.play().then(() => false, () => true));
  assert.ok(playerError, 'The fixture simulates an unavailable MP4');
  await openExerciseGIF(page, 'reverse-lunge');
  await page.locator('[data-exercise-video]').click();
  await manual();
  await page.getByRole('button', {name:'Следующее положение', exact:true}).click();
  await close();
  await page.unroute('**/exercise-media/reverse-lunge.mp4');
  check('GIF and manual positions remain usable after a video load failure');
  await page.route('**/exercise-media/step-up-focus-2-detail.webp', route => route.abort());
  await open('step-up');
  const detail = page.locator('.exercise-detail');
  await detail.locator('[data-exercise-focus]').click();
  await detail.locator('[data-checkpoint="1"]').click();
  await detail.locator('[data-checkpoint-zoom]').click();
  const fallback = detail.locator('img[src$="/step-up-focus-2.webp"]');
  await fallback.waitFor();
  await fallback.evaluate(img => img.decode());
  assert.equal(await detail.locator('[data-checkpoint-zoom]').getAttribute('aria-pressed'), 'false');
  assert.equal(await detail.locator('[data-checkpoint-cue]').innerText(), EXERCISES.find(item => item.id === 'step-up').checkpoints[1].cue);
  await detail.locator('[data-exercise-video]').click();
  await detail.locator('video').waitFor();
  await close();
  await page.unroute('**/exercise-media/step-up-focus-2-detail.webp');
  check('A failed close-up restores the same annotated overview and keeps the selected cue');
  await page.setViewportSize({width:1440, height:1000});

  await open('squat');
  await manual();
  for (const theme of ['dark', 'light']) {
    await page.emulateMedia({colorScheme:theme});
    await page.locator('html[data-theme=' + theme + ']').waitFor();
    const ratios = await page.locator('.exercise-detail .exercise-tags li, [data-demo-phase], .exercise-demo-note, [data-demo-motion-note]').evaluateAll(elements => {
      const rgb = color => color.match(/[\d.]+/g).slice(0, 3).map(Number);
      const luminance = color => rgb(color).map(channel => { const value = channel / 255; return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
      return elements.map(element => {
        let ancestor = element, background = 'rgba(0, 0, 0, 0)';
        while (ancestor && background === 'rgba(0, 0, 0, 0)') { background = getComputedStyle(ancestor).backgroundColor; ancestor = ancestor.parentElement; }
        const foreground = luminance(getComputedStyle(element).color), surface = luminance(background);
        return { text: element.textContent, ratio: (Math.max(foreground, surface) + 0.05) / (Math.min(foreground, surface) + 0.05) };
      });
    });
    for (const item of ratios) assert.ok(item.ratio >= 4.5, `${theme} contrast ${item.ratio}: ${item.text}`);
    await page.locator('dialog').screenshot({ path: resolve(output, `detail-${theme}.png`) });
  }
  await close();
  check('Technique labels and controls retain readable text in light and dark themes');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Ещё, все разделы', exact: true }).click();
  await page.locator('.section-menu a[data-route=exercises]').click();
  assert.equal(await page.locator('dialog').isVisible(), false);
  await page.getByRole('button', { name: 'Настройки и данные', exact: true }).click();
  await page.locator('[data-action=exercise-library]').click();
  assert.equal(await page.locator('dialog').isVisible(), false);
  assert.equal(new URL(page.url()).hash, '#exercises');
  check('Mobile More and settings both open the catalog and close their dialogs');

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open('squat');
  await manual();
  assert.equal(await frames(), 0, 'no autoplay');
  await page.getByRole('button', { name: 'Запустить демонстрацию', exact: true }).click();
  await page.waitForFunction(() => Number(document.querySelector('[data-demo-range]').value) > 5);
  await page.getByRole('button', { name: 'Приостановить демонстрацию', exact: true }).click();
  const paused = await page.locator('[data-demo-range]').inputValue();
  await page.waitForTimeout(180);
  assert.equal(await page.locator('[data-demo-range]').inputValue(), paused);
  assert.equal(await frames(), 0);
  await page.getByRole('button', { name: 'Запустить демонстрацию', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  // Native close dispatch is queued after the open attribute is removed.
  await page.waitForFunction(() => window.exerciseQAActiveFrames() === 0);
  assert.equal(await frames(), 0);
  await open('squat');
  await manual();
  await page.getByRole('button', { name: 'Запустить демонстрацию', exact: true }).click();
  // Exercise shared modal ownership when another app action replaces content.
  await page.evaluate(() => document.querySelector('[data-action=settings]').click());
  await page.locator('.data-usage').waitFor();
  assert.equal(await frames(), 0);
  await close();
  await open('reverse-lunge');
  await manual();
  await page.getByRole('button', { name: 'Запустить демонстрацию', exact: true }).click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => document.querySelector('[data-demo-action=play]').disabled);
  assert.equal(await frames(), 0);
  await close();
  check('Explicit play/pause works; Escape, modal replacement and reduced-motion changes cancel animation frames');

  assert.deepEqual(await snapshot(), baseline);
  assert.deepEqual(writes, []);
  assert.deepEqual(externalMedia, []);
  assert.deepEqual(errors, []);
  check('Browsing never mutates the diary, requests external media or raises browser errors');

  const sheet = await context.newPage();
  const demoCSS = await readFile(new URL('../frontend/static/exercise-demo.css', import.meta.url), 'utf8');
  await sheet.setViewportSize({ width: 1440, height: 1100 });
  for (let offset = 0; offset < illustrations.length; offset += 6) {
    const items = illustrations.slice(offset, offset + 6);
    await sheet.setContent(`<html lang="ru"><meta charset="utf-8"><style>:root{--green:#416653;--green-soft:#e7eee5;--ink:#252b29;--muted:#727770;--line:#e3e5dc}body{font:14px sans-serif;background:#f6f5f0;padding:20px}.sheet{display:grid;grid-template-columns:repeat(2,1fr);gap:20px}.item{background:#fffefa;padding:12px;border:1px solid #ddd;border-radius:12px}.poses{display:flex}.poses svg{width:100%;min-width:0;max-height:210px}h2{font-size:17px}${demoCSS}</style><div class="sheet">${items.map(item => `<section class="item"><h2>${item.name}</h2><div class="poses">${item.poses.join('')}</div></section>`).join('')}</div></html>`);
    await sheet.screenshot({ path: resolve(output, `movement-sheet-${1 + offset / 6}.png`), fullPage: true });
  }
  await sheet.close();
  await writeFile(resolve(output, 'result.json'), JSON.stringify({ passed: true, checks, browserErrors: errors, diaryWrites: writes, externalMedia }, null, 2) + '\n');
} catch (error) {
  await page.screenshot({ path: resolve(output, 'failure.png'), fullPage: true }).catch(() => {});
  await writeFile(resolve(output, 'result.json'), JSON.stringify({ passed: false, checks, error: String(error), browserErrors: errors }, null, 2) + '\n');
  throw error;
} finally { await context.close(); await browser.close(); }
