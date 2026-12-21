import { escapeHTML as esc, plural } from './format.js';
import { friendInitialHtml } from './gym-map.js';
import { icon } from './icons.js';

export function mountFriendsAtPlace(panel, { canvas, onChange, chooseFriend, inviteFriend }) {
  const title = panel.querySelector('h3');
  const count = panel.querySelector('p');
  const list = panel.querySelector('ul');
  const dismiss = panel.querySelector('[data-close-gym-friends]');
  let placeId;
  let previousRows = '';

  function close(restoreFocus = false, remainingFriend) {
    if (!placeId) return;
    const origin = placeId;
    placeId = undefined;
    previousRows = '';
    panel.hidden = true;
    title.textContent = count.textContent = '';
    list.replaceChildren();
    onChange(undefined);
    if (restoreFocus) {
      const marker = canvas.querySelector(`[data-friend-place-id="${CSS.escape(origin)}"]`)
        || (remainingFriend && canvas.querySelector(`[data-gym-id="${CSS.escape(remainingFriend.id)}"]`));
      (marker || canvas).focus();
    }
  }

  function update(pins) {
    if (!placeId) return;
    const members = pins.filter(pin => pin.kind === 'friend' && pin.placeId === placeId);
    const focused = document.activeElement;
    if (members.length < 2) {
      close(panel.contains(focused), members[0]);
      return;
    }
    title.textContent = members[0].placeName;
    count.textContent = members.length + ' ' + plural(members.length, ['друг', 'друга', 'друзей']) + ' в зале';
    const rows = members.map(member => `<li><button type="button" data-group-friend="${esc(member.id)}">
      ${friendInitialHtml(member.initial) || icon('user')}<span>${esc(member.name)}</span></button>
      <button type="button" data-invite-group-friend="${esc(member.id)}" aria-label="Позвать на тренировку · ${esc(member.name)}">Позвать</button></li>`).join('');
    if (rows === previousRows) return;
    const action = focused?.hasAttribute('data-invite-group-friend') ? 'data-invite-group-friend' : 'data-group-friend';
    const priorId = list.contains(focused) && focused.getAttribute(action);
    previousRows = rows;
    list.innerHTML = rows;
    if (priorId) {
      const samePerson = list.querySelector(`[${action}="${CSS.escape(priorId)}"]`);
      (samePerson || dismiss).focus({ preventScroll: true });
    }
  }

  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && placeId) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  });
  dismiss.addEventListener('click', () => close(true));
  list.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!placeId || !button) return;
    if (button.hasAttribute('data-invite-group-friend')) {
      const opened = inviteFriend(button.dataset.inviteGroupFriend, placeId);
      close(!opened);
      return;
    }
    const id = button.dataset.groupFriend;
    close();
    chooseFriend(id);
  });

  return {
    open(id, pins) {
      if (placeId === id && !panel.hidden) {
        close(true);
        return;
      }
      placeId = id;
      update(pins);
      if (!placeId) return;
      panel.hidden = false;
      onChange(id);
      list.querySelector('button').focus();
    },
    update, close,
  };
}
