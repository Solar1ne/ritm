#!/usr/bin/env python3
"""Start Rhythm with its existing private local PostgreSQL configuration."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('command', choices=['start', 'migrate', 'status', 'test', 'worker'])
parser.add_argument('worker_flags', nargs=argparse.REMAINDER, help='Flags passed to the worker command.')
args = parser.parse_args()
if args.worker_flags and args.command != 'worker':
    parser.error('extra flags are only supported with the worker command')
env = dict(os.environ)
app_config = env.get('RHYTHM_CONFIG')
if app_config:
    env['RHYTHM_CONFIG'] = str(Path(app_config).absolute())
os.chdir(ROOT)
config = ROOT / '.local/database.env'
if not app_config and not env.get('DATABASE_URL'):
    if not config.is_file() or config.stat().st_mode & 0o077:
        raise SystemExit('Provide RHYTHM_CONFIG, DATABASE_URL or a private .local/database.env (chmod 600).')
    for line in config.read_text().splitlines():
        if line.startswith('DATABASE_URL='):
            env['DATABASE_URL'] = line.split('=', 1)[1]
if not app_config and not env.get('DATABASE_URL'):
    raise SystemExit('Set DATABASE_URL or select a PostgreSQL profile with RHYTHM_CONFIG.')
env.setdefault('GOCACHE', '/tmp/rhythm-go-cache')
integrations = ROOT / '.local/integrations.env'
if args.command == 'start' and integrations.is_file():
    if integrations.stat().st_mode & 0o077:
        raise SystemExit('Expected private .local/integrations.env (chmod 600).')
    allowed = {'DEEPSEEK_API_KEY', 'OPENAI_API_KEY', 'TELEGRAM_BOT_TOKEN'}
    if not app_config:
        allowed.update({'AI_PROVIDER', 'DEEPSEEK_MODEL', 'OPENAI_MODEL', 'AI_TIMEOUT_SECONDS',
                        'AI_HOURLY_LIMIT', 'PUBLIC_URL'})
    for line in integrations.read_text().splitlines():
        name, separator, value = line.partition('=')
        if separator and name in allowed:
            env.setdefault(name, value)
# Only manage this project's known local cluster; remote URLs are never managed.
cluster = ROOT / '.local/postgres'
if cluster.is_dir() and '@127.0.0.1:55432/' in env.get('DATABASE_URL', ''):
    pg_ctl = shutil.which('pg_ctl') or '/opt/homebrew/opt/postgresql@16/bin/pg_ctl'
    if not Path(pg_ctl).is_file():
        raise SystemExit('PostgreSQL 16 binaries are required; see docs/postgresql.md.')
    status = subprocess.run([pg_ctl, '-D', str(cluster), 'status'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if status.returncode != 0:
        subprocess.run([pg_ctl, '-D', str(cluster), '-l', str(ROOT / '.local/postgres.log'), '-o', f'-h 127.0.0.1 -p 55432 -k {ROOT / ".local/run"}', '-w', 'start'], check=True)
if args.command == 'test':
    # An explicit test DSN is required; never transform a production URL silently.
    if not env.get('RHYTHM_TEST_DATABASE_URL'):
        raise SystemExit('Set RHYTHM_TEST_DATABASE_URL to a database ending in _test.')
    command = ['go', '-C', 'backend', 'test', '-race', './...']
elif args.command == 'worker':
    command = ['go', 'run', './backend/cmd/workout-worker', *args.worker_flags]
elif args.command in ('migrate', 'status'):
    command = ['go', 'run', './backend/cmd/db', args.command]
else:
    # This launcher promises PostgreSQL. A partial YAML profile without a DSN
    # must fail before the server can open a file store. Status is read-only.
    if app_config and not env.get('DATABASE_URL'):
        subprocess.run(['go', 'run', './backend/cmd/db', 'status'], env=env,
                       stdout=subprocess.DEVNULL, check=True)
    command = ['go', 'run', './backend/cmd/server']
os.execvpe(command[0], command, env)
