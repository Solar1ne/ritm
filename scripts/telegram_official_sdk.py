#!/usr/bin/env python3
"""Run verified Telegram SDK bytes in local browser engines against a disposable Go diary."""
import argparse
import json
import os
from pathlib import Path
import secrets
import socket
import tempfile

from qa import Runner, wait_ready


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('sdk', type=Path, help='Local copy of the official telegram-web-app.js?65')
    parser.add_argument('--engine', choices=('chromium', 'webkit'), action='append',
                        help='May be repeated; defaults to both engines')
    parser.add_argument('--evidence-dir', type=Path, help='New directory for screenshots and results')
    args = parser.parse_args()
    sdk = args.sdk.resolve(strict=True)
    if args.evidence_dir:
        evidence = args.evidence_dir.resolve()
        evidence.mkdir(parents=True, exist_ok=False)
    else:
        evidence = Path(tempfile.mkdtemp(prefix='rhythm-official-sdk-'))
    print(f'Evidence: {evidence}', flush=True)
    env = {k: os.environ[k] for k in ('HOME', 'PATH', 'TMPDIR', 'GOMODCACHE', 'PLAYWRIGHT_BROWSERS_PATH') if k in os.environ}
    with tempfile.TemporaryDirectory(prefix='rhythm-official-sdk-server-') as directory:
        fixture = Path(directory)
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', 0))
            port = listener.getsockname()[1]
        origin = f'http://127.0.0.1:{port}'
        config = fixture / 'local.yml'
        config.write_text(f'server:\n  address: "127.0.0.1:{port}"\n  data_dir: {json.dumps(str(fixture / "data"))}\n')
        key = 'qa-only-' + secrets.token_hex(32)
        with Runner(evidence, env) as run:
            binary = str(fixture / 'server')
            run.run('build', ['go', 'build', '-o', binary, './backend/cmd/server'])
            server = run.start('server', [binary], env=dict(env, RHYTHM_CONFIG=str(config), TELEGRAM_BOT_TOKEN=key))
            wait_ready(server, origin, storage='file')
            engines = list(dict.fromkeys(args.engine or ['chromium', 'webkit']))
            run.run('browser', ['node', 'scripts/telegram-official-sdk-check.mjs', *engines], timeout=300,
                    env=dict(env, RHYTHM_URL=origin, RHYTHM_QA_TELEGRAM_SDK=str(sdk),
                             RHYTHM_EVIDENCE_DIR=str(evidence), RHYTHM_QA_TELEGRAM_SIGNING_KEY=key))


if __name__ == '__main__':
    main()
