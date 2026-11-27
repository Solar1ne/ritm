#!/usr/bin/python3 -I
"""Install a verified Ritm native bundle on the provisioned systemd host."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tarfile
import tempfile
import time
import urllib.request
from uuid import uuid4


BINARIES = {'rhythm', 'rhythm-db', 'rhythm-bot', 'rhythm-workout-worker'}
DEPLOY = {'backup.sh', 'backup.py', 'nginx-bootstrap.conf.template', 'nginx.conf.template',
          'rhythm.service', 'rhythm-workout-worker.service', 'rhythm-bot.service', 'rhythm-migrate.service',
          'rhythm-backup.service', 'rhythm-backup.timer', 'rhythm-certbot.service', 'rhythm-certbot.timer'}
PAYLOAD = BINARIES | {'deploy/' + name for name in DEPLOY}
API, WORKER, BOT = 'rhythm.service', 'rhythm-workout-worker.service', 'rhythm-bot.service'
VERSION = re.compile(r'v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)')


def require(ok, why):
    if not ok:
        raise ValueError(why)


def sync_dir(directory):
    fd = os.open(directory, os.O_DIRECTORY | os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def trusted_dir(directory):
    info = directory.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.geteuid() and not info.st_mode & 0o022,
            f'Expected a deployment-owned directory: {directory}')


def stage(releases, tag, archive, digest):
    require(VERSION.fullmatch(tag) and re.fullmatch('[0-9a-f]{64}', digest), 'Invalid release tag or SHA-256')
    target = releases / tag
    marker = target / '.archive-sha256'
    if target.exists() or target.is_symlink():
        trusted_dir(target)
        require(marker.read_text().strip() == digest, 'Version already exists with a different archive')
        return target
    with os.fdopen(os.open(archive, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as raw:
        info = os.fstat(raw.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid() and not info.st_mode & 0o022
                and 0 < info.st_size <= 128 * 1024 * 1024, 'Expected a trusted regular archive under 128 MiB')
        require(hashlib.file_digest(raw, 'sha256').hexdigest() == digest, 'Release archive checksum mismatch')
        raw.seek(0)
        with tempfile.TemporaryDirectory(dir=releases) as tmp:
            bundle = Path(tmp) / 'bundle'
            (bundle / 'deploy').mkdir(parents=True)
            seen = set()
            total = 0
            with tarfile.open(fileobj=raw, mode='r|gz') as tar:
                for item in tar:
                    require(item.name in PAYLOAD | {'SHA256SUMS'} and item.name not in seen
                            and item.type in (tarfile.REGTYPE, tarfile.AREGTYPE),
                            'Unexpected archive path, duplicate, or non-regular member')
                    seen.add(item.name)
                    total += item.size
                    require(0 <= item.size and total <= 256 * 1024 * 1024, 'Release bundle exceeds limit')
                    out = bundle / item.name
                    with tar.extractfile(item) as src, out.open('xb') as dest:
                        shutil.copyfileobj(src, dest)
                        os.fchmod(dest.fileno(), 0o755 if item.name in BINARIES | {'deploy/backup.sh'} else 0o644)
                        dest.flush()
                        os.fsync(dest.fileno())
            require(seen == PAYLOAD | {'SHA256SUMS'}, 'Incomplete release bundle')
            manifest = bundle / 'SHA256SUMS'
            require(manifest.stat().st_size < 16384, 'Unexpected manifest size')
            expected = {}
            for line in manifest.read_text().splitlines():
                value, name = line.split('  ', 1)
                require(name in PAYLOAD and name not in expected, 'Unexpected manifest path')
                expected[name] = value
            require(expected.keys() == PAYLOAD, 'Incomplete checksum manifest')
            for name, value in expected.items():
                with (bundle / name).open('rb') as src:
                    require(hashlib.file_digest(src, 'sha256').hexdigest() == value, f'Invalid checksum: {name}')
            with (bundle / marker.name).open('x') as out:
                out.write(digest + '\n')
                out.flush()
                os.fsync(out.fileno())
            # Services run as rhythm/postgres and must traverse these directories, even under UMask=0077.
            for directory in (bundle / 'deploy', bundle):
                directory.chmod(0o755)
                sync_dir(directory)
            bundle.rename(target)
            sync_dir(releases)
    return target


def point_current(root, target):
    tmp = root / ('.current-' + uuid4().hex)
    try:
        tmp.symlink_to(target)
        os.replace(tmp, root / 'current')
        sync_dir(root)
    finally:
        tmp.unlink(missing_ok=True)


def release_dir(root, name):
    require(name not in ('.', '..') and re.fullmatch('[A-Za-z0-9_.-]+', name), 'Invalid release directory')
    target = root / 'releases' / name
    trusted_dir(target)
    return target


def current(root):
    link = root / 'current'
    require(link.is_symlink(), 'Expected an existing current symlink')
    target = link.resolve(strict=True)
    require(target == release_dir(root, target.name), 'Current target is outside releases')
    return target


def ctl(action, *units):
    subprocess.run(['/usr/bin/systemctl', action, *units], check=True, timeout=1100)


def active(unit):
    result = subprocess.run(['/usr/bin/systemctl', 'is-active', '--quiet', unit], timeout=10)
    require(result.returncode in (0, 3, 4), f'Cannot read state of {unit}')
    return result.returncode == 0


def enabled_worker():
    state = subprocess.run(['/usr/bin/systemctl', 'is-enabled', WORKER], capture_output=True, text=True, timeout=10)
    require(state.stdout.strip() in ('enabled', 'disabled'), 'Provision the worker unit before deployment')
    return state.stdout.strip() == 'enabled'


def backup(directory):
    before = {p.name for p in directory.glob('*.dump')}
    ctl('start', 'rhythm-backup.service')
    created = [p for p in directory.glob('*.dump') if p.name not in before and not p.is_symlink() and p.is_file()]
    require(created, 'Backup service did not create a new .dump in the configured directory')
    latest = max(created, key=lambda p: p.stat().st_mtime_ns)
    subprocess.run(['/usr/sbin/runuser', '-u', 'postgres', '--', '/usr/bin/pg_restore',
                    '--file=/dev/null', str(latest)], check=True, timeout=360)
    print(f'Validated pre-migration backup: {latest.name}', flush=True)


def healthy(release, worker, bot):
    services = {API: 'rhythm'}
    if worker:
        services[WORKER] = 'rhythm-workout-worker'
    if bot:
        services[BOT] = 'rhythm-bot'
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    deadline, last, consecutive = time.monotonic() + 45, None, 0
    while time.monotonic() < deadline:
        try:
            pids = []
            for unit, binary in services.items():
                reported = subprocess.check_output(['/usr/bin/systemctl', 'show', '--property=MainPID,ActiveState', unit],
                                                   text=True, timeout=3)
                fields = dict(line.split('=', 1) for line in reported.splitlines())
                pid = fields.get('MainPID', '')
                require(fields.get('ActiveState') == 'active' and pid.isdigit() and int(pid) > 1 and (release / binary).samefile(f'/proc/{pid}/exe'),
                        f'Unexpected executable for {unit}')
                pids.append(pid)
            with opener.open('http://127.0.0.1:8080/api/health', timeout=2) as response:
                status = json.loads(response.read(8193))
                require(response.status == 200 and isinstance(status, dict) and status.get('status') == 'ok'
                        and status.get('storage') == 'postgresql', 'PostgreSQL health check failed')
            consecutive = consecutive + 1 if last == pids else 1
            last = pids
            if consecutive >= 3:
                return
        except (OSError, ValueError, subprocess.SubprocessError):
            consecutive = 0
        time.sleep(1)
    raise RuntimeError('API, PostgreSQL, or service executable failed readiness checks')


def journal_path(root):
    return root / '.deploy-pending.json'


def write_journal(root, state):
    journal = journal_path(root)
    require(not journal.exists(), 'Unrecovered previous deployment')
    with tempfile.NamedTemporaryFile(mode='w', dir=root, delete=False) as out:
        try:
            json.dump(state, out)
            out.flush()
            os.fsync(out.fileno())
            os.replace(out.name, journal)
            sync_dir(root)
        finally:
            Path(out.name).unlink(missing_ok=True)


def finish(root):
    journal_path(root).unlink()
    sync_dir(root)


def recover(root):
    if not journal_path(root).exists():
        return
    state = json.loads(journal_path(root).read_text())
    previous = release_dir(root, state['previous'])
    require(current(root).name in (previous.name, state['candidate']), 'Current release changed outside installer')
    services = [API, WORKER] + ([BOT] if state['bot'] else [])
    # A crashing candidate can exhaust systemd's restart budget. Clear failed
    # units before stopping them so the previous executable can start at once.
    for unit in [*services, 'rhythm-migrate.service']:
        result = subprocess.run(['/usr/bin/systemctl', 'is-failed', '--quiet', unit], timeout=10)
        if result.returncode == 0:
            ctl('reset-failed', unit)
    ctl('stop', *services)
    point_current(root, previous)
    if enabled_worker() != state['enabled']:
        ctl('enable' if state['enabled'] else 'disable', WORKER)
    ctl('start', API, *([WORKER] if state['worker'] else []), *([BOT] if state['bot'] else []))
    healthy(previous, state['worker'], state['bot'])
    finish(root)
    print(f'Restored application {previous.name}. Database schema was not reverted.', flush=True)


def install(root, tag, archive, digest, expected_current, backup_directory):
    previous = current(root)
    require(not expected_current or expected_current == previous.name, 'Current release changed during download')
    old_version = VERSION.fullmatch(previous.name)
    new_version = VERSION.fullmatch(tag)
    require(new_version and (not old_version or tuple(map(int, new_version.groups())) >=
                             tuple(map(int, old_version.groups()))), 'Invalid version or downgrade')
    target = stage(root / 'releases', tag, archive, digest)
    bot = active(BOT)
    if target == previous:
        require(enabled_worker(), 'Worker is not enabled')
        healthy(target, True, bot)
        print(f'Already running {tag}', flush=True)
        return
    state = {'candidate': tag, 'previous': previous.name, 'worker': active(WORKER),
             'enabled': enabled_worker(), 'bot': bot}
    write_journal(root, state)
    services = [API, WORKER] + ([BOT] if bot else [])
    try:
        ctl('stop', *services)
        backup(backup_directory)
        point_current(root, target)
        ctl('start', 'rhythm-migrate.service')
        ctl('start', *services)
        healthy(target, True, bot)
        if not state['enabled']:
            ctl('enable', WORKER)
        finish(root)
    except BaseException:
        recover(root)
        raise
    print(f'Installed {tag} with PostgreSQL and active workout worker', flush=True)


def stage_initial(root, tag, archive, digest):
    link = root / 'current'
    require(not os.path.lexists(link), 'Initial staging requires an absent current entry')
    require(not os.path.lexists(journal_path(root)), 'Initial staging requires an absent deployment journal')
    target = stage(root / 'releases', tag, archive, digest)
    # symlink() creates the entry atomically and fails if another operator created it first.
    link.symlink_to(target)
    sync_dir(root)
    print(f'Staged initial release {tag}', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--recover', action='store_true')
    mode.add_argument('--stage-initial', action='store_true', help='stage the first release on an empty host')
    parser.add_argument('--tag')
    parser.add_argument('--archive', type=Path)
    parser.add_argument('--sha256')
    parser.add_argument('--expect-current')
    parser.add_argument('--backup-directory', type=Path)
    args = parser.parse_args()
    if args.recover and any([args.tag, args.archive, args.sha256, args.expect_current, args.backup_directory]):
        parser.error('--recover is a separate command')
    if args.stage_initial and (args.expect_current or args.backup_directory):
        parser.error('--expect-current and --backup-directory are for upgrades')
    if not args.recover and not all([args.tag, args.archive, args.sha256]):
        parser.error('provide --tag, --archive and --sha256')
    require(os.geteuid() == 0, 'Run through the root-operated deployment service')
    root = Path('/opt/rhythm')
    trusted_dir(root)
    trusted_dir(root / 'releases')
    with (root / '.deploy.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if args.stage_initial:
            stage_initial(root, args.tag, args.archive, args.sha256)
            return
        recover(root)
        if not args.recover:
            install(root, args.tag, args.archive, args.sha256, args.expect_current,
                    args.backup_directory or Path('/var/backups/rhythm'))


if __name__ == '__main__':
    main()
