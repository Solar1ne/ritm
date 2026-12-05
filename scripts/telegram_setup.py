#!/usr/bin/env python3
"""Configure only the bot's public product metadata; never sends messages."""
import argparse
import json
import os
from pathlib import Path
import secrets
import sys
import time
import urllib.error
import urllib.parse
import urllib.request


DISPLAY_NAME = 'Ритм — тренировки с друзьями'
DESCRIPTION = ('Соберите план тренировок, ведите дневник и обсуждайте нагрузку с AI-помощником. '
               'На карте можно выбрать зал, пригласить друга и договориться о встрече. '
               'Для входа нажмите «Мой ритм».')
SHORT_DESCRIPTION = 'Тренировки, дневник и AI-помощник. Выберите зал на карте и пригласите друга на тренировку.'
AVATAR = Path(__file__).resolve().parents[1] / 'deploy' / 'telegram' / 'avatar.jpg'


def mini_url(origin):
    parsed = urllib.parse.urlsplit(origin)
    if (parsed.scheme != 'https' or not parsed.hostname or parsed.username or
            parsed.password or parsed.path not in ('', '/') or parsed.query or parsed.fragment):
        raise ValueError('PUBLIC_URL must be an HTTPS origin')
    return origin.rstrip('/') + '/mini'


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class BotAPI:
    def __init__(self, token):
        if not token or any(char in token for char in '/?#\r\n '):
            raise ValueError('invalid TELEGRAM_BOT_TOKEN')
        self._token = token
        self._opener = urllib.request.build_opener(NoRedirect)

    def call(self, method, payload=None):
        return self._send(method, json.dumps(payload or {}).encode(), 'application/json')

    def set_profile_photo(self, jpeg):
        boundary = 'ritm-' + secrets.token_hex(18)
        parts = [
            ('--' + boundary).encode(),
            b'Content-Disposition: form-data; name="photo"', b'',
            b'{"type":"static","photo":"attach://avatar"}',
            ('--' + boundary).encode(),
            b'Content-Disposition: form-data; name="avatar"; filename="ritm.jpg"',
            b'Content-Type: image/jpeg', b'', jpeg, ('--' + boundary + '--').encode(), b'',
        ]
        return self._send('setMyProfilePhoto', b'\r\n'.join(parts),
                          'multipart/form-data; boundary=' + boundary)

    def _send(self, method, body, content_type):
        request = urllib.request.Request(
            'https://api.telegram.org/bot' + self._token + '/' + method,
            data=body, headers={'Content-Type': content_type}, method='POST')
        try:
            with self._opener.open(request, timeout=15) as response:
                raw = response.read(1024 * 1024 + 1)
            if len(raw) > 1024 * 1024:
                raise ValueError('Telegram response exceeds limit')
            result = json.loads(raw)
            if not result.get('ok'):
                raise ValueError('Telegram API rejected request')
            return result['result']
        except (urllib.error.URLError, OSError, ValueError, KeyError):
            # urllib errors include the credential-bearing URL. Never expose them.
            raise RuntimeError('Telegram API request failed') from None


def configure(api, origin, apply=False, avatar=False):
    mini = mini_url(origin)
    if avatar and not apply:
        raise ValueError('--avatar requires --apply')
    jpeg = AVATAR.read_bytes() if avatar else None
    me = api.call('getMe')
    if not me.get('is_bot') or not me.get('username'):
        raise ValueError('Telegram bot identity is invalid')
    hook = api.call('getWebhookInfo')
    if apply:
        api.call('setMyCommands', {'commands': [
            {'command': 'start', 'description': 'Открыть Ритм'},
            {'command': 'help', 'description': 'Как пользоваться'},
            {'command': 'privacy', 'description': 'О данных и приватности'}]})
        api.call('setChatMenuButton', {'menu_button': {
            'type': 'web_app', 'text': 'Мой ритм', 'web_app': {'url': mini}}})
        for language in ('', 'ru'):
            api.call('setMyName', {'language_code': language, 'name': DISPLAY_NAME})
            api.call('setMyDescription', {'language_code': language, 'description': DESCRIPTION})
            api.call('setMyShortDescription', {'language_code': language, 'short_description': SHORT_DESCRIPTION})
        if jpeg is not None:
            api.set_profile_photo(jpeg)
    # Public metadata can become visible slightly after the successful write.
    # Recheck reads only: never repeat the mutations or consume bot updates.
    verified = False
    for attempt in range(4 if apply else 1):
        if attempt:
            time.sleep(0.5 * attempt)
        menu = api.call('getChatMenuButton')
        commands = api.call('getMyCommands')
        verified = (menu.get('type') == 'web_app' and menu.get('web_app', {}).get('url') == mini
                    and {c.get('command') for c in commands} == {'start', 'help', 'privacy'})
        if verified:
            break
    return {'username': me['username'], 'mini_url': mini, 'configured': verified,
            'webhook_present': bool(hook.get('url'))}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--check', action='store_true')
    mode.add_argument('--apply', action='store_true')
    parser.add_argument('--avatar', action='store_true', help='upload the project avatar with --apply')
    args = parser.parse_args()
    try:
        # Validate the public origin before any network call.
        origin = os.environ.get('PUBLIC_URL', '')
        mini_url(origin)
        result = configure(BotAPI(os.environ.get('TELEGRAM_BOT_TOKEN', '')), origin, args.apply, args.avatar)
        print(json.dumps(result, ensure_ascii=False))
        return 0 if result['configured'] else 1
    except (ValueError, RuntimeError, OSError) as error:
        print(str(error), file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
