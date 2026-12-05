#!/usr/bin/env python3
"""Validate the standalone OpenAPI 3.1 document and exercise its real HTTP provider."""
import argparse
from contextlib import contextmanager
import hashlib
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

from jsonschema import Draft202012Validator
from openapi_spec_validator import validate
from referencing import Registry

from qa import ROOT, Runner, clean_environment, pg16, stop_process

SPEC = ROOT / 'frontend/static/docs/openapi.json'
JOBS = '/api/import/jobs'
ITEM = JOBS + '/{jobId}'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def walk(node):
    if isinstance(node, dict):
        yield node
        for child in node.values():
            yield from walk(child)
    elif isinstance(node, list):
        for child in node:
            yield from walk(child)


class Contract:
    def __init__(self, document):
        self.document = document
        require(document.get('openapi') == '3.1.0', 'Expected an OpenAPI 3.1.0 contract')
        # Reject external references before handing the document to a resolver.
        for node in walk(document):
            for key in ('$ref', '$dynamicRef', 'operationRef'):
                if key in node:
                    self.lookup(node[key])
            require('$id' not in node and 'externalValue' not in node,
                    'A standalone contract must keep schemas and examples in this document')
        validate(document)
        self.check_security()
        for node in walk(document):
            if 'schema' in node and isinstance(node['schema'], dict):
                if 'example' in node:
                    self.check(node['schema'], node['example'], 'inline example')
                for name, example in node.get('examples', {}).items():
                    example = self.dereference(example)
                    if 'value' in example:
                        self.check(node['schema'], example['value'], f'example {name}')
        for name, schema in document['components']['schemas'].items():
            for example in schema.get('examples', []):
                self.check(schema, example, f'schema example {name}')

    def check_security(self):
        schemes = self.document['components']['securitySchemes']
        names = {scheme['in']: key for key, scheme in schemes.items() if scheme['type'] == 'apiKey'}
        cookie, binding = names['cookie'], names['header']
        self.cookie_name = schemes[cookie]['name']
        self.binding_header = schemes[binding]['name']
        for path, item in self.document['paths'].items():
            for method, operation in item.items():
                if method not in ('get', 'post', 'put'):
                    continue
                inherited = operation.get('security', self.document.get('security', []))
                # OpenAPI ORs requirement objects, ANDs the schemes inside each.
                alternatives = {frozenset(rule) for rule in inherited}
                if path == '/api/health':
                    require(not inherited, 'Health must be public')
                elif path == '/api/state':
                    require(alternatives == {frozenset(), frozenset([cookie])},
                            'A new client must be able to bootstrap; a cookie selects its existing diary')
                else:
                    require(alternatives == {frozenset([cookie, binding])},
                            f'{method} {path} must require cookie and binding together')

    def lookup(self, ref):
        require(isinstance(ref, str) and ref.startswith('#/'), f'Expected a local JSON pointer: {ref}')
        target = self.document
        for part in urllib.parse.unquote(ref[2:]).split('/'):
            key = part.replace('~1', '/').replace('~0', '~')
            target = target[int(key) if isinstance(target, list) else key]
        return target

    def dereference(self, node):
        return self.lookup(node['$ref']) if '$ref' in node else node

    def check(self, schema, value, where, valid=True):
        # Validate in the document's namespace so nested #/components references
        # resolve from request, response, and example schemas alike.
        root = {'components': self.document['components'], 'allOf': [schema]}
        validator = Draft202012Validator(root, registry=Registry(), format_checker=Draft202012Validator.FORMAT_CHECKER)
        problem = next(validator.iter_errors(value), None)
        if valid and problem:
            # Never dump request contents or session bindings in the test report.
            raise ValueError(f'{where}: {problem.json_path} violates {problem.validator}')
        if not valid and problem is None:
            raise ValueError(f'{where}: the contract accepted an intentionally invalid request')


