import assert from 'node:assert/strict';

// Check the actual annotated artwork and its coaching text together. A working
// image request alone would miss a caption left over from the previous pose.
export async function inspectCheckpoints(page, exercise, comparisonScreenshot) {
  const detail = page.locator('.exercise-detail');
  await detail.locator('[data-exercise-focus]').click();
  const frames = detail.locator('[data-checkpoint]');
  assert.equal(await frames.count(), exercise.checkpoints.length);
  const image = detail.locator('img[data-checkpoint-image]');
  const zoom = detail.locator('[data-checkpoint-zoom]');
  assert.equal(await zoom.getAttribute('aria-pressed'), 'false');
  async function checkImage(index, suffix) {
    await image.evaluate(img => img.decode());
    const actual = await image.evaluate(img => ({
      path: new URL(img.currentSrc).pathname, width: img.naturalWidth, height: img.naturalHeight,
    }));
    assert.deepEqual(actual, {path: `/exercise-media/${exercise.id}-focus-${index + 1}${suffix}.webp`, width:640, height:384});
  }
  for (const [index, point] of exercise.checkpoints.entries()) {
    const button = detail.locator(`[data-checkpoint="${index}"]`);
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    assert.equal(await frames.evaluateAll(items => items.filter(item => item.getAttribute('aria-pressed') === 'true').length), 1);
    assert.equal(await detail.locator('[data-checkpoint-cue]').innerText(), point.cue);
    await checkImage(index, '');
    assert.equal(await detail.locator('video').evaluate(player => player.paused), true);
    assert.equal(await detail.locator('img[src$=".gif"]').count(), 0);
  }
  await zoom.click();
  for (const index of exercise.checkpoints.keys()) {
    await detail.locator(`[data-checkpoint="${index}"]`).click();
    assert.equal(await zoom.getAttribute('aria-pressed'), 'true');
    await checkImage(index, '-detail');
  }
  await zoom.click();
  await checkImage(exercise.checkpoints.length - 1, '');
  const comparison = detail.locator('.exercise-comparison');
  await comparison.locator('summary').click();
  const framesTogether = comparison.locator('[data-compare-frame]');
  await framesTogether.first().waitFor();
  assert.equal(await framesTogether.count(), exercise.checkpoints.length);
  assert.deepEqual(await comparison.locator('figcaption').allInnerTexts(), exercise.checkpoints.map(point => point.cue));
  await comparison.locator('img').evaluateAll(imgs => Promise.all(imgs.map(img => img.decode())));
  assert.equal(await comparison.evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
  if (comparisonScreenshot) await detail.locator('.exercise-player').screenshot({path:comparisonScreenshot});
  await framesTogether.first().click();
  assert.equal(await comparison.getAttribute('open'), null);
  assert.equal(await zoom.getAttribute('aria-pressed'), 'true');
  assert.equal(await detail.locator('[data-checkpoint="0"]').evaluate(el => el === document.activeElement), true);
  await checkImage(0, '-detail');
  await zoom.click();
}

export async function checkInlinePlayback(page, id) {
  const video = page.locator('.exercise-detail video');
  await video.waitFor();
  const initial = await video.evaluate(player => ({
    poster: new URL(player.poster).pathname, controls: player.controls, inline: player.playsInline,
    paused: player.paused, autoplay: player.autoplay, preload: player.preload, time: player.currentTime,
  }));
  assert.deepEqual(initial, {
    poster: `/exercise-media/${id}.webp`, controls: true, inline: true, paused: true,
    autoplay: false, preload: 'none', time: 0,
  });
  const speed = page.getByRole('button', {name:'Медленнее ×0,5'});
  await speed.click();
  await page.waitForFunction(() => document.querySelector('[data-exercise-slow]').getAttribute('aria-pressed') === 'true');
  assert.equal(await video.evaluate(player => player.playbackRate === 0.5 && player.paused), true);
  await speed.click();
  await page.waitForFunction(() => document.querySelector('[data-exercise-slow]').getAttribute('aria-pressed') === 'false');
  await video.evaluate(player => player.play());
  await page.waitForFunction(() => document.querySelector('.exercise-detail video').currentTime > 0.15);
  const playback = await video.evaluate(player => {
    player.pause();
    return { src: player.currentSrc, time: player.currentTime, duration: player.duration,
      width: player.videoWidth, height: player.videoHeight };
  });
  assert.equal(playback.src, new URL(`/exercise-media/${id}.mp4`, page.url()).href);
  assert.ok(playback.duration > 1 && playback.width > 0 && playback.height > 0);
  await page.waitForTimeout(200);
  assert.equal(await video.evaluate(player => player.currentTime), playback.time, 'Pause holds the current frame');
  const sought = await video.evaluate(player => new Promise(resolve => {
    player.addEventListener('seeked', () => resolve(player.currentTime), {once:true});
    player.currentTime = player.duration / 2;
  }));
  assert.ok(Math.abs(sought - playback.duration / 2) < 0.1, 'The middle of the exercise can be inspected');
}

export async function openExerciseGIF(page, id) {
  const detail = page.locator('.exercise-detail');
  const path = `/exercise-media/${id}.gif`;
  const link = detail.locator(`a[href="${path}"]`).first();
  await link.click();
  const gif = detail.locator(`img[src$="${path}"]`);
  await gif.waitFor();
  await gif.evaluate(img => img.decode());
  assert.ok(await gif.evaluate(img => img.naturalWidth > 0 && img.naturalHeight > 0));
  assert.equal(await page.locator('.exercise-detail video:visible').count(), 0);
}

// Decode each exact file the exercise card links to in the same browser used for playback.
export async function checkAnimatedGIF(page, id) {
  const info = await page.evaluate(async exercise => {
    const response = await fetch(`/exercise-media/${exercise}.gif`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const decoder = new ImageDecoder({data:bytes, type:'image/gif'});
    try {
      await decoder.completed;
      await decoder.tracks.ready;
      const track = decoder.tracks.selectedTrack;
      const { image } = await decoder.decode({frameIndex:Math.floor(track.frameCount / 2)});
      try {
        return { status:response.status, type:response.headers.get('Content-Type').split(';')[0],
          header:String.fromCharCode(...bytes.slice(0, 6)), width:image.displayWidth, height:image.displayHeight,
          frames:track.frameCount, loops:track.repetitionCount === Infinity };
      } finally { image.close(); }
    } finally { decoder.close(); }
  }, id);
  assert.equal(info.status, 200);
  assert.equal(info.type, 'image/gif');
  assert.equal(info.header, 'GIF89a');
  assert.ok(info.width > 0 && info.height > 0 && info.frames > 1 && info.loops, `Looping GIF for ${id}`);
}
