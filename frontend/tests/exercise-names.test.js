import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { exerciseDemoView, exerciseIllustration } from '../static/exercise-demo.js';
import { EXERCISES } from '../static/exercises-data.js';

const CATALOG_NAMES = {
  'bird-dog': 'Рука и нога на четвереньках',
  'dead-bug': 'Мёртвый жук',
  'hip-hinge': 'Наклон от таза',
  'goblet-squat': 'Присед с гантелью у груди',
  'mountain-climber': 'Скалолаз в медленном темпе',
  'shoulder-press': 'Жим гантели стоя',
};

function schemeName(html) {
  const title = html.match(/<title>([^<]*)<\/title>/);
  const label = html.match(/aria-label="([^"]*): схематичный вид сбоку"/);
  assert.ok(title, 'scheme title');
  assert.ok(label, 'scheme aria-label');
  assert.equal(label[1], title[1]);
  return title[1];
}

test('exercise scheme captions use the catalog name', () => {
  const shared = EXERCISES.filter(exercise => exerciseIllustration(exercise.id).includes('<title>'));
  assert.ok(shared.length > 0);
  for (const exercise of shared) {
    for (const html of [exerciseIllustration(exercise.id), exerciseDemoView(exercise.id)]) {
      assert.equal(schemeName(html), exercise.name, exercise.id);
    }
  }
  for (const [id, name] of Object.entries(CATALOG_NAMES)) {
    assert.equal(schemeName(exerciseIllustration(id)), name, id);
    assert.equal(schemeName(exerciseDemoView(id)), name, id);
  }
});

test('demo sources do not declare their own name', async () => {
  for (const file of ['exercise-demo.js', 'exercise-poses-extended.js', 'exercise-gym.js']) {
    const source = await readFile(new URL(`../static/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\bname\s*:/, file);
  }
});
