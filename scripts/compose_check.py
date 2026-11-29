#!/usr/bin/env python3
"""Exercise the production Compose stack on a local engine with an isolated diary."""
import argparse
from contextlib import contextmanager
from http.cookiejar import CookieJar
import json
import os
from pathlib import Path
import secrets
import signal
import socket
import ssl
import subprocess
import tempfile
import time
from urllib.request import build_opener, HTTPSHandler, HTTPCookieProcessor, ProxyHandler, Request

from qa import ROOT


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def docker_env(fixture):
    # Read only local client metadata before building a new, credential-free CLI config.
    client = {k: os.environ[k] for k in ('PATH', 'HOME', 'DOCKER_CONFIG', 'DOCKER_CONTEXT', 'DOCKER_HOST') if k in os.environ}
    if client.get('DOCKER_CONTEXT') or not client.get('DOCKER_HOST'):
        endpoint = subprocess.check_output(['docker', 'context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'],
                                           env=client, text=True, timeout=15).strip()
    else:
        endpoint = client['DOCKER_HOST']
    require(endpoint.startswith('unix:///'), 'Compose check requires a local Docker Unix socket')
    plugins = subprocess.check_output(['docker', 'info', '--format', '{{json .ClientInfo.Plugins}}'],
                                      env=client, text=True, timeout=20)
    dirs = sorted({str(Path(p['Path']).parent) for p in json.loads(plugins) if p['Name'] in ('buildx', 'compose')})
    config = fixture / 'docker'
    config.mkdir()
    (config / 'config.json').write_text(json.dumps({'cliPluginsExtraDirs': dirs}))
    return {'PATH': client['PATH'], 'HOME': str(fixture), 'DOCKER_HOST': endpoint, 'DOCKER_CONFIG': str(config),
            'COMPOSE_PARALLEL_LIMIT': '1'}


@contextmanager
def stack(fixture):
    env = docker_env(fixture)
    with socket.socket() as probe:
        probe.bind(('127.0.0.1', 0))
        port = probe.getsockname()[1]
    base = f'https://localhost:{port}'
    dotenv = fixture / 'test.env'
    dotenv.write_text(f'RHYTHM_DOMAIN=localhost\nPUBLIC_URL={base}\nPOSTGRES_PASSWORD={secrets.token_hex(24)}\n'
                      f'POSTGRES_ADMIN_PASSWORD={secrets.token_hex(24)}\nSESSION_SECRET={secrets.token_hex(32)}\n')
    dotenv.chmod(0o600)
    override = fixture / 'ports.yml'
    override.write_text(f'services:\n  proxy:\n    ports: !override\n      - "127.0.0.1:{port}:443"\n')
    project = 'ritmcheck' + secrets.token_hex(8)
    prefix = ['docker', 'compose', '--project-name', project, '--env-file', str(dotenv),
              '-f', str(ROOT / 'compose.yaml'), '-f', str(override)]

    def compose(*args, capture=True, timeout=60):
        result = subprocess.run(prefix + list(args), cwd=ROOT, env=env, check=True, stdout=subprocess.PIPE if capture else None,
                                timeout=timeout, text=True)
        return result.stdout.strip() if capture else None

    # A bind conflict makes 'up' fail before testing. 'down' addresses only this project.
    try:
        compose('up', '--build', '-d', '--wait', '--wait-timeout', '90', capture=False, timeout=1200)
        yield compose, base
    finally:
        compose('down', '--volumes', '--remove-orphans', '--rmi', 'local', capture=False, timeout=120)


