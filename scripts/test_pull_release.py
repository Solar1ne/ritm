"""Exercise the native update policy with a fake GitHub channel and local symlinks."""
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

module = importlib.util.spec_from_file_location(
    'pull_release', Path(__file__).resolve().parents[1] / 'deploy/native/pull-release.py')
pull = importlib.util.module_from_spec(module)
module.loader.exec_module(pull)


class UpdateTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.state = root / 'private'
        self.releases = root / 'releases'
        self.releases.mkdir()
        self.current = root / 'current'
        self.activate('v1.9.0')
        pull.initialize(self.state, self.current, 'v1.9.0', False)
        self.requested = []
        self.installed = []
        self.set_release('v1.10.0')

    def activate(self, tag):
        (self.releases / tag).mkdir(exist_ok=True)
        self.current.unlink(missing_ok=True)
        self.current.symlink_to(self.releases / tag)

    @property
    def receipt(self):
        return json.loads((self.state / 'channel.json').read_text())

    def set_release(self, tag):
        self.name = f'ritm-{tag}-linux-amd64.tar.gz'
        archive = b'bounded test archive'
        digest = hashlib.sha256(archive).hexdigest()
        self.bodies = [archive, f'{digest}  {self.name}\n'.encode()]
        metadata = []
        for index, body in enumerate(self.bodies):
            metadata.append({'id': index + 1, 'size': len(body), 'name': self.name + ('.sha256' if index else ''),
                             'state': 'uploaded', 'digest': 'sha256:' + hashlib.sha256(body).hexdigest()})
        self.release = {'tag_name': tag, 'draft': False, 'prerelease': False,
                        'published_at': '9999-01-01T00:00:00Z', 'assets': metadata}

    def transfer(self, url, accept, sink, limit, expected_size=None):
        self.requested.append(url)
        if url == pull.API + '/releases/latest':
            raw = json.dumps(self.release).encode()
            self.assertEqual(accept, 'application/vnd.github+json')
        else:
            self.assertEqual(accept, 'application/octet-stream')
            ident = int(url.removeprefix(pull.API + '/releases/assets/'))
            raw = self.bodies[ident - 1]
            self.assertEqual(len(raw), expected_size)
        self.assertLessEqual(len(raw), limit)
        sink.write(raw)
        return hashlib.sha256(raw).hexdigest()

    def deploy(self, tag, archive, digest, expected_current):
        self.assertEqual(archive.name, self.name)
        self.assertEqual(archive.read_bytes(), self.bodies[0])
        self.assertEqual(digest, hashlib.sha256(self.bodies[0]).hexdigest())
        self.assertEqual(expected_current, self.current.resolve().name)
        self.assertEqual(self.receipt['pending'], tag)
        self.installed.append(tag)
        self.activate(tag)

    def check(self, install=None):
        return pull.check(self.state, self.current, self.transfer, install or self.deploy)

    def test_success_and_replay(self):
        self.check()
        self.check()
        self.assertEqual(self.installed, ['v1.10.0'])
        self.assertEqual(self.receipt['current'], 'v1.10.0')
        self.assertEqual(self.receipt['floor'], 'v1.10.0')
        self.assertIsNone(self.receipt['pending'])
        self.assertFalse((self.state / 'download').exists())
        self.assertEqual(len(self.requested), 4)

    def test_bootstrap_floor_cutoff_and_unsupported_releases(self):
        for tag, fields in [
                ('v1.8.0', {}), ('v1.9.0', {}), ('v9.0.0', {'draft': True}),
                ('v9.0.0', {'prerelease': True}), ('v9.0.0', {'published_at': '2000-01-01T00:00:00Z'})]:
            with self.subTest(tag=tag, fields=fields):
                self.set_release(tag)
                self.release.update(fields)
                self.requested.clear()
                self.check()
                self.assertEqual(self.requested, [pull.API + '/releases/latest'])
        for tag in ('v01.2.3', 'v1.2.3-rc1', 'v1.2.3+build', 'release', '../v3.0.0'):
            with self.subTest(tag=tag), self.assertRaises(ValueError):
                pull.version(tag)
        self.assertFalse(self.installed)
        with self.assertRaises(ValueError):
            pull.initialize(self.state, self.current, 'v1.9.0', False)
        with self.assertRaises(ValueError):
            pull.initialize(self.state, self.current, 'v1.8.0', True)

    def test_incomplete_release_and_digest_mismatches(self):
        for defect in ('missing_sidecar', 'duplicate', 'archive_digest', 'checksum_digest', 'wrong_pair',
                       'oversize', 'noninteger_size', 'not_uploaded', 'missing_digest'):
            with self.subTest(defect=defect):
                self.set_release('v1.10.0')
                assets = self.release['assets']
                if defect == 'missing_sidecar':
                    assets.pop()
                elif defect == 'duplicate':
                    assets.append(assets[0])
                elif defect in ('archive_digest', 'checksum_digest'):
                    assets[defect == 'checksum_digest']['digest'] = 'sha256:' + '0' * 64
                elif defect == 'wrong_pair':
                    self.bodies[1] = self.bodies[1].replace(self.bodies[1][:64], b'0' * 64)
                    assets[1]['digest'] = 'sha256:' + hashlib.sha256(self.bodies[1]).hexdigest()
                elif defect == 'oversize':
                    assets[0]['size'] = pull.MAX_ARCHIVE + 1
                elif defect == 'noninteger_size':
                    assets[0]['size'] = True
                elif defect == 'not_uploaded':
                    assets[1]['state'] = 'open'
                else:
                    assets[1]['digest'] = None
                with self.assertRaises(ValueError):
                    self.check()
                self.assertFalse(self.installed)
                self.assertIsNone(self.receipt['pending'])

    def test_missing_state_or_github_failure_does_not_install(self):
        with self.assertRaises(OSError):
            pull.check(self.state, self.current, Mock(side_effect=OSError('API unavailable')), self.deploy)
        self.assertEqual(self.receipt['floor'], 'v1.9.0')
        self.assertIsNone(self.receipt['pending'])
        (self.state / 'channel.json').unlink()
        with self.assertRaises(ValueError):
            self.check()
        self.assertFalse(self.requested)

    def test_latest_404_checks_repository_access_before_reporting_empty_channel(self):
        missing = pull.urllib.error.HTTPError(pull.API, 404, 'Not Found', {}, None)
        for listed in ([], [{'draft': False, 'prerelease': True}]):
            with self.subTest(listed=listed):
                def empty(url, accept, sink, limit):
                    if url.endswith('/latest'):
                        raise missing
                    self.assertEqual(url, pull.API + '/releases?per_page=1')
                    sink.write(json.dumps(listed).encode())
                self.assertIn('No public stable release', pull.check(self.state, self.current, empty, self.deploy))
        denied = Mock(side_effect=[missing, missing])
        with self.assertRaises(pull.urllib.error.HTTPError):
            pull.check(self.state, self.current, denied, self.deploy)
        self.assertEqual(denied.call_count, 2)
        self.assertIsNone(self.receipt['pending'])

    def test_interrupted_install_or_manual_rollback_requires_explicit_reset(self):
        def interrupted(*args):
            raise OSError('Installer stopped')

        with self.assertRaises(OSError):
            self.check(interrupted)
        self.assertEqual(self.receipt['pending'], 'v1.10.0')
        with self.assertRaises(ValueError):
            self.check()
        pull.initialize(self.state, self.current, 'v1.10.0', True)
        self.check()
        self.assertEqual(self.installed, [])
        self.set_release('v1.11.0')
        self.check()
        self.activate('v1.9.0')
        self.set_release('v1.12.0')
        with self.assertRaises(ValueError):
            self.check()
        self.assertEqual(self.installed, ['v1.11.0'])

    def test_installer_must_switch_expected_target(self):
        with self.assertRaises(ValueError):
            self.check(lambda *_: None)
        self.assertEqual(self.receipt['pending'], 'v1.10.0')

    def test_current_must_be_within_releases_and_existing(self):
        self.current.unlink()
        self.current.symlink_to(self.state)
        with self.assertRaises(ValueError):
            pull.initialize(self.state, self.current, 'v1.9.0', True)
        self.current.unlink()
        with self.assertRaises(OSError):
            pull.initialize(self.state, self.current, 'v1.9.0', True)

    def test_transport_limits_and_declared_length(self):
        class Reply(io.BytesIO):
            status = 200

        for content, length, expected_size in [(b'12345', None, None), (b'1', '500', None), (b'1', None, 2)]:
            with self.subTest(content=content, length=length, expected=expected_size):
                response = Reply(content)
                response.headers = {} if length is None else {'Content-Length': length}
                opener = Mock()
                opener.open.return_value = response
                with patch.object(pull.urllib.request, 'build_opener', return_value=opener), self.assertRaises(ValueError):
                    pull.fetch(pull.API, 'application/octet-stream', io.BytesIO(), 4, expected_size)
        for url in ['http://api.github.com/asset', 'https://cdn.example.com/payload', 'https://foo@api.github.com/x']:
            with self.subTest(url=url), self.assertRaises(ValueError):
                pull.ReleaseRedirect().redirect_request(None, None, 302, '', {}, url)


if __name__ == '__main__':
    unittest.main()