class Client:
    def __init__(self, contract, base, mode, results):
        self.contract, self.base, self.mode, self.results = contract, base, mode, results
        self.binding = ''
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}),
                                                  urllib.request.HTTPCookieProcessor(self.jar))

    def exchange(self, path, status=200, *, body=None, method=None, headers=None, error=None, valid_body=True):
        if method is None:
            method = 'GET' if body is None else 'POST'
        route = ITEM if path.startswith(JOBS + '/') else path
        where = f'{self.mode} {method} {route} {status}'
        operation = self.contract.document['paths'][route][method.lower()]
        outgoing = {'Origin': self.base}
        if self.binding:
            outgoing[self.contract.binding_header] = self.binding
        if body is not None:
            outgoing['Content-Type'] = 'application/json'
            media = self.contract.dereference(operation['requestBody'])['content']['application/json']
            self.contract.check(media['schema'], body, where + ' request', valid_body)
        outgoing.update(headers or {})
        req = urllib.request.Request(self.base + path, headers=outgoing, method=method,
                                     data=None if body is None else json.dumps(body).encode())
        try:
            response = self.opener.open(req, timeout=10)
        except urllib.error.HTTPError as problem:
            response = problem
        with response:
            require(response.status == status, f'{where}: got HTTP {response.status}')
            declared = self.contract.dereference(operation['responses'][str(status)])
            returned = response.headers
            require('no-store' in returned.get('Cache-Control', '').split(','), where + ': missing no-store')
            for name, header in declared.get('headers', {}).items():
                header = self.contract.dereference(header)
                if header.get('required'):
                    require(name in returned, f'{where}: missing header {name}')
                if name in returned and 'schema' in header:
                    self.contract.check(header['schema'], returned[name], where + ' header ' + name)
            media_type = returned.get_content_type()
            require(media_type == 'application/json', f'{where}: unexpected media type {media_type}')
            value = json.load(response)
            self.contract.check(declared['content'][media_type]['schema'], value, where + ' response')
            if error:
                require(value['error']['code'] == error, f'{where}: expected error code {error}')
            record = {'storage': self.mode, 'method': method, 'path': route, 'status': status}
            if error:
                record['error'] = error
            if 'jobId' in value:
                record['jobId'] = value['jobId']
                record['jobStatus'] = value['status']
                record['processCount'] = value['processCount']
            self.results.append(record)
            detail = error or record.get('jobStatus', '')
            print(f'PASS {where} {detail}'.rstrip(), flush=True)
            return value, returned

    def bootstrap(self):
        state, _ = self.exchange('/api/state')
        require(any(c.name == self.contract.cookie_name and c.has_nonstandard_attr('HttpOnly') for c in self.jar),
                'Bootstrap did not issue the documented HttpOnly cookie')
        self.binding = state['sessionBinding']
        return state