def verify(compose, base):
    summary = compose('ps', '--all', '--format', 'json')
    rows = json.loads(summary) if summary.startswith('[') else [json.loads(line) for line in summary.splitlines()]
    services = {row['Service']: row for row in rows}
    require(set(services) == {'app', 'db', 'migrate', 'proxy', 'worker'}, 'Unexpected active Compose services')
    require(services['migrate']['State'] == 'exited' and services['migrate']['ExitCode'] == 0, 'Goose did not finish')
    require(services['db']['Health'] == 'healthy' and all(services[k]['State'] == 'running' for k in
                                                          ('app', 'worker', 'proxy', 'db')), 'Unhealthy Compose services')

    def sql(query):
        return compose('exec', '-T', 'db', 'psql', '-XAt', '-U', 'rhythm_owner', '-d', 'rhythm', '-v', 'ON_ERROR_STOP=1', '-c', query)

    versions = sql('SELECT version_id FROM goose_db_version WHERE is_applied AND version_id > 0 ORDER BY version_id').splitlines()
    expected = sorted(p.name.split('_')[0] for p in (ROOT / 'database/migrations').glob('*.sql'))
    require(versions == expected, 'Applied migrations differ from the repository')

    # Caddy creates its private local CA on a fresh project volume, asynchronously after container start.
    deadline = time.monotonic() + 45
    while True:
        try:
            cert = compose('exec', '-T', 'proxy', 'cat', '/data/caddy/pki/authorities/local/root.crt')
            tls = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
            tls.load_verify_locations(cadata=cert)
            http = build_opener(ProxyHandler({}), HTTPSHandler(context=tls), HTTPCookieProcessor(CookieJar()))
            with http.open(base + '/api/health', timeout=4) as response:
                health = json.load(response)
            break
        except (subprocess.CalledProcessError, OSError):
            if time.monotonic() >= deadline:
                raise
            time.sleep(0.5)
    require(health['status'] == 'ok' and health['storage'] == 'postgresql' and not health['telegramConfigured'],
            'API health does not describe the isolated PostgreSQL instance')
    with http.open(base, timeout=5) as response:
        require(response.status == 200 and '<html' in response.read().decode(), 'Frontend not served over HTTPS')

    binding = ''

    def api(path, body=None, status=200):
        headers = {'X-Rhythm-Session': binding} if binding else {}
        if body is not None:
            headers.update({'Content-Type': 'application/json', 'Origin': base})
        req = Request(base + path, data=None if body is None else json.dumps(body).encode(), headers=headers)
        with http.open(req, timeout=8) as response:
            require(response.status == status, f'{path}: unexpected HTTP status {response.status}')
            return json.load(response)

    state = api('/api/state')
    binding = state['sessionBinding']
    profile = api('/api/profile', {'revision': state['revision'], 'profile': {
        'name': 'Compose', 'goal': 'tone', 'experience': 'beginner', 'days': [0, 2, 4], 'minutes': 30}})
    upload = {'format': 'csv', 'completePlanned': False, 'content': f"id,date,kind,minutes\nwalk-1,{profile['today']},walking,24\n"}
    preview = api('/api/import/preview', upload)
    require(len(preview['workouts']) == 1, 'Expected one workout in import preview')
    command = dict(upload, revision=preview['revision'], requestId='compose-smoke')
    job = api('/api/import', command, 202)
    deadline = time.monotonic() + 30
    while True:
        receipt = api('/api/import/jobs/' + job['jobId'])
        if receipt['status'] in ('done', 'failed') or time.monotonic() >= deadline:
            break
        time.sleep(0.2)
    require((receipt['status'], receipt['imported'], receipt['processCount']) == ('done', 1, 1), 'Worker did not apply one import')
    require(api('/api/import', command, 202)['jobId'] == job['jobId'], 'Retry returned a different job')
    require(len(api('/api/state')['workouts']) == 1, 'Unexpected number of saved workouts')
    counts = sql('SELECT count(*), count(o.published_at), sum(j.process_count) FROM rhythm_import_outbox o '
                 'JOIN rhythm_workout_import_jobs j ON j.job_id = o.job_id')
    require(counts == '1|1|1', 'Outbox publication or job application was duplicated')
    return {'status': 'passed', 'storage': health['storage'], 'services': {k: v['State'] for k, v in services.items()},
            'migrations': versions, 'https': 'verified', 'importHTTP': 202, 'workerStatus': receipt['status'],
            'imported': receipt['imported'], 'processCount': receipt['processCount'], 'publishedEvents': 1, 'idempotentReplay': True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--result', type=Path, help='New JSON report file')
    args = parser.parse_args()
    if args.result and args.result.exists():
        parser.error('--result must be a new file')

    def interrupted(_number, _frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupted)
    with tempfile.TemporaryDirectory(prefix='ritm-compose-') as tmp, stack(Path(tmp)) as (compose, base):
        result = verify(compose, base)
    payload = json.dumps(result, indent=2, sort_keys=True) + '\n'
    if args.result:
        with args.result.open('x') as target:
            target.write(payload)
    print(payload, end='')


if __name__ == '__main__':
    main()
