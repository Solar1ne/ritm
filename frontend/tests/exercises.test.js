import test from 'node:test';
import assert from 'node:assert/strict';
import { createExerciseLibrary, exerciseDetailView, filterExercises } from '../static/exercises.js';
import { EXERCISES, MUSCLE_GROUPS, EQUIPMENT } from '../static/exercises-data.js';
import { escapeHTML } from '../static/format.js';

const fixture = [
  { id: 'a', name: 'Подъём', aliases: ['Calf raise', 'На носки'], muscles: ['legs'], equipment: ['wall'] },
  { id: 'b', name: 'Приседание', aliases: ['Squat'], muscles: ['legs', 'glutes'], equipment: ['none'] },
  { id: 'c', name: 'Тяга', aliases: ['Row'], muscles: ['back', 'arms'], equipment: ['dumbbells'] },
];

test('exercise search normalizes Russian ё, case and whitespace and searches aliases literally', () => {
  assert.deepEqual(filterExercises(fixture, { query: '  ПОДЪЕМ  ' }).map(item => item.id), ['a']);
  assert.deepEqual(filterExercises(fixture, { query: 'CALF' }).map(item => item.id), ['a']);
  assert.deepEqual(filterExercises(fixture, { query: 'носКи' }).map(item => item.id), ['a']);
  for (const query of ['[', '.*', '(', '<img>']) assert.deepEqual(filterExercises(fixture, { query }), []);
});

test('muscle, equipment and text filters intersect without mutating their inputs', () => {
  const before = structuredClone(fixture), filters = Object.freeze({ query: 'squat', muscle: 'glutes', equipment: 'none' });
  assert.deepEqual(filterExercises(fixture, filters).map(item => item.id), ['b']);
  assert.deepEqual(filterExercises(fixture, { muscle: 'legs', equipment: 'dumbbells' }), []);
  assert.deepEqual(filterExercises(fixture, { muscle: 'unknown' }), []);
  assert.deepEqual(filterExercises(fixture, {}), fixture);
  assert.deepEqual(fixture, before);
});

test('gym selection, equipment and common Russian and English names intersect', () => {
  const gym = filterExercises(EXERCISES, { scope: 'gym' });
  assert.equal(gym.length, 7);
  assert.ok(gym.every(item => item.equipment.includes('barbell') || item.equipment.includes('cable')));
  for (const query of ['армейский жим', 'жим штанги над головой', 'OHP']) {
    assert.deepEqual(filterExercises(EXERCISES, { scope: 'gym', equipment: 'barbell', query }).map(item => item.id), ['barbell-overhead-press']);
  }
  assert.deepEqual(filterExercises(EXERCISES, { scope: 'gym', equipment: 'cable', query: 'тяга нижнего блока' }).map(item => item.id), ['seated-cable-row']);
  assert.deepEqual(filterExercises(EXERCISES, { scope: 'gym', query: 'планка' }), []);
});

function harness() {
  const dialogs = [], results = { innerHTML: '' }, count = { textContent: '' };
  let focused = '';
  const controls = Object.fromEntries(['exercise-search', 'exercise-muscle', 'exercise-equipment'].map(id => [id, { id, value: '', selectionStart: 3, selectionEnd: 3, focus() { focused = id; }, closest: () => library }]));
  const extras = { dataset: { expanded: 'false' } }, badge = {}, applied = {};
  const elements = { ...controls, 'exercise-results': results, 'exercise-count': count,
    'exercise-filter-options': extras, 'exercise-filter-count': badge, 'exercise-applied': applied };
  const library = { querySelector: selector => elements[selector.slice(1)] ?? null };
  Object.defineProperty(library, 'innerHTML', { set() { assert.fail('filtering must not replace the library controls'); } });
  const controller = createExerciseLibrary({ openDialog: html => dialogs.push(html), dialogHeader: title => `<h2>${escapeHTML(title)}</h2>`, closeDialog() {} });
  return { controller, dialogs, results, count, controls, library, extras, badge, applied, focused: () => focused };
}

