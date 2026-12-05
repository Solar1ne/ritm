import assert from 'node:assert/strict';
import { visit } from './telegram-navigation-check.mjs';

async function openMeetings(page) {
  const dialog = page.locator('#dialog[open]');
  if (await dialog.isVisible()) {
    await page.evaluate(() => window.qaHost.back());
    await dialog.waitFor({ state: 'hidden' });
  }
  await visit(page, 'overview');
  await page.locator('#main').getByRole('link', { name: 'Мои встречи', exact: true }).click();
  const map = page.locator('#main[data-section=gyms]');
  await map.getByRole('heading', { name: 'Мои встречи', exact: true }).waitFor();
  return map;
}

async function submit(page, type, button) {
  const [response] = await Promise.all([
    page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/social' &&
      reply.request().method() === 'POST' && reply.request().postDataJSON().type === type),
    button.click(),
  ]);
  assert.equal(response.status(), 200, type);
  return response.json();
}

// Both pages are independent Telegram principals on the disposable local server.
export async function checkSignedMeetings(host, guest, reopenGuest, check) {
  const hostMap = await openMeetings(host);
  const guestMap = await openMeetings(guest);
  await submit(host, 'createCode', hostMap.locator('[data-social=code]'));
  const redeem = guestMap.locator('[data-social-form=redeem]');
  await redeem.locator('input').fill(await hostMap.locator('[data-code]').inputValue());
  const paired = await submit(guest, 'redeemCode', redeem.getByRole('button'));
  assert.equal(paired.friends.length, 1);
  assert.equal(paired.friends[0].presence, undefined);
  await hostMap.locator('[data-social=refresh]').click();
  await hostMap.locator('[data-friends] [data-friend-id]').waitFor();
  check('Two signed Telegram users redeem a one-use friendship code with location hidden');

  await hostMap.locator('[data-social=choose]').click();
  await hostMap.locator('[data-venue-id]').first().click();
  const club = host.locator('#dialog');
  const name = await club.locator('#dialog-title').innerText();
  await club.locator('[data-action=gym-meet]').click();
  const form = hostMap.locator('[data-social-form=invite]');
  await form.getByRole('button', { name: 'Через час' }).click();
  const sent = await submit(host, 'invite', form.getByRole('button', { name: 'Пригласить на тренировку' }));
  assert.equal(sent.invitations.length, 1);
  const invitation = sent.invitations[0];
  const row = '[data-meeting-id="' + invitation.id + '"]';
  await guestMap.locator('[data-social=refresh]').click();
  const incoming = guestMap.locator('[data-meeting-group=reply]').locator(row);
  assert.equal(Date.parse(await incoming.locator('time').getAttribute('datetime')), Date.parse(invitation.startsAt));
  await incoming.getByRole('button', { name: 'О зале и маршрут' }).click();
  await incoming.getByRole('link', { name: /Маршрут в Google Maps/ }).waitFor();
  await submit(guest, 'acceptInvite', incoming.getByRole('button', { name: 'Принять', exact: true }));
  await hostMap.locator('[data-social=refresh]').click();
  const confirmed = hostMap.locator('[data-meeting-group=upcoming]').locator(row);
  await confirmed.getByText('Встреча подтверждена').waitFor();
  assert.ok((await confirmed.innerText()).includes(name));
  check('A signed Telegram invitation is accepted for the same catalog gym and start time in both diaries');

  const fresh = await reopenGuest();
  try {
    assert.equal(fresh.response.status(), 200);
    const freshMap = fresh.page.locator('#main[data-section=gyms]');
    const remembered = freshMap.locator('[data-meeting-group=upcoming]').locator(row);
    await remembered.getByText('Встреча подтверждена').waitFor();
    assert.equal(Date.parse(await remembered.locator('time').getAttribute('datetime')), Date.parse(invitation.startsAt));
    await submit(host, 'cancelInvite', confirmed.locator('[data-social=cancelInvite]'));
    await freshMap.locator('[data-social=refresh]').click();
    await remembered.waitFor({ state: 'detached' });
    assert.equal(await freshMap.locator('[data-meeting-group=history]').locator(row).count(), 1);
    check('A new signed Telegram launch reopens the accepted meeting and sees it in history after the host cancels');
  } finally { await fresh.ctx.close(); }
}
