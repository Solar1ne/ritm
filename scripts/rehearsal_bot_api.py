"""Loopback-only Bot API fixture for the disposable native deployment rehearsal."""
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import ssl
import sys


class BotAPI(BaseHTTPRequestHandler):
    def log_message(self, *args):
        # The bot token is part of every request path.
        pass

    def do_POST(self):
        api = self.server
        prefix = '/bot' + api.token + '/'
        method = self.path.removeprefix(prefix)
        if not self.path.startswith(prefix) or method not in {'getMe', 'getWebhookInfo', 'getUpdates'}:
            self.send_error(404)
            return
        length = self.headers.get('Content-Length', '0')
        if len(length) > 4 or not length.isdecimal() or int(length) > 4096:
            self.send_error(413)
            return
        self.rfile.read(int(length))
        if method == 'getMe':
            api.sessions += 1
            result = {'username': 'rhythm_fixture_bot'}
        elif method == 'getWebhookInfo':
            result = {'url': ''}
        else:
            result = []
            marker = api.poll_marker.with_suffix('.tmp')
            marker.write_text(str(api.sessions))
            marker.replace(api.poll_marker)
        body = json.dumps({'ok': True, 'result': result}).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def serve(port, cert, key, env_file, marker):
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    token = next(line.removeprefix('TELEGRAM_BOT_TOKEN=') for line in
                 Path(env_file).read_text().splitlines() if line.startswith('TELEGRAM_BOT_TOKEN='))
    if not token.startswith('qa-only-'):
        raise ValueError('Expected a disposable rehearsal credential')
    with HTTPServer(('127.0.0.1', int(port)), BotAPI) as server:
        server.socket = context.wrap_socket(server.socket, server_side=True)
        server.token, server.poll_marker, server.sessions = token, Path(marker), 0
        server.serve_forever()


if __name__ == '__main__':
    serve(*sys.argv[1:])
