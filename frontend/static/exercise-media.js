import { exerciseDemoView, getDemoPhases, mountExerciseDemo } from './exercise-demo.js';
import { escapeHTML } from './format.js';
import { icon } from './icons.js';

function checkpointSelector(points) {
  if (!points.length) return '';
  return `<div class="exercise-checkpoints" data-checkpoint-panel hidden>
    <div class="exercise-checkpoint-list" role="group" aria-label="Выбор ключевого кадра">${points.map((point, index) =>
      `<button type="button" data-checkpoint="${index}" aria-pressed="${index === 0}" aria-label="${escapeHTML(`Кадр ${index + 1}. ${point.title}`)}"><span class="checkpoint-index" aria-hidden="true"><span class="checkpoint-prefix">Кадр </span>${index + 1}</span><span class="checkpoint-name">${escapeHTML(point.title)}</span></button>`).join('')}</div>
    <div class="exercise-checkpoint-note" aria-live="polite" aria-atomic="true"><strong data-checkpoint-title></strong><p data-checkpoint-cue></p></div>
    <details class="exercise-comparison"><summary><span class="comparison-open">Сравнить кадры рядом</span><span class="comparison-close">Вернуться к одному кадру</span></summary><div class="exercise-comparison-grid"></div></details>
  </div>`;
}

function comparisonFrames(exercise) {
  return exercise.checkpoints.map((point, index) => `<figure>
    <button type="button" data-compare-frame="${index}" aria-label="${escapeHTML('Рассмотреть кадр ' + (index + 1) + '. ' + point.title)}">
      <img src="/exercise-media/${exercise.id}-focus-${index + 1}.webp" width="640" height="384" alt="">
      <span>${escapeHTML(point.title)}</span>
    </button>
    <figcaption>${escapeHTML(point.cue)}</figcaption></figure>`).join('');
}

export function exerciseMediaView(exercise) {
  const phases = getDemoPhases(exercise.id);
  if (!phases.length) return exerciseDemoView(exercise.id);
  const points = exercise.checkpoints ?? [];
  const path = `/exercise-media/${exercise.id}`;
  const label = escapeHTML(exercise.name);
  return `<figure class="exercise-player" aria-label="Показ техники">
    <figcaption class="exercise-modes" role="group" aria-label="Режим просмотра">
      <button type="button" data-exercise-video aria-pressed="true">Видео</button>
      ${points.length ? '<button type="button" data-exercise-focus aria-pressed="false">Ключевые кадры</button>' : ''}
      <a data-exercise-gif-link href="${path}.gif" target="_blank" rel="noopener noreferrer" aria-label="Смотреть GIF">GIF</a>
    </figcaption>
    <div class="exercise-player-stage">
      <video src="${path}.mp4" poster="${path}.webp" controls playsinline muted loop preload="none" width="640" height="384"
        aria-label="${label} — показ техники" aria-describedby="exercise-summary" aria-details="exercise-steps"></video>
      <img data-exercise-gif hidden src="${path}.webp" width="640" height="384" alt="${label}. ${escapeHTML(phases.join('. '))}.">
      ${points.length ? '<div class="exercise-checkpoint-shot" data-checkpoint-shot hidden></div><button type="button" class="exercise-frame-zoom" data-checkpoint-zoom hidden aria-pressed="false">Крупнее</button>' : ''}
    </div>
    <div class="exercise-speed"><button type="button" data-exercise-slow aria-pressed="false">Медленнее ×0,5</button></div>
    ${checkpointSelector(points)}
    <p class="exercise-media-status" role="status" hidden></p>
  </figure>
  <details class="exercise-positions"><summary>Разобрать по положениям ${icon('chevron')}</summary>${exerciseDemoView(exercise.id)}</details>`;
}

