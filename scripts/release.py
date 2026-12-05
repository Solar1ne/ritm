#!/usr/bin/env python3
"""Build a secret-free Linux amd64 native release into a new directory."""
import argparse
import gzip
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile

from qa import ROOT, clean_environment

DEPLOY_FILES = (
    'backup.sh', 'nginx.conf.template', 'nginx-bootstrap.conf.template',
    'rhythm.service', 'rhythm-bot.service', 'rhythm-workout-worker.service', 'rhythm-migrate.service', 'rhythm-backup.service',
    'rhythm-backup.timer', 'rhythm-certbot.service', 'rhythm-certbot.timer',
)


def build_bundle(root, destination, env):
    root = root.resolve()
    destination = destination.absolute()
    if destination.exists() or destination.is_symlink():
        raise FileExistsError(f'Release destination already exists: {destination}')
    # mkdir is the exclusive ownership boundary; never delete a preexisting target.
    destination.mkdir(parents=True, exist_ok=False)
    try:
        sources = []
        for name in (*DEPLOY_FILES, 'backup.py'):
            source = root / ('scripts' if name == 'backup.py' else 'deploy/native') / name
            if source.is_symlink() or not source.is_file() or source.resolve() != source.absolute():
                raise ValueError(f'Expected regular allowlisted deployment file: {name}')
            sources.append((source, destination / 'deploy' / name))
        build_env = dict(env, GOOS='linux', GOARCH='amd64', CGO_ENABLED='0')
        for name, package in (('rhythm', './backend/cmd/server'), ('rhythm-db', './backend/cmd/db'), ('rhythm-bot', './backend/cmd/bot'),
                              ('rhythm-workout-worker', './backend/cmd/workout-worker')):
            subprocess.run(['go', 'build', '-buildvcs=false', '-trimpath', '-ldflags=-s -w',
                            '-o', str(destination / name), package], cwd=root, env=build_env, check=True, timeout=900)
        (destination / 'deploy').mkdir()
        for source, target in sources:
            shutil.copyfile(source, target)
            target.chmod(0o755 if target.name.endswith('.sh') else 0o644)
        sums = []
        for path in sorted(destination.rglob('*')):
            if path.is_file():
                with path.open('rb') as content:
                    digest = hashlib.file_digest(content, 'sha256').hexdigest()
                sums.append(f'{digest}  {path.relative_to(destination).as_posix()}\n')
        (destination / 'SHA256SUMS').write_text(''.join(sums))
    except BaseException:
        shutil.rmtree(destination)
        raise


def archive_name(tag):
    if not re.fullmatch(r'v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)', tag):
        raise ValueError('Expected a version tag such as v1.2.3')
    return f'ritm-{tag}-linux-amd64.tar.gz'


def archive_bundle(bundle, destination, tag):
    name = archive_name(tag)
    destination.mkdir(parents=True, exist_ok=False)
    try:
        target = destination / name
        # Stable archive metadata makes retries comparable even on a fresh runner.
        with target.open('xb') as raw, gzip.GzipFile(filename='', fileobj=raw, mode='wb', mtime=0) as zipped:
            with tarfile.open(fileobj=zipped, mode='w|', format=tarfile.USTAR_FORMAT) as archive:
                for file in sorted(bundle.rglob('*')):
                    if file.is_dir():
                        continue
                    info = tarfile.TarInfo(file.relative_to(bundle).as_posix())
                    info.size = file.stat().st_size
                    info.mode = 0o755 if file.stat().st_mode & 0o111 else 0o644
                    with file.open('rb') as content:
                        archive.addfile(info, content)
        with target.open('rb') as src:
            checksum = hashlib.file_digest(src, 'sha256').hexdigest()
        (destination / (name + '.sha256')).write_text(f'{checksum}  {name}\n')
    except BaseException:
        shutil.rmtree(destination)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True, type=Path, help='New destination, never overwritten')
    parser.add_argument('--archive-tag', help='Package for a version tag, e.g. v1.2.3')
    args = parser.parse_args()
    if args.archive_tag:
        archive_name(args.archive_tag)
    with tempfile.TemporaryDirectory(prefix='rhythm-build-') as directory:
        fixture = Path(directory)
        (fixture / 'home').mkdir()
        bundle = fixture / 'bundle' if args.archive_tag else args.output.absolute()
        build_bundle(ROOT, bundle, clean_environment(os.environ, fixture))
        if args.archive_tag:
            archive_bundle(bundle, args.output.absolute(), args.archive_tag)
    print(f'Release bundle: {args.output.resolve()}')


if __name__ == '__main__':
    main()
