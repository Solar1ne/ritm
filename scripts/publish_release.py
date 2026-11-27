#!/usr/bin/env python3
"""Publish the CI-built assets for a tested commit using GitHub CLI."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

from release import archive_name


def gh(*args):
    return subprocess.check_output(['gh', *args], text=True, timeout=300).strip()


def publish(tag, commit, repo, directory):
    name = archive_name(tag)
    archive, checksum = directory / name, directory / (name + '.sha256')
    with archive.open('rb') as content:
        archive_digest = hashlib.file_digest(content, 'sha256').hexdigest()
    checksum_bytes = checksum.read_bytes()
    if checksum_bytes != f'{archive_digest}  {name}\n'.encode():
        raise ValueError('Downloaded archive does not match its checksum')
    required = {name: 'sha256:' + archive_digest,
                checksum.name: 'sha256:' + hashlib.sha256(checksum_bytes).hexdigest()}

    def verify_tag():
        actual = gh('api', f'repos/{repo}/commits/refs/tags/{tag}', '--jq', '.sha')
        if actual != commit:
            raise ValueError('Tag now points to a different commit')

    def view():
        return json.loads(gh('release', 'view', tag, '--repo', repo, '--json', 'assets,body,isDraft'))

    verify_tag()
    # With contents:write the releases list includes drafts. Only a successful
    # empty search permits creation; auth and transport errors propagate.
    ids = gh('api', '--paginate', f'repos/{repo}/releases?per_page=100',
             '--jq', f'.[] | select(.tag_name == "{tag}") | .id').splitlines()
    if len(ids) > 1:
        raise ValueError('Several releases refer to this tag')
    notes = f'Linux amd64. Source commit: {commit}.'
    if not ids:
        gh('release', 'create', tag, '--repo', repo, '--draft', '--verify-tag',
           '--target', commit, '--title', tag, '--notes', notes)
    release = view()
    if release['isDraft'] and release['body'] != notes:
        raise ValueError('Existing draft was created for a different build')
    assets = {a['name']: a for a in release['assets']}
    if release['isDraft'] and assets.keys() - required.keys():
        raise ValueError('Draft contains unexpected assets')
    for filename, digest in required.items():
        if filename in assets:
            asset = assets[filename]
            if asset['state'] != 'uploaded' or asset['digest'] != digest:
                raise ValueError(f'Existing release asset differs: {filename}')
        elif not release['isDraft']:
            raise ValueError(f'Published release is missing {filename}')
    if release['isDraft']:
        for filename in required:
            if filename not in assets:
                gh('release', 'upload', tag, str(directory / filename), '--repo', repo)
        release = view()
        uploaded = {a['name']: a['digest'] if a['state'] == 'uploaded' else None for a in release['assets']}
        if uploaded != required or not release['isDraft'] or release['body'] != notes:
            raise ValueError('Draft changed during publication')
        verify_tag()
        gh('release', 'edit', tag, '--repo', repo, '--draft=false')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--tag', required=True)
    parser.add_argument('--commit', required=True)
    parser.add_argument('--repo', required=True)
    parser.add_argument('--assets', required=True, type=Path)
    args = parser.parse_args()
    publish(args.tag, args.commit, args.repo, args.assets)
