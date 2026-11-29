import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHabits } from '../static/habits.js';

const sample = { id:'walk', startDate:'2026-11-09', weeklyTarget:3, archived:false, name:'<Прогулка>', dates:['2026-11-15','2026-11-16','2026-11-18'] };
function harness(habits = [sample]) {
  const state = { habits, profile:{}, today:'2026-11-18', historyEditableFrom:'2026-08-21', sessionBinding:'first', revision:4 };
  const writes = [], notices = [];
  let dialog = '';
  const controller = createHabits({ getState:() => state, openDialog:html => {dialog=html;}, dialogHeader:() => '', isBusy:() => false, render() {}, toast:text => notices.push(text), mutate:async (...args) => { writes.push(args); return false; } });
  return {controller, state, writes, notices, dialog:() => dialog};
}

test('only observed days count; calendar marks means completed, disables future and escapes names', () => {
  const h=harness();
  const html=h.controller.view();
  assert.match(html, /2 из 3/);
  assert.match(html, /&lt;Прогулка&gt;/);
  assert.doesNotMatch(html, /<Прогулка>/);
  assert.match(html, /data-date="2026-11-18" data-done="false"[^>]+aria-current="date"/);
  assert.match(html, /data-date="2026-11-19"[^>]+disabled/);
});
test('an empty account, including legacy state, has a working create entry point', () => {
  const h=harness([]); delete h.state.habits;
  assert.match(h.controller.view(), /data-action="habit-add"/);
  assert.doesNotMatch(h.controller.view(), /habit-day"/);
});
test('editing cannot replace check-ins and a retained dialog cannot write after account switch', async () => {
  const h=harness();
  await h.controller.handleClick('habit-edit',{dataset:{id:'walk'}});
  assert.match(h.dialog(), /habit-form/);
  await h.controller.handleClick('habit-archive',{dataset:{id:'walk'}});
  assert.deepEqual(h.writes[0].slice(0,3), ['/api/habits',{ revision:4, habit:{id:'walk',startDate:'2026-11-09',name:'<Прогулка>',weeklyTarget:3,archived:true} },'POST']);
  h.state.sessionBinding='switched';
  await h.controller.handleClick('habit-archive',{dataset:{id:'walk'}});
  assert.equal(h.writes.length,1);
  assert.match(h.notices.at(-1),/обновились/);
});
test('check-in sends the desired state and requires an active habit and an editable date', async () => {
  const h=harness();
  const click=date=>h.controller.handleClick('habit-check',{dataset:{id:'walk',date,done:'false'}});
  await click('2026-11-18'); await click('2026-11-19'); await click('2026-11-01');
  h.state.habits=[{...sample,archived:true}]; await click('2026-11-18');
  assert.equal(h.writes.length,1);
  assert.deepEqual(h.writes[0].slice(0,3),['/api/habits/check',{revision:4,id:'walk',date:'2026-11-18',done:false},'POST']);
});
test('hard delete requires a separate confirmation bound to the reviewed revision', async () => {
  const h=harness(), button={dataset:{id:'walk'}};
  await h.controller.handleClick('habit-edit',button);
  await h.controller.handleClick('habit-delete',button);
  assert.match(h.dialog(),/habit-delete-form/);
  assert.equal(h.writes.length,0);
  h.state.revision++;
  await h.controller.handleSubmit({ target:{id:'habit-delete-form'},preventDefault(){} });
  assert.equal(h.writes.length,0);
});
