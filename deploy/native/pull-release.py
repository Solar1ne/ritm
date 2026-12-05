#!/usr/bin/python3 -I
"""Poll the public Ritm stable channel from an explicitly enrolled native VPS."""
import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
from urllib.parse import urlsplit
import urllib.request

API = 'https://api.github.com/repos/Solar1ne/ritm'
STATE = Path('/var/lib/rhythm-update')
CURRENT = Path('/opt/rhythm/current')
INSTALLER = '/usr/local/sbin/rhythm-install-release'
MAX_ARCHIVE = 128 * 1024 * 1024
MAX_METADATA = 1024 * 1024
MAX_CHECKSUM = 256
TRANSFER_SECONDS = 180
TAG_PATTERN = re.compile(r'v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)')


def version(tag):
    match = TAG_PATTERN.fullmatch(tag) if isinstance(tag, str) and len(tag) <= 64 else None
    if not match:
        raise ValueError('Expected a stable version of the form vX.Y.Z')
    return tuple(map(int, match.groups()))


def installed_name(current):
    target = current.resolve(strict=True)
    if not current.is_symlink() or not target.is_dir() or target.parent != (current.parent / 'releases').resolve(strict=True):
        raise ValueError('current must point to an installed directory directly under releases/')
    return target.name


def timestamp(value):
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        raise ValueError('Release time must include its UTC offset')
    return parsed


@contextmanager
def state_lock(directory):
    directory.mkdir(mode=0o700, exist_ok=True)
    info = directory.lstat()
    if directory.is_symlink() or info.st_uid != os.geteuid() or info.st_mode & 0o077:
        raise ValueError('Updater state directory must be private and owned by the updater')
    with (directory / 'update.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def save(path, data):
    with tempfile.NamedTemporaryFile(mode='w', dir=path.parent, delete=False) as tmp:
        try:
            json.dump(data, tmp)
            tmp.write('\n')
            tmp.flush()
            os.fsync(tmp.fileno())
            os.replace(tmp.name, path)
            fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
        finally:
            Path(tmp.name).unlink(missing_ok=True)


def initialize(directory, current, floor, reset):
    with state_lock(directory):
        receipt = directory / 'channel.json'
        if receipt.exists() and not reset:
            raise ValueError('Channel already initialized; explicit init --reset is required to replace its floor')
        name = installed_name(current)
        limit = version(floor)
        if TAG_PATTERN.fullmatch(name) and limit < version(name):
            raise ValueError('The version floor is below the installed release')
        save(receipt, {'current': name, 'floor': floor, 'enabled_at': datetime.now(timezone.utc).isoformat(), 'pending': None})
        return 'Channel initialized; only later publications above ' + floor + ' are eligible'


class ReleaseRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        url = urlsplit(newurl)
        allowed = ('api.github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com')
        if url.scheme != 'https' or url.hostname not in allowed or url.port not in (None, 443) or url.username is not None:
            raise ValueError('Release download redirect outside the GitHub release service')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url, accept, sink, limit, expected_size=None):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), ReleaseRedirect())
    request = urllib.request.Request(url, headers={'Accept': accept, 'User-Agent': 'ritm-native-updater',
                                                  'X-GitHub-Api-Version': '2022-11-28'})
    end = time.monotonic() + TRANSFER_SECONDS
    with opener.open(request, timeout=20) as response:
        length = response.headers.get('Content-Length')
        if response.status != 200 or (length is not None and not 0 <= int(length) <= limit):
            raise ValueError('Invalid GitHub response status or size')
        total = 0
        digest = hashlib.sha256()
        while True:
            if time.monotonic() >= end:
                raise TimeoutError('Release transfer exceeded its time budget')
            part = response.read1(min(65536, limit - total + 1))
            if not part:
                break
            total += len(part)
            if total > limit:
                raise ValueError('Release transfer exceeded its size limit')
            digest.update(part)
            sink.write(part)
        if expected_size is not None and total != expected_size:
            raise ValueError('Release asset size disagrees with GitHub metadata')
        return digest.hexdigest()


