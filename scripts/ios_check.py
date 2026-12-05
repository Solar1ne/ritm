#!/usr/bin/env python3
"""Run the shared Rhythm scheme on an installed iPhone simulator with a disposable API."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import uuid

from qa import ROOT, Runner, available_port, wait_ready


def simulator_sdk_versions(listing):
    versions = {tuple(map(int, value.split('.'))) for value in
                re.findall(r'-sdk\s+iphonesimulator(\d+(?:\.\d+)*)\b', listing)}
    if not versions:
        raise ValueError('Active Xcode lists no iOS Simulator SDK')
    return versions


def available_destinations(listing):
    # Only scheme-eligible simulator IDs. Xcode can also list rejected devices below this table.
    available = listing.partition('Ineligible destinations')[0]
    return {match.upper() for match in
            re.findall(r'\{\s*platform:\s*iOS Simulator,[^}\n]*?\bid:\s*([\dA-Fa-f-]{36})\b', available)}


def iphone_destination(devices, sdk_versions, destinations):
    choices = []
    latest_sdk = max(sdk_versions)
    for runtime, group in devices.items():
        match = re.fullmatch(r'com\.apple\.CoreSimulator\.SimRuntime\.iOS-(\d+(?:-\d+)*)', runtime)
        if not match:
            continue
        version = tuple(int(part) for part in match[1].split('-'))
        if version < (17,):
            continue
        for device in group:
            if (device['isAvailable'] and device['udid'].upper() in destinations and
                    device['deviceTypeIdentifier'].startswith('com.apple.CoreSimulator.SimDeviceType.iPhone-')):
                choices.append((version in sdk_versions, version <= latest_sdk, version,
                                device['deviceTypeIdentifier'], runtime))
    if not choices:
        raise ValueError('Active Xcode lists no eligible iPhone Simulator running iOS 17 or newer for Rhythm')
    *_, device_type, runtime = max(choices)
    return device_type, runtime


@contextmanager
def temporary_iphone(device_type, runtime):
    # Create a fresh device. Existing simulators can contain a developer's real session.
    raw = subprocess.check_output(['xcrun', 'simctl', 'create', 'Rhythm UI ' + uuid.uuid4().hex[:8],
                                   device_type, runtime], text=True)
    # xcodebuild compares destination IDs case-sensitively. Apple prints canonical uppercase IDs.
    udid = str(uuid.UUID(raw.strip())).upper()
    try:
        yield udid
    finally:
        # A failed build can leave the device either booted or already shut down.
        subprocess.run(['xcrun', 'simctl', 'shutdown', udid], check=False, capture_output=True)
        subprocess.run(['xcrun', 'simctl', 'delete', udid], check=True)


EXPECTED_CASES = {
    'SharedDiaryTests/testAllDiarySectionsAreReachable',
    'SharedDiaryTests/testOpensSharedDiaryAndExerciseTechnique',
    'SharedDiaryTests/testProfileAndCheckInSurviveRelaunch',
    'SharedDiaryTests/testAssistantAnswersWithoutAIProvider',
}


def assert_completed(summary, tests):
    if summary.get('result') != 'Passed' or summary.get('failedTests') != 0 or summary.get('skippedTests') != 0:
        raise ValueError('XCTest must pass without failed or skipped cases')
    cases = set()
    pending = list(tests['testNodes'])
    while pending:
        node = pending.pop()
        if node.get('nodeType') != 'Test Case':
            pending.extend(node.get('children', []))
            continue
        identifier = node['nodeIdentifier'].removesuffix('()')
        if node.get('result') != 'Passed' or identifier in cases:
            raise ValueError(f'Unsuccessful or repeated XCTest case: {identifier}')
        cases.add(identifier)
    missing = EXPECTED_CASES - cases
    if missing or summary.get('passedTests') != len(cases) or summary.get('totalTestCount') != len(cases):
        raise ValueError(f'Incomplete XCTest run: {len(cases)} cases, missing {sorted(missing)}')



def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--evidence-dir', type=Path, required=True, help='New directory for logs and the XCTest result bundle')
    args = parser.parse_args()
    try:
        devices = subprocess.check_output(['xcrun', 'simctl', 'list', 'devices', 'available', '--json'], text=True)
    except (FileNotFoundError, subprocess.CalledProcessError) as exc:
        raise SystemExit('Install Xcode and select it with xcode-select so that xcrun can run simctl') from exc
    project = ['xcodebuild', '-project', str(ROOT / 'mobile/ios/Rhythm.xcodeproj'), '-scheme', 'Rhythm']
    sdks = subprocess.check_output(['xcodebuild', '-showsdks'], text=True)
    destinations = subprocess.check_output([*project, '-showdestinations'], text=True)
    device_type, runtime = iphone_destination(json.loads(devices)['devices'], simulator_sdk_versions(sdks),
                                              available_destinations(destinations))
    print(f'iOS destination: {runtime} / {device_type}', flush=True)
    port = 18085
    available_port(port)
    evidence = args.evidence_dir.resolve()
    evidence.mkdir(parents=True, exist_ok=False)
    print(f'iOS test evidence: {evidence}', flush=True)
    with tempfile.TemporaryDirectory(prefix='ritm-ios-') as temporary, Runner(evidence, os.environ.copy()) as runner:
        fixture = Path(temporary)
        binary = fixture / 'rhythm'
        runner.run('build-server', ['go', 'build', '-o', str(binary), './backend/cmd/server'])
        address = f'127.0.0.1:{port}'
        server = runner.start('server', [str(binary)], env={
            'HOME': temporary, 'PATH': os.defpath, 'ADDR': address, 'DATA_DIR': str(fixture / 'data'),
        })
        wait_ready(server, 'http://' + address, storage='file')
        result_bundle = evidence / 'Rhythm.xcresult'
        with temporary_iphone(device_type, runtime) as udid:
            runner.run('xcodebuild', [
                *project, '-configuration', 'Debug', '-destination', f'platform=iOS Simulator,id={udid}',
                '-derivedDataPath', str(fixture / 'DerivedData'), '-resultBundlePath', str(result_bundle),
                '-parallel-testing-enabled', 'NO', '-only-testing:RhythmUITests', 'test',
            ], timeout=1500)
        results = {}
        for part in ('summary', 'tests'):
            raw = subprocess.check_output(['xcrun', 'xcresulttool', 'get', 'test-results', part,
                                           '--path', str(result_bundle)], text=True)
            (evidence / f'{part}.json').write_text(raw, encoding='utf-8')
            results[part] = json.loads(raw)
        assert_completed(results['summary'], results['tests'])


if __name__ == '__main__':
    main()
