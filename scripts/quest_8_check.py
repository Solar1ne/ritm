#!/usr/bin/env python3
"""Exercise the real API, outbox relay and worker in an owned PostgreSQL 16 cluster."""
import argparse
import http.cookiejar
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

from qa import Runner, clean_environment, pg16, stop_process, wait_ready


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


class Diary:
    def __init__(self, base):
        self.base = base
        self.client = urllib.request.build_opener(urllib.request.ProxyHandler({}),
                                                  urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        initial = self.get('/api/state')
        self.binding = initial['sessionBinding']
        self.post('/api/profile', {'revision': initial['revision'], 'profile': {
            'name': 'Quest 8 fixture', 'goal': 'tone', 'experience': 'beginner', 'days': [0, 2, 4], 'minutes': 30}})

    def get(self, path):
        request = urllib.request.Request(self.base + path, headers={'X-Rhythm-Session': getattr(self, 'binding', '')})
        with self.client.open(request, timeout=10) as response:
            return json.load(response)

    def post(self, path, body, status=200):
        request = urllib.request.Request(self.base + path, data=json.dumps(body).encode(), headers={
            'Origin': self.base, 'Content-Type': 'application/json', 'X-Rhythm-Session': self.binding})
        with self.client.open(request, timeout=10) as response:
            require(response.status == status, f'{path} returned {response.status}, expected {status}')
            return json.load(response)

    def enqueue(self, scenario):
        state = self.get('/api/state')
        command = {'requestId': str(uuid.uuid4()), 'revision': state['revision'], 'format': 'csv',
                   'content': f"id,date,kind,minutes\nquest8-{scenario},{state['today']},walking,24\n",
                   'completePlanned': False}
        job = self.post('/api/import', command, 202)
        require(self.post('/api/import', command, 202)['jobId'] == job['jobId'],
                'Retry of the enqueue request created a second job')
        return str(uuid.UUID(job['jobId']))


def wait_for(read, expected, description, timeout=10):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if expected(read()):
            return
        time.sleep(0.05)
    raise TimeoutError(description)


class Demonstration:
    def __init__(self, base, runner, binary, sql_command):
        self.diary = Diary(base)
        self.runner = runner
        self.binary = str(binary)
        self.sql_command = sql_command
        self.events = []

    def log(self, phase, **fields):
        record = {'phase': phase, **fields}
        self.events.append(record)
        print(json.dumps(record, ensure_ascii=False), flush=True)

    def sql(self, query):
        result = subprocess.run([*self.sql_command, '-c', query], env=self.runner.env, capture_output=True,
                                text=True, check=True, timeout=10)
        return result.stdout.strip()

    def snapshot(self, job_id):
        # UUIDs are validated on receipt. Neither payload, session binding nor claim token is printed.
        job = self.diary.get('/api/import/jobs/' + job_id)
        published = self.sql(f"SELECT published_at IS NOT NULL FROM rhythm_import_outbox WHERE job_id='{job_id}'")
        require(published in ('f', 't'), 'Missing outbox event')
        require(job['jobId'] == job_id and job['eventId'] == job_id, 'Unstable event or job ID')
        return {k: job[k] for k in ('jobId', 'eventId', 'status', 'attempt', 'processCount', 'imported',
                                     'duplicates', 'workerId', 'errorCode') if k in job} | {'published': published == 't'}

    def launch(self, label, *flags):
        return self.runner.start(label, [self.binary, '--once', '--worker-id=' + label, *flags])

    def finish(self, label, child, code=0):
        require(child.wait(timeout=25) == code, f'{label}: expected exit {code}; see {label}.log')
        messages = []
        for line in (self.runner.evidence / (label + '.log')).read_text().splitlines():
            record = json.loads(line)
            messages.append(record.get('msg'))
            if record.get('job_id') or record.get('event_id'):
                self.log('worker', **{k: record[k] for k in ('msg', 'job_id', 'event_id', 'worker_id',
                                                             'attempt', 'process_count') if k in record})
        return messages

    def once(self, label, *flags, code=0):
        return self.finish(label, self.launch(label, *flags), code)

    def exercise(self, scenario):
        expected = {
            'normal': 'Событие и файл переживают остановленный relay. После публикации воркер применяет импорт один раз.',
            'crash': 'После падения W1 истекает lease. W2 завершает то же задание со второй попытки.',
            'stale': 'После истечения lease W2 сохраняет результат. Запоздавший W1 получает stale_owner.',
            'outbox': 'Сбой до фиксации публикации откатывает выдачу. Повтор relay публикует одно событие.',
        }
        self.log('expected', scenario=scenario, description=expected[scenario])
        before = self.diary.get('/api/state')
        job_id = self.diary.enqueue(scenario)
        pending = self.snapshot(job_id)
        require(pending['status'] == 'pending' and not pending['published'], 'Job must wait for its outbox relay')
        self.log('enqueued', scenario=scenario, **pending)
        if scenario == 'outbox':
            # The fixture role may promote the job, but its UPDATE of the outbox is denied.
            # Grants don't alter the schema fingerprint checked by every new worker process.
            role = 'quest8_relay_fault'
            self.sql(f'CREATE ROLE {role} LOGIN; GRANT USAGE ON SCHEMA public TO {role}; '
                     f'GRANT SELECT ON ALL TABLES IN SCHEMA public TO {role}; '
                     f'GRANT UPDATE ON rhythm_workout_import_jobs TO {role}')
            base_dsn, _, query = self.runner.env['DATABASE_URL'].partition('?')
            params = dict(urllib.parse.parse_qsl(query), user=role)
            url = base_dsn + '?' + urllib.parse.urlencode(params)
            interrupted = self.runner.start('outbox-interrupted-relay',
                [self.binary, '--once', '--role=relay', '--worker-id=outbox-interrupted-relay'],
                env=dict(self.runner.env, DATABASE_URL=url))
            require(interrupted.wait(timeout=15) == 1, 'Injected publish error must reach the caller')
            worker_log = (self.runner.evidence / 'outbox-interrupted-relay.log').read_text()
            require('"msg":"worker_started"' in worker_log, 'Relay failed before polling the outbox')
            diagnostic = 'permission denied for table rhythm_import_outbox'
            pg_log = self.runner.evidence / 'postgres.log'
            wait_for(pg_log.read_text, lambda log: diagnostic in log, 'Expected the outbox UPDATE to fail')
            rolled_back = self.snapshot(job_id)
            require(rolled_back == pending, 'Failed publish changed job or outbox')
            self.log('publish_rolled_back', postgresError=diagnostic, **rolled_back)
        self.once(scenario + '-relay', '--role=relay')
        queued = self.snapshot(job_id)
        require(queued['status'] == 'queued' and queued['published'] and queued['attempt'] == 0, 'Relay failed')
        self.log('published', **queued)
        if scenario == 'outbox':
            self.once('outbox-repeat-relay', '--role=relay')
            require(self.snapshot(job_id) == queued, 'Repeated relay changed the job')
            require(self.sql(f"SELECT count(*) FROM rhythm_import_outbox WHERE job_id='{job_id}'") == '1',
                    'Event duplication')
        first = None
        token_query = f"SELECT md5(claim_token::text) FROM rhythm_workout_import_jobs WHERE job_id='{job_id}'"
        worker = scenario + '-W2' if scenario in ('crash', 'stale') else scenario + '-W1'
        if scenario in ('crash', 'stale'):
            first_label = scenario + '-W1'
            hook = '--crash-after-claim' if scenario == 'crash' else '--delay-after-claim=7s'
            first = self.launch(first_label, '--role=worker', '--lease=1500ms', hook)
            if scenario == 'crash':
                self.finish(first_label, first, 75)
            wait_for(lambda: self.snapshot(job_id), lambda j: j['status'] == 'processing', 'First worker never claimed')
            processing = self.snapshot(job_id)
            require(processing['attempt'] == 1 and processing['processCount'] == 0, 'First attempt already applied')
            first_token = self.sql(token_query)
            require(len(first_token) == 32, 'First claim has no token')
            self.log('first_claim', **processing)
            wait_for(lambda: self.sql(f"SELECT lease_until <= clock_timestamp() FROM rhythm_workout_import_jobs WHERE job_id='{job_id}'"),
                     lambda expired: expired == 't', 'Lease never expired')
            second = self.launch(worker, '--role=worker', '--delay-after-claim=750ms')
            wait_for(lambda: self.snapshot(job_id), lambda j: j.get('workerId') == worker and j['status'] == 'processing',
                     'Second worker never reclaimed the job')
            next_token = self.sql(token_query)
            require(len(next_token) == 32 and first_token != next_token, 'Claim token was not rotated')
            self.log('reclaimed', jobId=job_id, attempt=2, workerId=worker, claimTokenChanged=True)
            self.finish(worker, second)
            if scenario == 'stale':
                require(first.poll() is None, 'Former worker must attempt completion after the new owner')
        else:
            self.once(worker, '--role=worker')
        done = self.snapshot(job_id)
        require((done['status'], done['attempt'], done['processCount'], done['imported']) ==
                ('done', 2 if scenario in ('crash', 'stale') else 1, 1, 1), f'Unexpected terminal result: {done}')
        require(done.get('workerId') == worker, 'Wrong final owner')
        after = self.diary.get('/api/state')
        require(len(after['workouts']) == len(before['workouts']) + 1, 'Wrong number of saved workouts')
        if scenario == 'stale':
            messages = self.finish('stale-W1', first, 3)
            require('stale_owner' in messages, 'Former owner did not receive stale_owner')
            require(self.snapshot(job_id) == done, 'Stale completion changed the job')
            final = self.diary.get('/api/state')
            require((final['revision'], final['workouts']) == (after['revision'], after['workouts']),
                    'Stale completion changed the diary')
        self.log('verified', scenario=scenario, workoutsBefore=len(before['workouts']),
                 workoutsAfter=len(after['workouts']), **done)


def run(args, evidence, fixture):
    pg = pg16(args.pg_bin)
    env = clean_environment(os.environ, fixture)
    (fixture / 'home').mkdir()
    cluster = fixture / 'pg'
    # The cluster accepts only Unix sockets inside this private temporary directory.
    db = 'rhythm_quest8_test'
    db_url = 'postgresql:///' + db + '?' + urllib.parse.urlencode({'user': 'quest8', 'host': str(fixture), 'sslmode': 'disable'})
    env.update(DATABASE_URL=db_url, TIME_ZONE='Europe/Moscow', DATA_DIR=str(fixture / 'unused'))
    # A fresh checkout can use the operator's Go caches without reading the application's private .env.
    for key in ('GOMODCACHE', 'GOCACHE', 'GOPROXY'):
        env[key] = subprocess.check_output(['go', 'env', key], text=True, timeout=10).strip()
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    env['ADDR'] = f'127.0.0.1:{port}'
    pg_started = False
    with Runner(evidence, env) as runner:
        try:
            runner.run('pg-init', [str(pg / 'initdb'), '-D', str(cluster), '-U', 'quest8', '--auth=trust', '--no-locale', '-E', 'UTF8'])
            pg_started = True
            runner.run('pg-start', [str(pg / 'pg_ctl'), '-D', str(cluster), '-l', str(evidence / 'postgres.log'),
                       '-o', f"-c listen_addresses='' -k {fixture}", '-w', 'start'])
            runner.run('create-db', [str(pg / 'createdb'), '-h', str(fixture), '-U', 'quest8', db])
            runner.run('migrate', ['go', 'run', './backend/cmd/db', 'migrate'])
            for name, directory in [('api', 'server'), ('worker', 'workout-worker')]:
                runner.run('build-' + name, ['go', 'build', '-o', str(fixture / name), './backend/cmd/' + directory])
            base = 'http://' + env['ADDR']
            server = runner.start('server', [str(fixture / 'api')])
            wait_ready(server, base)
            demo = Demonstration(base, runner, fixture / 'worker',
                                 [str(pg / 'psql'), '-XAt', '-v', 'ON_ERROR_STOP=1', '-h', str(fixture), '-U', 'quest8', '-d', db])
            scenarios = ('normal', 'crash', 'stale', 'outbox') if args.scenario == 'all' else (args.scenario,)
            for scenario in scenarios:
                demo.exercise(scenario)
            return {'passed': True, 'scenarios': scenarios, 'events': demo.events}
        finally:
            for child in reversed(runner.children):
                stop_process(child)
            if pg_started:
                runner.run('pg-stop', [str(pg / 'pg_ctl'), '-D', str(cluster), '-m', 'fast', '-w', 'stop'], timeout=30)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--scenario', choices=('all', 'normal', 'crash', 'stale', 'outbox'), default='all')
    parser.add_argument('--pg-bin', help='Directory with PostgreSQL 16 binaries')
    parser.add_argument('--evidence-dir', type=Path, help='New directory for raw synthetic logs and result.json')
    args = parser.parse_args()
    evidence = args.evidence_dir
    if evidence:
        evidence.mkdir(parents=True, exist_ok=False)
    else:
        evidence = Path(tempfile.mkdtemp(prefix='ritm-quest8-evidence-'))
    evidence = evidence.resolve()
    print(f'Evidence: {evidence}', flush=True)

    def interrupted(_signum, _frame):
        raise KeyboardInterrupt()

    original = signal.signal(signal.SIGTERM, interrupted)
    try:
        with tempfile.TemporaryDirectory(prefix='ritm-q8-', dir='/tmp') as tmp:
            result = run(args, evidence, Path(tmp))
    finally:
        signal.signal(signal.SIGTERM, original)
    (evidence / 'result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    print('PASS Quest 8: ' + str(evidence / 'result.json'))


if __name__ == '__main__':
    main()
