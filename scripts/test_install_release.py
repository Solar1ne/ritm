import hashlib
import importlib.util
import io
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import release

spec = importlib.util.spec_from_file_location('installer', Path(__file__).resolve().parents[1] /
                                             'deploy/native/install-release.py')
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


class InstallTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.releases = self.root / 'releases'
        self.old = self.releases / 'bootstrap'
        self.old.mkdir(parents=True)
        installer.point_current(self.root, self.old)
        self.tag = 'v1.2.3'
        self.archive = self.root / 'input.tar.gz'

    def create(self, extra=None, bad_manifest=False):
        with tarfile.open(self.archive, 'w:gz') as tar:
            files = {name: name.encode() for name in installer.PAYLOAD}
            manifest = ''.join(f'{hashlib.sha256(data).hexdigest()}  {name}\n' for name, data in files.items())
            files['SHA256SUMS'] = (manifest if not bad_manifest else '0' * 64 + '  rhythm\n').encode()
            for name, data in files.items():
                entry = tarfile.TarInfo(name)
                entry.size = len(data)
                tar.addfile(entry, io.BytesIO(data))
            if extra:
                name, kind = extra
                entry = tarfile.TarInfo(name)
                entry.type = kind
                if kind in (tarfile.SYMTYPE, tarfile.LNKTYPE):
                    entry.linkname = '/etc'
                tar.addfile(entry)
        return hashlib.sha256(self.archive.read_bytes()).hexdigest()

    def stage(self, checksum):
        return installer.stage(self.releases, self.tag, self.archive, checksum)

    def test_first_stage_verifies_bundle_without_starting_services(self):
        link = self.root / 'current'
        link.unlink()
        digest = self.create()
        with patch.object(installer.subprocess, 'run', side_effect=AssertionError('unexpected process')):
            with self.assertRaisesRegex(ValueError, 'checksum mismatch'):
                installer.stage_initial(self.root, self.tag, self.archive, '0' * 64)
            self.assertFalse(os.path.lexists(link))
            installer.stage_initial(self.root, self.tag, self.archive, digest)
        self.assertEqual(installer.current(self.root), self.releases / self.tag)
        self.assertEqual((link / '.archive-sha256').read_text().strip(), digest)
        with self.assertRaisesRegex(ValueError, 'absent current'):
            installer.stage_initial(self.root, self.tag, self.archive, digest)
        self.assertFalse(os.path.lexists(installer.journal_path(self.root)))

    def test_first_stage_refuses_dangling_current_or_pending_journal(self):
        link = self.root / 'current'
        link.unlink()
        link.symlink_to(self.root / 'absent')
        with self.assertRaisesRegex(ValueError, 'absent current'):
            installer.stage_initial(self.root, self.tag, self.archive, '0' * 64)
        self.assertEqual(link.readlink(), self.root / 'absent')
        link.unlink()
        installer.journal_path(self.root).write_text('{}')
        with self.assertRaisesRegex(ValueError, 'absent deployment journal'):
            installer.stage_initial(self.root, self.tag, self.archive, '0' * 64)
        self.assertFalse(os.path.lexists(link))
        self.assertFalse((self.releases / self.tag).exists())

    def test_bundle_and_installer_agree_on_deployment_payload(self):
        self.assertEqual(installer.DEPLOY, set(release.DEPLOY_FILES) | {'backup.py'})

    def test_archive_checksums_modes_and_immutable_tag(self):
        checksum = self.create()
        original = os.umask(0o077)
        try:
            target = self.stage(checksum)
        finally:
            os.umask(original)
        self.assertEqual((target / 'rhythm').stat().st_mode & 0o777, 0o755)
        self.assertEqual((target / 'deploy/backup.py').stat().st_mode & 0o777, 0o644)
        self.assertEqual((target / 'deploy').stat().st_mode & 0o777, 0o755)
        self.assertEqual(target.stat().st_mode & 0o777, 0o755)
        self.assertEqual(self.stage(checksum), target)
        with self.assertRaises(ValueError):
            self.stage('0' * 64)

    def test_rejects_unsafe_members_and_corrupt_archive_before_switch(self):
        for name, kind in [('../escape', tarfile.REGTYPE), ('/etc/passwd', tarfile.REGTYPE),
                           ('deploy/input', tarfile.SYMTYPE), ('rhythm', tarfile.LNKTYPE),
                           ('rhythm', tarfile.REGTYPE)]:
            with self.subTest(member=name, kind=kind), self.assertRaises(ValueError):
                self.stage(self.create((name, kind)))
        with self.assertRaises(ValueError):
            self.stage(self.create(bad_manifest=True))
        with self.assertRaises(ValueError):
            self.create()
            self.stage('0' * 64)
        self.assertFalse((self.releases / self.tag).exists())
        self.assertEqual(installer.current(self.root), self.old)

    def fixture_services(self, *, migration_failure=False, bot_active=True):
        events = []
        worker_enabled = [False]

        def ctl(action, *units):
            events.append((action, units, installer.current(self.root).name))
            if action in ('enable', 'disable'):
                worker_enabled[0] = action == 'enable'
            if action == 'start' and units == ('rhythm-migrate.service',) and migration_failure:
                raise subprocess.CalledProcessError(1, ['systemctl'])
        for name, value in [('ctl', ctl), ('active', lambda unit: unit == installer.BOT and bot_active),
                            ('enabled_worker', lambda: worker_enabled[0]),
                            ('backup', lambda _: events.append(('backup', (), installer.current(self.root).name))),
                            ('healthy', lambda r, w, b: events.append(('healthy', (w, b), r.name)))]:
            mocker = patch.object(installer, name, value)
            mocker.start()
            self.addCleanup(mocker.stop)
        def is_failed(argv, **kwargs):
            self.assertEqual(argv[1:3], ['is-failed', '--quiet'])
            return subprocess.CompletedProcess(argv, int(not migration_failure or argv[-1] != 'rhythm-migrate.service'))
        state_query = patch.object(installer.subprocess, 'run', side_effect=is_failed)
        state_query.start()
        self.addCleanup(state_query.stop)
        return events

    def install(self, checksum, expected=None):
        installer.install(self.root, self.tag, self.archive, checksum, expected, self.root / 'backups')

    def test_deploy_and_repeat_preserves_backup_before_migrations(self):
        events = self.fixture_services()
        checksum = self.create()
        self.install(checksum, self.old.name)
        self.assertEqual([e[0] for e in events], ['stop', 'backup', 'start', 'start', 'healthy', 'enable'])
        self.assertEqual(events[1], ('backup', (), self.old.name))
        self.assertEqual(events[2], ('start', ('rhythm-migrate.service',), self.tag))
        self.assertEqual(set(events[3][1]), {installer.API, installer.WORKER, installer.BOT})
        events.clear()
        self.install(checksum, self.tag)
        self.assertEqual(events, [('healthy', (True, True), self.tag)])
        with self.assertRaisesRegex(ValueError, 'changed during download'):
            self.install(checksum, self.old.name)
        self.assertFalse(installer.journal_path(self.root).exists())

    def test_failed_migration_restores_previous_services_without_downgrading_db(self):
        events = self.fixture_services(migration_failure=True)
        with self.assertRaises(subprocess.CalledProcessError):
            self.install(self.create())
        self.assertEqual(installer.current(self.root), self.old)
        self.assertEqual(events[-2], ('start', (installer.API, installer.BOT), self.old.name))
        self.assertEqual(events[-1], ('healthy', (False, True), self.old.name))
        self.assertFalse(installer.journal_path(self.root).exists())

    def test_stopped_bot_remains_stopped_on_failed_upgrade(self):
        events = self.fixture_services(migration_failure=True, bot_active=False)
        with self.assertRaises(subprocess.CalledProcessError):
            self.install(self.create())
        self.assertFalse(any(installer.BOT in units for _, units, _ in events))
        self.assertEqual(events[-1], ('healthy', (False, False), self.old.name))

    def test_recovery_after_unguarded_process_exit(self):
        events = self.fixture_services()
        target = self.stage(self.create())
        installer.write_journal(self.root, {'previous': self.old.name, 'candidate': self.tag,
                                            'worker': True, 'bot': False, 'enabled': True})
        installer.point_current(self.root, target)
        installer.recover(self.root)
        self.assertEqual(installer.current(self.root), self.old)
        self.assertIn(('enable', (installer.WORKER,), self.old.name), events)
        self.assertIn(('start', (installer.API, installer.WORKER), self.old.name), events)
        count = len(events)
        installer.recover(self.root)
        self.assertEqual(len(events), count)


if __name__ == '__main__':
    unittest.main()
