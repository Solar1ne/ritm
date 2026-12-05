"""Check native configuration loading without starting a database or Go server."""
import os
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch


SOURCE = Path(__file__).with_name('dev.py')


class DevConfigTest(unittest.TestCase):
    def run_script(self, content, mode=0o600, overrides=None, args=None):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'scripts').mkdir()
            script = root / 'scripts/dev.py'
            script.write_text(SOURCE.read_text())
            (root / '.local').mkdir()
            config = root / '.local/integrations.env'
            config.write_text(content)
            config.chmod(mode)
            environment = {'PATH': os.environ.get('PATH', ''), 'DATABASE_URL': 'postgres://fixture@localhost/rhythm_test'}
            environment.update(overrides or {})
            with patch.dict(os.environ, environment, clear=True), patch('sys.argv', [str(script), *(args or ['start'])]), patch('os.chdir'), patch('os.execvpe') as execute:
                runpy.run_path(str(script), run_name='__main__')
                command, environment = execute.call_args.args[1:]
                if args and args[0] == 'worker':
                    self.assertEqual(command, ['go', 'run', './backend/cmd/workout-worker', *args[1:]])
                return environment

    def test_private_values_loaded_and_unrelated_variables_ignored(self):
        environment = self.run_script('AI_PROVIDER=deepseek\nDEEPSEEK_API_KEY=fixture-only\nPATH=untrusted\nDATABASE_URL=untrusted\n')
        self.assertEqual(environment['AI_PROVIDER'], 'deepseek')
        self.assertEqual(environment['DEEPSEEK_API_KEY'], 'fixture-only')
        self.assertNotEqual(environment['PATH'], 'untrusted')
        self.assertEqual(environment['DATABASE_URL'], 'postgres://fixture@localhost/rhythm_test')

    def test_custom_yaml_reaches_commands_without_a_private_database_file(self):
        overrides = {'DATABASE_URL': '', 'RHYTHM_CONFIG': '/tmp/synthetic-app.yml'}
        for command in ('start', 'worker', 'migrate', 'status'):
            with self.subTest(command=command), patch('subprocess.run') as check:
                env = self.run_script('', overrides=overrides, args=[command])
                self.assertEqual(env['RHYTHM_CONFIG'], overrides['RHYTHM_CONFIG'])
                self.assertNotIn('ADDR', env)
                if command == 'start':
                    self.assertEqual(check.call_args.args[0], ['go', 'run', './backend/cmd/db', 'status'])
                else:
                    check.assert_not_called()

    def test_explicit_profile_only_imports_credentials_from_legacy_integrations_file(self):
        env = self.run_script('AI_HOURLY_LIMIT=5\nDEEPSEEK_API_KEY=fixture\n',
                              overrides={'RHYTHM_CONFIG': '/tmp/synthetic-app.yml'})
        self.assertNotIn('AI_HOURLY_LIMIT', env)
        self.assertEqual(env['DEEPSEEK_API_KEY'], 'fixture')

    def test_process_environment_takes_precedence(self):
        environment = self.run_script('DEEPSEEK_API_KEY=old-fixture\n', overrides={'DEEPSEEK_API_KEY': 'new-fixture'})
        self.assertEqual(environment['DEEPSEEK_API_KEY'], 'new-fixture')

    def test_worker_forwards_flags_and_uses_only_database_configuration(self):
        environment = self.run_script('DEEPSEEK_API_KEY=fixture-only\n', args=['worker', '--once', '--role=relay'])
        self.assertNotIn('DEEPSEEK_API_KEY', environment)
        self.assertIn('DATABASE_URL', environment)

    def test_readable_by_other_users_is_rejected(self):
        with self.assertRaisesRegex(SystemExit, 'chmod 600'):
            self.run_script('DEEPSEEK_API_KEY=fixture-only\n', mode=0o644)


if __name__ == '__main__':
    unittest.main()