test('public catalog exposes labelled search, both filters, live count and all exercise dialogs', () => {
  const { controller } = harness(), html = controller.view();
  assert.match(html, /<h1[^>]*>Упражнения<\/h1>/);
  assert.match(html, /role="search"/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /aria-controls="exercise-results"/);
  assert.equal((html.match(/data-action="exercise-open"/g) || []).length, EXERCISES.length);
  for (const label of [...Object.values(MUSCLE_GROUPS), ...Object.values(EQUIPMENT)]) assert.ok(html.includes(label));
  assert.doesNotMatch(html, /data-action="profile"|<iframe|<video|<form[^>]*action=/);
});

test('typing updates only result nodes and preserves the input value and selection', () => {
  const h = harness(), search = h.controls['exercise-search'];
  search.value = 'zz-no-matches';
  assert.equal(h.controller.handleInput({ target: search }), true);
  assert.equal(h.count.textContent, 'Найдено: 0');
  assert.match(h.results.innerHTML, /Пока ничего не нашлось/);
  assert.equal(h.controls['exercise-search'], search);
  assert.equal(search.value, 'zz-no-matches');
  assert.equal(search.selectionStart, 3);
  assert.equal(search.selectionEnd, 3);
  assert.ok(h.controller.view().includes('value="zz-no-matches"'));
});

test('changing selects combines filters and clear restores visible controls and results', () => {
  const h = harness();
  h.controls['exercise-muscle'].value = 'back';
  h.controls['exercise-equipment'].value = 'dumbbells';
  h.controller.handleChange({ target: h.controls['exercise-muscle'] });
  h.controller.handleChange({ target: h.controls['exercise-equipment'] });
  const expected = filterExercises(EXERCISES, { muscle: 'back', equipment: 'dumbbells' });
  assert.equal(h.count.textContent, `Найдено: ${expected.length}`);
  assert.equal((h.results.innerHTML.match(/data-action="exercise-open"/g) || []).length, expected.length);
  assert.equal(h.controller.handleClick('exercise-clear', { closest: () => h.library }), true);
  assert.equal(h.count.textContent, `Найдено: ${EXERCISES.length}`);
  for (const control of Object.values(h.controls)) assert.equal(control.value, '');
  assert.equal(h.focused(), 'exercise-search');
});

