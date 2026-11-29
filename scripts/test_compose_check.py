import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from compose_check import docker_env, stack


class ComposeCheckTests(unittest.TestCase):
    def test_remote_docker_host_rejected_before_contact(self):
        with patch.dict(os.environ, {'DOCKER_HOST': 'ssh://example.test', 'PATH': '/usr/bin'}, clear=True), \
                patch('compose_check.subprocess.check_output') as command, self.assertRaisesRegex(RuntimeError, 'local Docker'):
            docker_env(Path('/unused'))
        command.assert_not_called()

    def test_test_client_env_discards_host_secrets_and_registry_configuration(self):
        with tempfile.TemporaryDirectory() as tmp:
            fixture = Path(tmp)
            private = {'PATH': '/usr/bin', 'DOCKER_HOST': 'unix:///tmp/docker.sock', 'DOCKER_CONFIG': '/private/registry',
                       'DATABASE_URL': 'private', 'DOCKER_AUTH_CONFIG': 'private', 'TELEGRAM_BOT_TOKEN': 'private'}
            with patch.dict(os.environ, private, clear=True), patch('compose_check.subprocess.check_output', return_value='[]'):
                env = docker_env(fixture)
            self.assertEqual(set(env), {'PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONFIG', 'COMPOSE_PARALLEL_LIMIT'})
            self.assertEqual(json.loads((Path(env['DOCKER_CONFIG']) / 'config.json').read_text()), {'cliPluginsExtraDirs': []})

    def test_failed_start_cleans_only_the_attempted_project(self):
        with tempfile.TemporaryDirectory() as tmp, patch('compose_check.docker_env', return_value={}), \
                patch('compose_check.socket.socket') as sock, patch('compose_check.subprocess.run') as run:
            sock.return_value.__enter__.return_value.getsockname.return_value = ('127.0.0.1', 50111)
            run.side_effect = [subprocess.CalledProcessError(1, 'up'), subprocess.CompletedProcess([], 0)]
            with self.assertRaises(subprocess.CalledProcessError), stack(Path(tmp)):
                self.fail('failed startup yielded a stack')
            start, stop = [call.args[0] for call in run.call_args_list]
            self.assertEqual(start[:start.index('up')], stop[:stop.index('down')])
            self.assertTrue(start[start.index('--project-name') + 1].startswith('ritmcheck'))
            self.assertEqual(stop[stop.index('down'):], ['down', '--volumes', '--remove-orphans', '--rmi', 'local'])