// Playback, the loaded coaching frame and its listeners belong to this dialog.
export function mountExerciseMedia(detail, exercise) {
  const figure = detail.querySelector('.exercise-player');
  if (!figure) return () => {};
  const video = figure.querySelector('video');
  const gif = figure.querySelector('[data-exercise-gif]');
  const gifLink = figure.querySelector('[data-exercise-gif-link]');
  const videoButton = figure.querySelector('[data-exercise-video]');
  const focusButton = figure.querySelector('[data-exercise-focus]');
  const shot = figure.querySelector('[data-checkpoint-shot]');
  const zoom = figure.querySelector('[data-checkpoint-zoom]');
  const pointPanel = figure.querySelector('[data-checkpoint-panel]');
  const title = figure.querySelector('[data-checkpoint-title]');
  const cue = figure.querySelector('[data-checkpoint-cue]');
  const pointButtons = [...figure.querySelectorAll('[data-checkpoint]')];
  const speed = figure.querySelector('[data-exercise-slow]');
  const comparison = figure.querySelector('.exercise-comparison');
  const grid = figure.querySelector('.exercise-comparison-grid');
  const status = figure.querySelector('[role="status"]');
  const positions = detail.querySelector('.exercise-positions');
  const doc = detail.ownerDocument;
  const preference = doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)');
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const disposeInspector = mountExerciseDemo(positions, exercise.id);
  let mode = 'video';
  let selected = 0;
  let closeup = false;

  function report(message = '') {
    status.hidden = !message;
    status.textContent = message;
  }
  function pauseVideo() {
    if (!video.paused) video.pause();
  }
  function showPoint(index) {
    const point = exercise.checkpoints[index];
    const image = doc.createElement('img');
    image.width = 640;
    image.height = 384;
    image.alt = `${exercise.name}. ${point.title}.`;
    image.dataset.checkpointImage = '';
    image.addEventListener('error', () => {
      if (shot.firstElementChild !== image) return;
      if (closeup) {
        closeup = false;
        showPoint(index);
        report('Крупный план не загрузился. Открыт общий вид.');
        return;
      }
      report('Кадр не загрузился. Выберите его ещё раз или откройте видео.');
    }, { once: true });
    selected = index;
    pointButtons.forEach((button, option) => button.setAttribute('aria-pressed', String(index === option)));
    title.textContent = point.title;
    cue.textContent = point.cue;
    zoom.textContent = closeup ? 'Целиком' : 'Крупнее';
    zoom.setAttribute('aria-pressed', String(closeup));
    report();
    // A new element prevents a previous frame from being shown beside a new cue while loading.
    shot.replaceChildren(image);
    image.src = `/exercise-media/${exercise.id}-focus-${index + 1}${closeup ? '-detail' : ''}.webp`;
  }
  function selectMode(next) {
    if (next !== 'video') pauseVideo();
    if (mode === 'gif' && next !== 'gif') gif.src = video.poster;
    mode = next;
    video.hidden = next !== 'video';
    speed.parentElement.hidden = next !== 'video';
    gif.hidden = next !== 'gif';
    videoButton.setAttribute('aria-pressed', String(next === 'video'));
    focusButton?.setAttribute('aria-pressed', String(next === 'focus'));
    gifLink.setAttribute('aria-current', String(next === 'gif'));
    if (shot) {
      shot.hidden = pointPanel.hidden = zoom.hidden = next !== 'focus';
      if (next !== 'focus') shot.replaceChildren();
    }
    report(next === 'video' && video.error ? 'Видео не загрузилось. Откройте GIF или разберите движение по положениям.' : '');
    if (next === 'focus') showPoint(selected);
    if (next === 'gif' && gif.src !== gifLink.href) gif.src = gifLink.href;
  }
  function pauseMotion() {
    pauseVideo();
    if (mode === 'gif') selectMode('video');
  }

  gifLink.addEventListener('click', event => {
    if (event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    selectMode('gif');
  }, options);
  videoButton.addEventListener('click', () => selectMode('video'), options);
  speed.addEventListener('click', () => {
    video.playbackRate = video.playbackRate === 0.5 ? 1 : 0.5;
  }, options);
  video.addEventListener('ratechange', () => {
    speed.setAttribute('aria-pressed', String(video.playbackRate === 0.5));
  }, options);
  focusButton?.addEventListener('click', () => selectMode('focus'), options);
  zoom?.addEventListener('click', () => {
    closeup = !closeup;
    showPoint(selected);
  }, options);
  pointButtons.forEach((button, index) => button.addEventListener('click', () => showPoint(index), options));
  comparison?.addEventListener('toggle', () => {
    if (comparison.open && !grid.childElementCount) grid.innerHTML = comparisonFrames(exercise);
  }, options);
  grid?.addEventListener('click', event => {
    const frame = event.target.closest('[data-compare-frame]');
    if (!frame) return;
    comparison.open = false;
    const index = Number(frame.dataset.compareFrame);
    closeup = true;
    showPoint(index);
    pointButtons[index].focus();
  }, options);
  video.addEventListener('error', () => { if (mode === 'video') selectMode('video'); }, options);
  gif.addEventListener('error', () => {
    if (mode !== 'gif') return;
    selectMode('video');
    report('GIF не загрузилась. Техника доступна в разборе по положениям.');
  }, options);
  positions.addEventListener('toggle', () => {
    figure.hidden = positions.open;
    if (positions.open) pauseMotion();
  }, options);
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) pauseMotion(); }, options);
  preference?.addEventListener('change', () => { if (preference.matches) pauseMotion(); }, options);
  return () => {
    listeners.abort();
    pauseMotion();
    shot?.replaceChildren();
    disposeInspector();
  };
}
