#!/usr/bin/env python3
"""Exercise the real API, outbox relay and worker in an owned PostgreSQL 16 cluster."""
import argparse
from datetime import datetime, timezone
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
        self.consumed = {}

    def log(self, phase, *, at=None, **fields):
        instant = datetime.fromisoformat(at.replace('Z', '+00:00')) if at else datetime.now(timezone.utc)
        record = {'time': instant.astimezone(timezone.utc).isoformat(timespec='microseconds'), 'phase': phase, **fields}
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

    def collect_worker(self, label):
        text = (self.runner.evidence / (label + '.log')).read_text()
        # The writer may be between writes; consume complete JSON lines only.
        records = [json.loads(line) for line in text.split('\n')[:-1]]
        for record in records[self.consumed.get(label, 0):]:
            if record.get('job_id') or record.get('event_id'):
                self.log('worker', at=record['time'], **{k: record[k] for k in (
                    'msg', 'job_id', 'event_id', 'worker_id', 'attempt', 'process_count') if k in record})
        self.consumed[label] = len(records)
        return [record['msg'] for record in records]

    def finish(self, label, child, code=0):
        require(child.wait(timeout=25) == code, f'{label}: expected exit {code}; see {label}.log')
        return self.collect_worker(label)

    def once(self, label, *flags, code=0):
        return self.finish(label, self.launch(label, *flags), code)

    def wait_expired(self, job_id):
        query = f"SELECT lease_until <= clock_timestamp() FROM rhythm_workout_import_jobs WHERE job_id='{job_id}'"
        wait_for(lambda: self.sql(query), lambda expired: expired == 't', 'Lease never expired')

    def paused_claim(self, label, job_id, lease, attempt):
        child = self.launch(label, '--role=worker', '--wait-after-claim', '--lease=' + lease)
        wait_for(lambda: self.collect_worker(label), lambda messages: 'claimed' in messages, f'{label} never claimed')
        job = self.snapshot(job_id)
        require((job['status'], job.get('workerId'), job['attempt'], job['processCount']) ==
                ('processing', label, attempt, 0), f'Unexpected claim: {job}')
        # Compare fingerprints only within this run. The private token never enters the evidence.
        token = self.sql(f"SELECT md5(claim_token::text) FROM rhythm_workout_import_jobs WHERE job_id='{job_id}'")
        require(len(token) == 32, 'Missing claim token')
        return child, job, token

    def reclaim(self, scenario, job_id):
        first_label, second_label = scenario + '-W1', scenario + '-W2'
        first, claim, first_token = self.paused_claim(first_label, job_id, '1500ms', 1)
        self.log('first_claim', **claim)
        if scenario == 'crash':
            first.kill()
            self.finish(first_label, first, -signal.SIGKILL)
            self.log('worker_killed', workerId=first_label, jobId=job_id, signal='SIGKILL')
        self.wait_expired(job_id)
        second, claim, second_token = self.paused_claim(second_label, job_id, '30s', 2)
        require(first_token != second_token, 'Claim token was not rotated')
        self.log('reclaimed', **claim, claimTokenChanged=True)
        second.send_signal(signal.SIGUSR1)
        self.finish(second_label, second)
        if scenario == 'stale':
            done = self.snapshot(job_id)
            before = self.diary.get('/api/state')
            require(done['status'] == 'done' and done['workerId'] == second_label, 'New owner did not commit')
            first.send_signal(signal.SIGUSR1)
            require('stale_owner' in self.finish(first_label, first, 3), 'Former owner did not receive stale_owner')
            require(self.snapshot(job_id) == done, 'Stale completion changed the receipt')
            after = self.diary.get('/api/state')
            require((before['revision'], before['workouts']) == (after['revision'], after['workouts']),
                    'Former owner changed the diary')
            self.log('stale_write_rejected', jobId=job_id, revisionBefore=before['revision'],
                     revisionAfter=after['revision'], workoutsBefore=len(before['workouts']),
                     workoutsAfter=len(after['workouts']))

    def exhaust(self, job_id, before):
        for attempt in range(1, 6):
            label = f'exhausted-W{attempt}'
            self.once(label, '--role=worker', '--lease=100ms', '--crash-after-claim', code=75)
            claim = self.snapshot(job_id)
            require(claim['status'] == 'processing' and claim['attempt'] == attempt and claim['processCount'] == 0,
                    'Unexpected attempt count')
            self.wait_expired(job_id)
        self.once('exhausted-final-poll', '--role=worker')
        failed = self.snapshot(job_id)
        after = self.diary.get('/api/state')
        require((failed['status'], failed.get('errorCode'), failed['attempt'], failed['processCount']) ==
                ('failed', 'attempts_exhausted', 5, 0), f'Expected terminal failure: {failed}')
        cleared = self.sql(f"SELECT content IS NULL AND claim_token IS NULL AND lease_until IS NULL "
                           f"FROM rhythm_workout_import_jobs WHERE job_id='{job_id}'")
        require(cleared == 't' and (before['revision'], before['workouts']) == (after['revision'], after['workouts']),
                'Failed job left data or changed the diary')
        self.log('verified', scenario='exhausted', uploadCleared=True, revisionBefore=before['revision'],
                 revisionAfter=after['revision'], workoutsBefore=len(before['workouts']),
                 workoutsAfter=len(after['workouts']), **failed)

    def restricted_relay(self, role):
        self.sql(f'CREATE ROLE {role} LOGIN; GRANT USAGE ON SCHEMA public TO {role}; '
                 f'GRANT SELECT ON ALL TABLES IN SCHEMA public TO {role}; '
                 f'GRANT UPDATE ON rhythm_workout_import_jobs, rhythm_diaries TO {role}')
        base_dsn, _, query = self.runner.env['DATABASE_URL'].partition('?')
        params = dict(urllib.parse.parse_qsl(query), user=role)
        return dict(self.runner.env, DATABASE_URL=base_dsn + '?' + urllib.parse.urlencode(params))

    def prove_independent_roles(self, published_job, before):
        # Two real imports, one already published and one waiting for the restricted relay.
        pending_job = self.diary.enqueue('relay-fault-pending')
        require(published_job != pending_job, 'Independent inputs must have different job IDs')
        label = 'restricted-daemon'
        daemon = self.runner.start(label, [self.binary, '--role=both', '--worker-id=' + label, '--poll=50ms'],
                                   env=self.restricted_relay('quest8_independent_fault'))
        try:
            wait_for(lambda: self.collect_worker(label), lambda messages: 'queue_retry' in messages,
                     'Relay did not encounter the injected failure')
            wait_for(lambda: self.snapshot(published_job), lambda j: j['status'] == 'done',
                     'Relay failure blocked the consumer')
            done, pending = self.snapshot(published_job), self.snapshot(pending_job)
            require((done['workerId'], done['imported'], done['processCount']) == (label, 1, 1),
                    'Previously queued job was not committed exactly once')
            require(pending['status'] == 'pending' and not pending['published'] and pending['attempt'] == 0,
                    'Restricted relay should not have published the second job')
        finally:
            daemon.terminate()
            self.finish(label, daemon)
        self.log('consumer_progress_during_relay_failure', completedJob=done['jobId'], pendingJob=pending['jobId'],
                 pendingStatus=pending['status'], processCount=done['processCount'])
        self.once('recovered-daemon', '--role=both')
        repaired = self.snapshot(pending_job)
        require(repaired['status'] == 'done' and repaired['processCount'] == 1, 'Second import failed to recover')
        after = self.diary.get('/api/state')
        require(len(after['workouts']) == len(before['workouts']) + 2, 'Wrong total after recovery of both imports')
        self.log('verified', scenario='relay_fault', firstJob=published_job, workoutsBefore=len(before['workouts']),
                 workoutsAfter=len(after['workouts']), **repaired)

    def exercise(self, scenario):
        expected = {
            'normal': 'Событие и файл переживают остановленный relay. После публикации воркер применяет импорт один раз.',
            'crash': 'После падения W1 истекает lease. W2 завершает то же задание со второй попытки.',
            'stale': 'После истечения lease W2 сохраняет результат. Запоздавший W1 получает stale_owner.',
            'relay_fault': 'Relay не может опубликовать второе задание. Consumer того же процесса завершит первое.',
            'exhausted': 'После пяти сорванных попыток задание завершается ошибкой; файл очищен, дневник сохранён.',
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
            interrupted = self.runner.start('outbox-interrupted-relay',
                [self.binary, '--once', '--role=relay', '--worker-id=outbox-interrupted-relay'],
                env=self.restricted_relay('quest8_relay_fault'))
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
        if scenario == 'relay_fault':
            self.prove_independent_roles(job_id, before)
            return
        if scenario == 'exhausted':
            self.exhaust(job_id, before)
            return
        if scenario in ('crash', 'stale'):
            self.reclaim(scenario, job_id)
            worker = scenario + '-W2'
        else:
            worker = scenario + '-W1'
            self.once(worker, '--role=worker')
        done = self.snapshot(job_id)
        require((done['status'], done['attempt'], done['processCount'], done['imported']) ==
                ('done', 2 if scenario in ('crash', 'stale') else 1, 1, 1), f'Unexpected terminal result: {done}')
        require(done.get('workerId') == worker, 'Wrong final owner')
        after = self.diary.get('/api/state')
        require(len(after['workouts']) == len(before['workouts']) + 1, 'Wrong number of saved workouts')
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
            scenarios = ('normal', 'crash', 'stale', 'outbox', 'exhausted', 'relay_fault') if args.scenario == 'all' else (args.scenario,)
            for scenario in scenarios:
                demo.exercise(scenario)
            return {'passed': True, 'scenarios': scenarios, 'events': sorted(demo.events, key=lambda event: event['time'])}
        finally:
            for child in reversed(runner.children):
                stop_process(child)
            if pg_started:
                runner.run('pg-stop', [str(pg / 'pg_ctl'), '-D', str(cluster), '-m', 'fast', '-w', 'stop'], timeout=30)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--scenario', choices=('all', 'normal', 'crash', 'stale', 'outbox', 'exhausted', 'relay_fault'), default='all')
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