def exercise(contract, base, mode, results, run_worker):
    client = Client(contract, base, mode, results)
    health, _ = client.exchange('/api/health')
    require(health['storage'] == mode, 'Wrong storage adapter')
    client.exchange(JOBS, 401, error='session')
    state = client.bootstrap()
    anonymous = Client(contract, base, mode, results)
    anonymous.binding = client.binding
    anonymous.exchange(JOBS, 401, error='session')
    client.exchange('/api/state', 409, headers={contract.binding_header: 'different'}, error='session_changed')
    require(state['importMode'] == ('queued' if mode == 'postgresql' else 'immediate'), 'Wrong importMode')
    profile = {'revision': state['revision'], 'profile': {'name': 'Contract fixture', 'goal': 'tone',
               'experience': 'beginner', 'days': [0, 2, 4], 'minutes': 30}}
    client.exchange('/api/profile', 409, body=profile, headers={contract.binding_header: ''}, error='session_changed')
    client.exchange('/api/profile', 415, body=profile, headers={'Content-Type': 'text/plain'}, error='content_type')
    client.exchange('/api/profile', 403, body=profile, headers={'Origin': 'https://other.example'}, error='origin')
    state, _ = client.exchange('/api/profile', body=profile)
    favorites = '/api/nutrition/favorite'
    example = contract.document['paths'][favorites]['put']['requestBody']['content']['application/json']['example']
    require(state['favoriteRecipeIds'] == [], 'A new diary must have an empty recipe collection')
    save = dict(example, revision=state['revision'])
    client.exchange(favorites, 409, method='PUT', body=save, headers={contract.binding_header: ''}, error='session_changed')
    marked, _ = client.exchange(favorites, method='PUT', body=save)
    require(marked['favoriteRecipeIds'] == [save['recipeId']], 'Favorite missing from the updated diary')
    replay, _ = client.exchange(favorites, method='PUT', body=save)
    require(replay['revision'] == marked['revision'], 'An idempotent favorite replay changed the revision')
    remove = dict(save, favorite=False)
    client.exchange(favorites, 409, method='PUT', body=remove, error='revision_conflict')
    state, _ = client.exchange(favorites, method='PUT', body=dict(remove, revision=marked['revision']))
    require(state['favoriteRecipeIds'] == [], 'Cleared favorite still appears in the diary')

    preview_operation = contract.document['paths']['/api/import/preview']['post']
    examples = contract.dereference(preview_operation['requestBody'])['content']['application/json']['examples']
    for sample in ('csv', 'tcx'):
        example = contract.dereference(examples[sample])['value']
        shown, _ = client.exchange('/api/import/preview', body=example)
        require(shown['workouts'] and shown['workouts'][0]['source'] == sample, f'Unusable documented {sample} example')
    upload = {'format': 'csv', 'completePlanned': False,
              'content': f"id,date,kind,minutes\ncontract-demo,{state['today']},walking,24\n"}
    preview, _ = client.exchange('/api/import/preview', body=upload)
    require(len(preview['workouts']) == 1 and not preview['workouts'][0]['duplicate'], 'Unexpected preview')
    command = dict(upload, revision=preview['revision'], requestId='contract-check-1')
    client.exchange('/api/import', 400, body=upload, error='validation', valid_body=False)
    client.exchange('/api/import', 400, body=dict(command, unknown=True), error='json', valid_body=False)
    client.exchange('/api/import/preview', 400, body=dict(upload, content='not a workout'), error='import_invalid')
    client.exchange('/api/import', 409, body=dict(command, revision=preview['revision'] + 7), error='revision_conflict')

    if mode == 'file':
        state, _ = client.exchange('/api/import', body=command)
        require(len(state['workouts']) == 1, 'Immediate import did not update the diary')
        client.exchange(JOBS, 404, error='not_found')
        client.exchange(JOBS + '/' + str(uuid.uuid4()), 404, error='not_found')
    else:
        history, _ = client.exchange(JOBS)
        require(history['jobs'] == [], 'New diary should have an empty import history')
        job, headers = client.exchange('/api/import', 202, body=command)
        location = headers.get('Location')
        require(location == JOBS + '/' + job['jobId'] and job['status'] == 'pending', 'Invalid public job location or state')
        replay, _ = client.exchange('/api/import', 202, body=command)
        require(replay == job, 'Retry changed the receipt')
        outsider = Client(contract, base, mode, results)
        outsider.bootstrap()
        outsider.exchange(location, 404, error='not_found')
        run_worker('relay')
        queued, _ = client.exchange(location)
        require(queued['status'] == 'queued', 'Relay did not publish the upload')
        def inspect_claim():
            claim, _ = client.exchange(location)
            require((claim['status'], claim['attempt'], claim['processCount']) == ('processing', 1, 0),
                    'A committed claim must remain available before completion')

        run_worker('worker', inspect_claim)
        done, _ = client.exchange(location)
        require((done['status'], done['imported'], done['processCount']) == ('done', 1, 1), 'Job effect changed')
        replay, replay_headers = client.exchange('/api/import', 202, body=command)
        require(replay == done and replay_headers['Location'] == location,
                'Replay after completion must return the existing final receipt and Location')
        client.exchange('/api/import', 409, body=dict(command, content=command['content'].replace('24', '25')),
                        error='revision_conflict')
        history, _ = client.exchange(JOBS)
        require(history['jobs'] == [done], 'History disagrees with the single receipt')
        state, _ = client.exchange('/api/state')
        _, bad_headers = client.exchange('/api/import', 202, body=dict(command, revision=state['revision'],
                                            requestId='invalid-csv', content='not a workout'))
        run_worker('both')
        failed, _ = client.exchange(bad_headers['Location'])
        require((failed['status'], failed['errorCode'], failed['processCount']) == ('failed', 'invalid_file', 0),
                'Invalid queued upload did not produce a terminal receipt')
        capacity_command = dict(command, revision=state['revision'])
        pending = set()
        for i in range(8):
            receipt, _ = client.exchange('/api/import', 202, body=dict(capacity_command, requestId=f'capacity-{i}'))
            pending.add(receipt['jobId'])
        client.exchange('/api/import', 413, body=dict(capacity_command, requestId='capacity-overflow'), error='capacity')
        history, _ = client.exchange(JOBS)
        require(len(pending) == 8 and {j['jobId'] for j in history['jobs'] if j['status'] == 'pending'} == pending,
                'Capacity rejection must preserve exactly the eight original pending jobs')
    preview, _ = client.exchange('/api/import/preview', body=upload)
    require(preview['workouts'][0]['duplicate'], 'Applied upload should appear as duplicate')


@contextmanager
def api(runner, binary, mode):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        addr = f'127.0.0.1:{sock.getsockname()[1]}'
    base = 'http://' + addr
    child = runner.start('server-' + mode, [str(binary)], env=dict(runner.env, ADDR=addr))
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        deadline = time.monotonic() + 20
        while child.poll() is None and time.monotonic() < deadline:
            try:
                with opener.open(base + '/api/health', timeout=1) as response:
                    if json.load(response)['storage'] == mode:
                        break
            except OSError:
                pass
            time.sleep(0.1)
        else:
            raise RuntimeError(f'{mode} server did not become ready')
        # Exercise the same spec that consumers download from the built Go server.
        with opener.open(base + '/docs/openapi.json', timeout=10) as response:
            require(response.read() == SPEC.read_bytes(), 'Embedded OpenAPI differs from repository copy')
        yield base
    finally:
        stop_process(child)