test('detail contains all technique sections and source links without writing diary state', () => {
  const h = harness(), exercise = EXERCISES[0];
  assert.equal(h.controller.handleClick('exercise-open', { dataset: { id: exercise.id } }), true);
  assert.equal(h.dialogs.length, 1);
  const html = h.dialogs[0];
  for (const text of [exercise.name, exercise.summary, exercise.easier, ...exercise.steps, ...exercise.cues, ...exercise.mistakes]) assert.ok(html.includes(escapeHTML(text)));
  assert.match(html, /Как выполнять/);
  assert.match(html, /Частые ошибки/);
  assert.match(html, /Если появляется боль, остановитесь/);
  assert.match(html, /Режим просмотра/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.doesNotMatch(html, /<iframe|data-action="(entry|save|checkin|profile)"/);
  h.controller.disposeDialog();
  h.controller.disposeDialog();
});

test('details escape content and reject executable, insecure, relative and credential source URLs', () => {
  const attack = '<img src=x onerror="alert(1)">';
  const exercise = {
    id: 'unknown', name: attack, muscles: ['legs'], equipment: ['none'], summary: attack,
    steps: [attack], cues: [attack], mistakes: [attack], easier: attack,
    sources: ['javascript:alert(1)', 'data:text/html,evil', '//example.org', 'http://example.org', 'https://user:secret@example.org', 'https://example.org/technique?q="<tag>'].map(url => ({ title: attack, publisher: attack, url })),
  };
  const html = exerciseDetailView(exercise);
  assert.doesNotMatch(html, /<img|onerror="|href="javascript:|href="data:|href="http:|user:secret|<tag>/);
  assert.match(html, /&lt;img/);
  assert.equal((html.match(/target="_blank"/g) || []).length, 1);
  assert.match(html, /href="https:\/\/example.org\/technique/);
});

test('unknown IDs and unrelated events do not open dialogs or consume demo controls', () => {
  const h = harness();
  assert.equal(h.controller.handleClick('exercise-open', { dataset: { id: '__proto__' } }), true);
  assert.equal(h.controller.handleClick('exercise-open', {}), true);
  assert.equal(h.controller.handleClick('play', {}), false);
  assert.equal(h.controller.handleInput({ target: { id: 'other' } }), false);
  assert.equal(h.controller.handleChange({ target: { id: 'other', closest: () => h.library } }), false);
  assert.equal(h.controller.handleSubmit({ target: { id: 'other' } }), false);
  assert.equal(h.dialogs.length, 0);
});

test('search form submit is local and reset forgets filters', () => {
  const h = harness();
  h.controls['exercise-search'].value = '<unsafe>';
  h.controller.handleInput({ target: h.controls['exercise-search'] });
  assert.match(h.controller.view(), /value="&lt;unsafe&gt;"/);
  let prevented = false;
  assert.equal(h.controller.handleSubmit({ target: { id: 'exercise-filter-form' }, preventDefault() { prevented = true; } }), true);
  assert.equal(prevented, true);
  h.controller.reset();
  assert.match(h.controller.view(), /id="exercise-search"[^>]*value=""/);
  assert.match(h.controller.view(), new RegExp(`Найдено: ${EXERCISES.length}`));
});

function mediaHarness() {
  const document = new EventTarget();
  const motion = new EventTarget();
  document.defaultView = { matchMedia: () => motion };
  let current;
  document.querySelector = () => current?.detail;
  const controller = createExerciseLibrary({ dialogHeader: () => '', openDialog(html) {
    const make = () => {
      const node = new EventTarget();
      node.hidden = false;
      node.attributes = {};
      node.dataset = {};
      node.setAttribute = (key, value) => { node.attributes[key] = value; };
      node.focus = () => { document.activeElement = node; };
      return node;
    };
    const [figure, video, gif, link, back, status, positions] = Array.from({ length: 7 }, make);
    document.createElement = make;
    const [focus, panel, shot, title, cue, zoom] = Array.from({length:6}, make);
    const [speed, comparison, grid] = Array.from({length:3}, make);
    speed.parentElement = make();
    const buttons = [...html.matchAll(/data-checkpoint="\d+"/g)].map(make);
    shot.replaceChildren = element => { shot.firstElementChild = element ?? null; };
    const id = html.match(/data-exercise-id="([^"]+)"/)[1];
    video.poster = `/exercise-media/${id}.webp`;
    video.paused = true;
    video.playbackRate = 1;
    video.pause = () => { video.paused = true; };
    gif.src = video.poster; gif.hidden = true;
    link.href = `/exercise-media/${id}.gif`;
    positions.open = false;
    positions.querySelector = () => null; // The phase inspector has its own playback fixtures.
    const nodes = { video, '[data-exercise-gif]': gif, '[data-exercise-gif-link]': link,
      '[data-exercise-video]': back, '[role="status"]': status, '[data-exercise-focus]':focus,
      '[data-checkpoint-shot]': shot, '[data-checkpoint-panel]': panel, '[data-checkpoint-title]': title,
      '[data-checkpoint-cue]': cue, '[data-checkpoint-zoom]': zoom, '[data-exercise-slow]':speed,
      '.exercise-comparison':comparison, '.exercise-comparison-grid':grid };
    figure.querySelector = selector => nodes[selector];
    figure.querySelectorAll = selector => selector === '[data-checkpoint]' ? buttons : [];
    const detail = { ownerDocument: document, querySelector: selector => selector === '.exercise-player' ? figure : positions };
    current = { detail, figure, video, gif, link, back, status, positions, focus, buttons, shot, title, cue, panel, zoom, speed, comparison, grid };
  } });
  function open(id) {
    controller.handleClick('exercise-open', { dataset: { id } });
    return current;
  }
  return { document, motion, controller, open };
}

test('catalog loads only stills and every known detail offers its own GIF, native video and manual phases', () => {
  const library = harness().controller.view();
  for (const exercise of EXERCISES) {
    const path = `/exercise-media/${exercise.id}`;
    assert.ok(library.includes(`src="${path}.webp"`));
    const html = exerciseDetailView(exercise);
    assert.ok(html.includes(`<video src="${path}.mp4" poster="${path}.webp" controls playsinline muted loop preload="none"`));
    assert.ok(html.includes(`href="${path}.gif"`));
    assert.match(html, /<details class="exercise-positions">/);
    assert.doesNotMatch(html, /autoplay|<img[^>]+src="[^"]+\.gif"/);
  }
  assert.doesNotMatch(library, /\.gif|\.mp4|<video/);
});

test('comparison loads only on request and slow motion follows the native video rate without starting playback', () => {
  const prior = globalThis.document, h = mediaHarness();
  globalThis.document = h.document;
  try {
    const f = h.open('reverse-lunge');
    assert.equal(f.grid.innerHTML, undefined);
    f.speed.dispatchEvent(new Event('click'));
    f.video.dispatchEvent(new Event('ratechange'));
    assert.equal(f.video.playbackRate, 0.5);
    assert.equal(f.video.paused, true);
    assert.equal(f.speed.attributes['aria-pressed'], 'true');
    f.speed.dispatchEvent(new Event('click'));
    f.video.dispatchEvent(new Event('ratechange'));
    assert.equal(f.video.playbackRate, 1);
    assert.equal(f.speed.attributes['aria-pressed'], 'false');
    f.focus.dispatchEvent(new Event('click'));
    assert.equal(f.speed.parentElement.hidden, true);
    f.comparison.open = true;
    f.comparison.dispatchEvent(new Event('toggle'));
    assert.equal((f.grid.innerHTML.match(/data-compare-frame=/g) ?? []).length, 3);
    for (const point of EXERCISES.find(exercise => exercise.id === 'reverse-lunge').checkpoints) {
      assert.ok(f.grid.innerHTML.includes(point.cue));
    }
  } finally {
    h.controller.disposeDialog();
    if (prior === undefined) delete globalThis.document;
    else globalThis.document = prior;
  }
});

test('exercise media switches on user request, preserves direct links, and stops on changes of owner or visibility', () => {
  const prior = globalThis.document, h = mediaHarness();
  globalThis.document = h.document;
  try {
    const first = h.open('squat');
    const modified = Object.assign(new Event('click', { cancelable: true }), { metaKey: true });
    first.link.dispatchEvent(modified);
    assert.equal(modified.defaultPrevented, false);
    assert.equal(first.gif.hidden, true);

    first.video.paused = false;
    const openGif = new Event('click', { cancelable: true });
    first.link.dispatchEvent(openGif);
    assert.equal(openGif.defaultPrevented, true);
    assert.equal(first.gif.src, '/exercise-media/squat.gif');
    assert.equal(first.video.hidden && first.video.paused, true);
    assert.equal(first.link.attributes['aria-current'], 'true');

    h.document.hidden = true;
    h.document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(first.gif.src, first.video.poster);
    assert.equal(first.gif.hidden, true);
    assert.equal(first.back.attributes['aria-pressed'], 'true');
    h.document.hidden = false;
    first.video.paused = false;
    first.positions.open = true;
    first.positions.dispatchEvent(new Event('toggle'));
    assert.equal(first.figure.hidden && first.video.paused, true);
    first.positions.open = false;
    first.positions.dispatchEvent(new Event('toggle'));
    assert.equal(first.figure.hidden, false);

    first.link.dispatchEvent(new Event('click'));
    const second = h.open('hip-hinge');
    assert.equal(first.gif.hidden, true);
    first.link.dispatchEvent(new Event('click'));
    assert.equal(first.gif.hidden, true, 'replaced dialog has no event listeners');
    second.link.dispatchEvent(new Event('click'));
    second.gif.dispatchEvent(new Event('error'));
    assert.equal(second.gif.hidden, true);
    assert.match(second.status.textContent, /GIF не загрузилась/);
    second.video.error = { code: 4 };
    second.video.dispatchEvent(new Event('error'));
    assert.match(second.status.textContent, /Видео не загрузилось/);
    second.link.dispatchEvent(new Event('click'));
    second.back.dispatchEvent(new Event('click'));
    assert.equal(second.video.hidden, false);
    second.link.dispatchEvent(new Event('click'));
    h.motion.matches = true;
    h.motion.dispatchEvent(new Event('change'));
    assert.equal(second.gif.hidden, true);
    second.video.paused = false;
    h.controller.reset();
    assert.equal(second.video.paused, true);
    second.link.dispatchEvent(new Event('click'));
    assert.equal(second.gif.hidden, true, 'closed dialog has no event listeners');
  } finally {
    h.controller.disposeDialog();
    if (prior === undefined) delete globalThis.document;
    else globalThis.document = prior;
  }
});

test('mobile filter disclosure preserves selections across render and clears its badge on reset', () => {
  const h = harness(), button = { closest: () => h.library, setAttribute(key, value) { this[key] = value; } };
  assert.equal(h.controller.handleClick('exercise-filters', button), true);
  assert.equal(button['aria-expanded'], 'true');
  assert.equal(h.extras.dataset.expanded, 'true');
  h.controls['exercise-equipment'].value = 'wall';
  h.controller.handleChange({ target:h.controls['exercise-equipment'] });
  assert.equal(h.applied.textContent, EQUIPMENT.wall);
  assert.equal(h.badge.textContent, 1);
  h.controller.handleClick('exercise-filters', button);
  assert.equal(h.extras.dataset.expanded, 'false');
  assert.match(h.controller.view(), /data-expanded="false"/);
  assert.match(h.controller.view(), /value="wall" selected/);
  h.controller.handleClick('exercise-clear', button);
  assert.equal(h.applied.textContent, '');
  assert.equal(h.badge.textContent, '');
});

test('exercise variants link directly to other members of the same family', () => {
  const byID = id => EXERCISES.find(exercise => exercise.id === id);
  const linked = id => [...exerciseDetailView(byID(id)).matchAll(/data-action="exercise-open" data-id="([^"]+)"/g)].map(match => match[1]).sort();
  assert.deepEqual(linked('squat'), ['barbell-back-squat','goblet-squat','sit-to-stand']);
  assert.deepEqual(linked('barbell-overhead-press'), ['shoulder-press']);
  assert.deepEqual(linked('knee-push-up'), ['push-up','wall-push-up']);
  assert.deepEqual(linked('single-leg-bridge'), ['glute-bridge']);
  assert.deepEqual(linked('dead-bug'), []);
});

test('coaching frames are loaded one at a time, keep the selected cue and ignore late errors', () => {
  const prior = globalThis.document, h = mediaHarness();
  globalThis.document = h.document;
  try {
    const squat = EXERCISES.find(item => item.id === 'squat');
    const f = h.open('squat');
    assert.equal(f.shot.firstElementChild, undefined);
    assert.doesNotMatch(exerciseDetailView(squat), /src="[^"]+-focus-\d+\.webp/);
    f.video.paused = false;
    f.focus.dispatchEvent(new Event('click'));
    const first = f.shot.firstElementChild;
    assert.equal(first.src, '/exercise-media/squat-focus-1.webp');
    assert.equal(f.video.paused && f.video.hidden && f.gif.hidden, true);
    assert.equal(f.cue.textContent, squat.checkpoints[0].cue);
    assert.equal(f.focus.attributes['aria-pressed'], 'true');
    f.buttons[1].dispatchEvent(new Event('click'));
    const next = f.shot.firstElementChild;
    assert.equal(next.src, '/exercise-media/squat-focus-2.webp');
    assert.equal(f.buttons[1].attributes['aria-pressed'], 'true');
    assert.equal(f.buttons[0].attributes['aria-pressed'], 'false');
    assert.equal(f.title.textContent, squat.checkpoints[1].title);
    assert.equal(f.cue.textContent, squat.checkpoints[1].cue);
    first.dispatchEvent(new Event('error'));
    assert.equal(f.status.hidden, true);
    h.motion.matches = true;
    h.motion.dispatchEvent(new Event('change'));
    assert.equal(f.shot.firstElementChild, next);
    next.dispatchEvent(new Event('error'));
    assert.match(f.status.textContent, /Кадр не загрузился/);
    f.buttons[1].dispatchEvent(new Event('click'));
    assert.equal(f.status.hidden, true);
    f.link.dispatchEvent(new Event('click'));
    assert.equal(f.panel.hidden, true);
    assert.equal(f.shot.firstElementChild, null);
    f.focus.dispatchEvent(new Event('click'));
    assert.equal(f.gif.src, f.video.poster);
    assert.equal(f.shot.firstElementChild.src, '/exercise-media/squat-focus-2.webp');
    const old = f.shot.firstElementChild;
    const different = h.open('hip-hinge');
    old.dispatchEvent(new Event('error'));
    assert.equal(f.shot.firstElementChild, null);
    f.buttons[0].dispatchEvent(new Event('click'));
    assert.equal(f.shot.firstElementChild, null);
    different.focus.dispatchEvent(new Event('click'));
    assert.equal(different.shot.firstElementChild.src, '/exercise-media/hip-hinge-focus-1.webp');
  } finally {
    h.controller.disposeDialog();
    if (prior === undefined) delete globalThis.document;
    else globalThis.document = prior;
  }
});