def receive(transfer, asset, sink, limit):
    size, ident, digest = asset['size'], asset['id'], asset['digest']
    if (asset['state'] != 'uploaded' or type(ident) is not int or ident <= 0 or type(size) is not int
            or not 0 < size <= limit or not isinstance(digest, str) or not re.fullmatch(r'sha256:[0-9a-f]{64}', digest)):
        raise ValueError('Release asset must have a valid id, size and GitHub SHA-256 digest')
    actual = transfer(f'{API}/releases/assets/{ident}', 'application/octet-stream', sink, limit, size)
    if 'sha256:' + actual != digest:
        raise ValueError('Downloaded asset disagrees with GitHub SHA-256 digest')
    return actual


def install(tag, archive, digest, previous):
    subprocess.run([INSTALLER, '--tag', tag, '--archive', str(archive), '--sha256', digest,
                    '--expect-current', previous], check=True)


def check(directory, current, transfer=fetch, deploy=install):
    with state_lock(directory):
        path = directory / 'channel.json'
        if not path.exists():
            raise ValueError('Initialize the channel with init --floor before starting the timer')
        state = json.loads(path.read_bytes())
        if state['pending'] is not None or state['current'] != installed_name(current):
            raise ValueError('Installation was interrupted or current changed; inspect the VPS and explicitly reinitialize')
        metadata = io.BytesIO()
        try:
            transfer(API + '/releases/latest', 'application/vnd.github+json', metadata, MAX_METADATA)
        except urllib.error.HTTPError as error:
            if error.code != 404:
                raise
            error.close()
            # The latest endpoint also returns 404 for an inaccessible repository.
            # A successful listing confirms this public channel can be polled.
            listing = io.BytesIO()
            transfer(API + '/releases?per_page=1', 'application/vnd.github+json', listing, MAX_METADATA)
            if not isinstance(json.loads(listing.getvalue()), list):
                raise ValueError('Unexpected GitHub releases listing')
            return 'No public stable release selected yet'
        release = json.loads(metadata.getvalue())
        if type(release['draft']) is not bool or type(release['prerelease']) is not bool:
            raise ValueError('Incomplete GitHub release metadata')
        if release['draft'] or release['prerelease']:
            return 'Skipping draft or prerelease'
        tag = release['tag_name']
        if version(tag) <= version(state['floor']) or timestamp(release['published_at']) <= timestamp(state['enabled_at']):
            return 'No newer eligible stable release'
        name = f'ritm-{tag}-linux-amd64.tar.gz'
        expected = (name, name + '.sha256')
        assets = [a for a in release['assets'] if a['name'] in expected]
        if sorted(a['name'] for a in assets) != sorted(expected):
            raise ValueError('Expected one release archive and one SHA-256 sidecar')
        by_name = {a['name']: a for a in assets}
        checksum = io.BytesIO()
        receive(transfer, by_name[name + '.sha256'], checksum, MAX_CHECKSUM)
        # Fixed, updater-owned scratch area bounds disk use across interrupted downloads.
        cache = directory / 'download'
        if cache.exists():
            shutil.rmtree(cache)
        cache.mkdir(mode=0o700)
        archive = cache / name
        try:
            with archive.open('xb') as sink:
                digest = receive(transfer, by_name[name], sink, MAX_ARCHIVE)
            if checksum.getvalue() != f'{digest}  {name}\n'.encode('ascii'):
                raise ValueError('Archive SHA-256 differs from its published sidecar')
            # Persist intent before service changes. On interruption a human can reconcile
            # current and database state without automatically reinstalling a failed tag.
            state['pending'] = tag
            save(path, state)
            deploy(tag, archive, digest, state['current'])
            if installed_name(current) != tag:
                raise ValueError('Installer did not activate the expected release')
            state.update(current=tag, floor=tag, pending=None)
            save(path, state)
        finally:
            shutil.rmtree(cache)
        return 'Installed ' + tag


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    init = commands.add_parser('init', help='Enable future releases and record the installed version floor')
    init.add_argument('--floor', required=True)
    init.add_argument('--reset', action='store_true', help='Re-enroll after reviewing an interrupted or manual deployment')
    commands.add_parser('check', help='Poll the configured public release channel once')
    args = parser.parse_args()
    try:
        print(initialize(STATE, CURRENT, args.floor, args.reset) if args.command == 'init' else check(STATE, CURRENT))
    except urllib.error.HTTPError as error:
        error.close()
        raise SystemExit(f'GitHub release channel returned HTTP {error.code}') from None
    except (ValueError, OSError, KeyError, TypeError, subprocess.SubprocessError) as error:
        print('Release update failed:', error, file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == '__main__':
    main()
