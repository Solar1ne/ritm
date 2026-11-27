import hashlib
import json
import os
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import publish_release
import release


class ReleaseDeliveryTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.tag, self.commit = 'v1.2.3', 'a' * 40
        self.bundle, self.directory = root / 'bundle', root / 'out'
        (self.bundle / 'deploy').mkdir(parents=True)
        (self.bundle / 'rhythm').write_bytes(b'synthetic binary')
        (self.bundle / 'rhythm').chmod(0o755)
        (self.bundle / 'deploy' / 'rhythm.service').write_bytes(b'[Service]')
        release.archive_bundle(self.bundle, self.directory, self.tag)
        self.name = release.archive_name(self.tag)
        self.remote_commit = self.commit
        self.remote = None
        self.uploads = []
        self.edits = 0
        self.interrupt_checksum = False

    def test_stable_archive_and_sidecar(self):
        archive = self.directory / self.name
        digest = hashlib.sha256(archive.read_bytes()).hexdigest()
        self.assertEqual((self.directory / (self.name + '.sha256')).read_text(), f'{digest}  {self.name}\n')
        with tarfile.open(archive) as contents:
            self.assertEqual(contents.getnames(), ['deploy/rhythm.service', 'rhythm'])
            self.assertEqual(contents.getmember('rhythm').mode, 0o755)
            self.assertEqual(contents.getmember('deploy/rhythm.service').mode, 0o644)
        os.utime(self.bundle / 'rhythm', (946684800, 946684800))
        again = self.directory.parent / 'again'
        release.archive_bundle(self.bundle, again, self.tag)
        self.assertEqual((again / self.name).read_bytes(), archive.read_bytes())
        with self.assertRaises(FileExistsError):
            release.archive_bundle(self.bundle, self.directory, self.tag)
        for tag in ('v01.2.3', 'x1.2.3', 'v1.2', 'v1.2.3/rc'):
            with self.subTest(tag=tag), self.assertRaises(ValueError):
                release.archive_name(tag)

    def fake_gh(self, *args):
        if args[0] == 'api':
            if '--paginate' in args:
                return '10' if self.remote else ''
            return self.remote_commit
        cmd = args[1]
        if cmd == 'create':
            self.assertIsNone(self.remote)
            self.assertIn('--draft', args)
            self.assertIn('--verify-tag', args)
            self.remote = {'isDraft': True, 'body': args[args.index('--notes') + 1], 'assets': []}
        elif cmd == 'view':
            return json.dumps(self.remote)
        elif cmd == 'upload':
            self.assertTrue(self.remote['isDraft'])
            self.assertNotIn('--clobber', args)
            path = Path(args[3])
            if self.interrupt_checksum and path.name.endswith('.sha256'):
                raise OSError('simulated upload interruption')
            self.uploads.append(path.name)
            self.remote['assets'].append({'name': path.name, 'state': 'uploaded',
                                          'digest': 'sha256:' + hashlib.sha256(path.read_bytes()).hexdigest()})
        elif cmd == 'edit':
            self.edits += 1
            self.remote['isDraft'] = False
        else:
            self.fail(f'unexpected gh command: {args}')
        return ''

    def publish(self):
        with patch.object(publish_release, 'gh', side_effect=self.fake_gh):
            publish_release.publish(self.tag, self.commit, 'example/ritm', self.directory)

    def test_interrupted_draft_resumes_and_published_retry_is_read_only(self):
        self.interrupt_checksum = True
        with self.assertRaises(OSError):
            self.publish()
        self.assertTrue(self.remote['isDraft'])
        self.assertEqual(self.uploads, [self.name])
        self.interrupt_checksum = False
        self.publish()
        self.publish()
        self.assertEqual(self.uploads, [self.name, self.name + '.sha256'])
        self.assertEqual(self.edits, 1)

    def test_published_asset_conflict_and_tag_move_fail_closed(self):
        self.publish()
        self.remote['assets'][0]['digest'] = 'sha256:bad'
        with self.assertRaisesRegex(ValueError, 'differs'):
            self.publish()
        self.remote_commit = 'b' * 40
        with self.assertRaisesRegex(ValueError, 'different commit'):
            self.publish()
        self.assertEqual(len(self.uploads), 2)
        self.assertEqual(self.edits, 1)

    def test_unrelated_draft_and_invalid_checksum_untouched(self):
        self.remote = {'isDraft': True, 'body': 'A manual draft', 'assets': []}
        with self.assertRaisesRegex(ValueError, 'different build'):
            self.publish()
        (self.directory / (self.name + '.sha256')).write_text('invalid manifest')
        with self.assertRaisesRegex(ValueError, 'checksum'):
            self.publish()
        self.assertEqual(self.uploads, [])
        self.assertEqual(self.edits, 0)


if __name__ == '__main__':
    unittest.main()