test('close-ups follow frame selection, recover to a wide shot and reset with the next exercise', () => {
  const prior = globalThis.document, h = mediaHarness();
  globalThis.document = h.document;
  try {
    const first = h.open('squat');
    first.focus.dispatchEvent(new Event('click'));
    first.zoom.dispatchEvent(new Event('click'));
    const enlarged = first.shot.firstElementChild;
    assert.equal(enlarged.src, '/exercise-media/squat-focus-1-detail.webp');
    assert.equal(first.zoom.textContent, 'Целиком');
    assert.equal(first.zoom.attributes['aria-pressed'], 'true');
    first.buttons[1].dispatchEvent(new Event('click'));
    assert.equal(first.shot.firstElementChild.src, '/exercise-media/squat-focus-2-detail.webp');
    enlarged.dispatchEvent(new Event('error'));
    assert.equal(first.zoom.attributes['aria-pressed'], 'true');
    first.shot.firstElementChild.dispatchEvent(new Event('error'));
    assert.match(first.status.textContent, /Крупный план не загрузился/);
    const wide = first.shot.firstElementChild;
    assert.equal(wide.src, '/exercise-media/squat-focus-2.webp');
    assert.equal(first.zoom.textContent, 'Крупнее');
    wide.dispatchEvent(new Event('error'));
    assert.equal(first.shot.firstElementChild, wide, 'a missing wide shot must not trigger another request');
    assert.match(first.status.textContent, /Кадр не загрузился/);
    first.zoom.dispatchEvent(new Event('click'));
    const second = h.open('hip-hinge');
    second.focus.dispatchEvent(new Event('click'));
    assert.equal(second.shot.firstElementChild.src, '/exercise-media/hip-hinge-focus-1.webp');
    assert.equal(second.zoom.attributes['aria-pressed'], 'false');
  } finally {
    h.controller.disposeDialog();
    if (prior === undefined) delete globalThis.document;
    else globalThis.document = prior;
  }
});