def run(contract, fixture, evidence, pg):
    env = clean_environment(os.environ, fixture)
    (fixture / 'home').mkdir()
    cache = subprocess.check_output(['go', 'env', '-json', 'GOCACHE', 'GOMODCACHE', 'GOPROXY'], text=True, timeout=10)
    env.update(json.loads(cache), TIME_ZONE='Europe/Moscow', DATA_DIR=str(fixture / 'data'))
    results = []
    with Runner(evidence, env) as runner:
        binary = fixture / 'api'
        worker = fixture / 'worker'
        runner.run('build-server', ['go', 'build', '-o', str(binary), './backend/cmd/server'])
        with api(runner, binary, 'file') as base:
            exercise(contract, base, 'file', results, None)

        cluster = fixture / 'pg'
        db = 'rhythm_contract_test'
        runner.run('pg-init', [str(pg / 'initdb'), '-D', str(cluster), '-U', 'contract',
                               '--auth=trust', '--no-locale', '-E', 'UTF8'])
        try:
            runner.run('pg-start', [str(pg / 'pg_ctl'), '-D', str(cluster), '-l', str(evidence / 'postgres.log'),
                                    '-o', f"-c listen_addresses='' -k {fixture}", '-w', 'start'])
            runner.run('pg-create', [str(pg / 'createdb'), '-h', str(fixture), '-U', 'contract', db])
            runner.env['DATABASE_URL'] = 'postgresql:///' + db + '?' + urllib.parse.urlencode({
                'user': 'contract', 'host': str(fixture), 'sslmode': 'disable'})
            runner.run('migrate', ['go', 'run', './backend/cmd/db', 'migrate'])
            runner.run('build-worker', ['go', 'build', '-o', str(worker), './backend/cmd/workout-worker'])
            with api(runner, binary, 'postgresql') as base:
                def run_worker(role, inspect_claim=None):
                    cmd = [str(worker), '--once', '--role=' + role, '--worker-id=contract-test']
                    if inspect_claim is None:
                        runner.run('run-' + role, cmd)
                        return
                    child = runner.start('claimed-worker', [*cmd, '--wait-after-claim', '--lease=45s'])
                    try:
                        deadline = time.monotonic() + 15
                        while child.poll() is None and time.monotonic() < deadline:
                            if '"msg":"claimed"' in (evidence / 'claimed-worker.log').read_text():
                                break
                            time.sleep(0.05)
                        else:
                            raise RuntimeError('Worker did not commit a claim')
                        inspect_claim()
                        child.send_signal(signal.SIGUSR1)
                        require(child.wait(timeout=20) == 0, 'Worker failed after releasing the claim')
                    finally:
                        stop_process(child)
                exercise(contract, base, 'postgresql', results, run_worker)
        finally:
            runner.run('pg-stop', [str(pg / 'pg_ctl'), '-D', str(cluster), '-m', 'fast', '-w', 'stop'])
    exercised = {(r['method'].lower(), r['path']) for r in results}
    documented = {(method, path) for path, item in contract.document['paths'].items()
                  for method in item if method in ('get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace')}
    require(exercised == documented, 'Each documented operation needs a real provider case')
    return {'passed': True, 'openapiSha256': hashlib.sha256(SPEC.read_bytes()).hexdigest(),
            'operations': len(exercised), 'exchanges': results}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--lint-only', action='store_true', help='Validate the OpenAPI document and its examples only')
    parser.add_argument('--pg-bin', help='Directory containing PostgreSQL 16 server and client binaries')
    parser.add_argument('--evidence-dir', type=Path, help='New directory for local synthetic test results')
    args = parser.parse_args()
    contract = Contract(json.loads(SPEC.read_text()))
    print('PASS OpenAPI 3.1 structure, local references and examples', flush=True)
    if args.lint_only:
        return
    pg = pg16(args.pg_bin)
    if args.evidence_dir:
        evidence = args.evidence_dir.resolve()
        evidence.mkdir(parents=True, exist_ok=False)
    else:
        evidence = Path(tempfile.mkdtemp(prefix='ritm-api-contract-')).resolve()
    print(f'Evidence: {evidence}', flush=True)

    def interrupted(_number, _frame):
        raise KeyboardInterrupt()

    previous = signal.signal(signal.SIGTERM, interrupted)
    try:
        # A short private socket path also fits the macOS Unix-domain path limit.
        with tempfile.TemporaryDirectory(prefix='ritm-api-', dir='/tmp') as tmp:
            result = run(contract, Path(tmp), evidence, pg)
    finally:
        signal.signal(signal.SIGTERM, previous)
    (evidence / 'result.json').write_text(json.dumps(result, indent=2) + '\n')
    print(f"PASS {result['operations']} operations, {len(result['exchanges'])} live HTTP exchanges")


if __name__ == '__main__':
    main()
