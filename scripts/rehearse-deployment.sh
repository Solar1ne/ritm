#!/usr/bin/env bash
# Exercise the production installer on a disposable GitHub-hosted VM.
# The runner is discarded after this job; this script never cleans up an existing deployment.
set -euo pipefail
shopt -s nullglob
die() { echo "Deployment rehearsal: $*" >&2; exit 1; }

[[ $# == 1 ]] || die 'expected one release archive path'
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && $EUID == 0 ]] ||
    die 'requires root on a disposable GitHub-hosted Actions runner'
[[ $(uname -sm) == 'Linux x86_64' && $(ps -p 1 -o comm=) == systemd ]] || die 'requires Linux amd64 with systemd'
source /etc/os-release
[[ $ID == ubuntu && $VERSION_ID == 24.04 ]] || die 'requires Ubuntu 24.04'

root=/opt/rhythm
installer=/usr/local/sbin/rhythm-install-release
backups=/var/backups/rhythm
for path in "$root" "$installer" "$backups" /etc/rhythm /var/lib/rhythm /var/lib/rhythm-update /run/systemd/system/rhythm-update.service.d; do
    [[ ! -e $path && ! -L $path ]] || die "existing path $path"
done
if getent passwd rhythm >/dev/null || getent group rhythm >/dev/null; then die 'existing rhythm identity'; fi
units=(rhythm rhythm-migrate rhythm-workout-worker rhythm-backup)
for unit in "${units[@]}" rhythm-update; do
    [[ $(systemctl show -p LoadState --value "$unit.service") == not-found ]] || die "existing $unit.service"
    [[ ! -e /etc/systemd/system/$unit.service.d && ! -L /etc/systemd/system/$unit.service.d ]] || die 'existing unit override'
done

archive=$(realpath -- "$1")
name=$(basename "$archive")
[[ $name =~ ^ritm-(v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*))-linux-amd64\.tar\.gz$ ]] || die 'unexpected release filename'
tag=${BASH_REMATCH[1]}
# The failed candidate must be newer, including when rehearsing v0.0.0.
bad_tag=$(python3 -c 'import sys; print(f"v{int(sys.argv[1]) + 1}.0.0")' "${BASH_REMATCH[2]}")
read -r digest recorded_name < "$archive.sha256"
[[ $recorded_name == "$name" && $digest =~ ^[0-9a-f]{64}$ ]] || die 'invalid checksum sidecar'
repo=$(cd -- "$(dirname -- "$0")/.." && pwd)
systemctl start postgresql@16-main.service
postgres() { runuser -u postgres -- psql -X -qAt -h /var/run/postgresql -p 5432 -U postgres --set=ON_ERROR_STOP=1 -d postgres -c "$1"; }
[[ $(postgres "SELECT current_setting('server_version_num')::int / 10000") == 16 ]] || die 'expected PostgreSQL 16'
[[ $(postgres "SELECT EXISTS(SELECT FROM pg_database WHERE datname='rhythm') OR EXISTS(SELECT FROM pg_roles WHERE rolname='rhythm')") == f ]] || die 'existing database or role'
[[ -z $(ss -H -ltn 'sport = :8080') ]] || die 'port 8080 already in use'

report_failure() {
    if (( $1 != 0 )); then
        echo '::error file=scripts/rehearse-deployment.sh::Deployment rehearsal failed on disposable runner.' >&2
        journalctl --boot --no-pager -n 35 -u rhythm-update.service -u rhythm-migrate.service \
            -u rhythm-backup.service -u rhythm.service -u rhythm-workout-worker.service >&2 || true
    fi
}
trap 'report_failure "$?"' EXIT

# Stage the first release before there is an application database or service.
install -d -m 0755 "$root/releases"
install -m 0600 "$archive" "$root/rehearsal.tar.gz"
install -m 0755 "$repo/deploy/native/install-release.py" "$installer"
(umask 077; "$installer" --stage-initial --tag "$tag" --archive "$root/rehearsal.tar.gz" --sha256 "$digest")
[[ $(readlink -f "$root/current") == "$root/releases/$tag" ]] || die 'initial staging did not select the verified release'
(cd "$root/current" && sha256sum --quiet --strict --check SHA256SUMS)
echo 'PASS initial installation before database and service provisioning'

# Give this fixture a separate previous release so the normal update exercises
# an actual cutover to the exact version that was built for publication.
mv -T "$root/releases/$tag" "$root/releases/bootstrap"
ln -sfnT "$root/releases/bootstrap" "$root/current"
useradd --system --user-group --home-dir /var/lib/rhythm --no-create-home --shell /usr/sbin/nologin rhythm
install -d -m 0700 -o rhythm -g rhythm /var/lib/rhythm
install -d -m 0700 -o postgres -g postgres "$backups"
install -d -m 0750 -g rhythm /etc/rhythm
install -m 0640 -g rhythm "$repo/deploy/native/app.yml" /etc/rhythm/app.yml
(umask 077; printf '%s\n' 'RHYTHM_CONFIG=/etc/rhythm/app.yml' > /etc/rhythm/app.env)
postgres 'CREATE ROLE rhythm LOGIN'
postgres 'CREATE DATABASE rhythm OWNER rhythm'
for unit in "${units[@]}"; do
    install -m 0644 "$root/current/deploy/$unit.service" "/etc/systemd/system/$unit.service"
done
systemctl daemon-reload
systemctl start rhythm-migrate.service
systemctl start rhythm.service
curl --noproxy '*' -fsS --max-time 5 --retry 8 --retry-connrefused --retry-delay 1 http://127.0.0.1:8080/api/health |
    jq -e '.status == "ok" and .storage == "postgresql"' >/dev/null
sql() { runuser -u rhythm -- psql -X -qAt -h /var/run/postgresql -p 5432 -U rhythm --set=ON_ERROR_STOP=1 -d rhythm -c "$1"; }
sql "CREATE TABLE deploy_rehearsal(value text NOT NULL); INSERT INTO deploy_rehearsal VALUES ('before_cutover')"

# Record the migration boundary inside this fixture so the backup's contents prove ordering.
install -d /etc/systemd/system/rhythm-migrate.service.d
cat > /etc/systemd/system/rhythm-migrate.service.d/fixture.conf <<'UNIT'
[Service]
ExecStartPost=/usr/bin/psql -X -q --set=ON_ERROR_STOP=1 -d rhythm -c "INSERT INTO deploy_rehearsal VALUES ('after_cutover')"
UNIT
# Use the real update unit, including its sandbox and recovery hook. Replace
# only channel discovery with the exact archive produced by this CI job.
install -m 0644 "$repo/deploy/native/rhythm-update.service" /etc/systemd/system/rhythm-update.service
install -d -m 0755 /run/systemd/system/rhythm-update.service.d
cat > /run/systemd/system/rhythm-update.service.d/fixture.conf <<'UNIT'
[Unit]
ConditionPathExists=
[Service]
EnvironmentFile=/opt/rhythm/rehearsal.env
ExecStart=
ExecStart=/usr/local/sbin/rhythm-install-release --tag ${CANDIDATE} --expect-current ${PREVIOUS} --archive /opt/rhythm/rehearsal.tar.gz --sha256 ${DIGEST}
UNIT
systemctl daemon-reload
deploy() {
    printf 'CANDIDATE=%s\nPREVIOUS=%s\nDIGEST=%s\n' "$1" "$2" "$digest" > "$root/rehearsal.env" &&
        systemctl start rhythm-update.service
}
serving() {
    [[ $(readlink -f "$root/current") == "$root/releases/$tag" ]]
    systemctl is-active --quiet rhythm.service
    systemctl is-active --quiet rhythm-workout-worker.service
    systemctl is-enabled --quiet rhythm-workout-worker.service
    curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1:8080/api/health | jq -e '.status == "ok" and .storage == "postgresql"' >/dev/null
    [[ ! -e $root/.deploy-pending.json ]]
}
deploy "$tag" bootstrap
serving
dumps=("$backups"/*.dump)
[[ ${#dumps[@]} == 1 ]] || die 'expected one pre-migration dump'
saved=$(runuser -u postgres -- pg_restore --data-only --table=deploy_rehearsal --file=- "${dumps[0]}")
grep -Fxq before_cutover <<< "$saved" || die 'pre-migration record missing from backup'
if grep -Fxq after_cutover <<< "$saved"; then die 'backup was taken after migration'; fi
migrations=$(sql "SELECT count(*) FROM deploy_rehearsal WHERE value='after_cutover'")
(( migrations > 0 )) || die 'fixture migration did not run'
deploy "$tag" "$tag"
repeated=("$backups"/*.dump)
[[ ${#repeated[@]} == 1 && $(sql "SELECT count(*) FROM deploy_rehearsal WHERE value='after_cutover'") == "$migrations" ]] || die 'retry repeated a backup or migration'
echo 'PASS cutover, PostgreSQL backup ordering and idempotent retry'

# Only the failed candidate's API startup is refused; recovery uses the actual previous binaries.
cat > "$root/rehearsal-reject-start" <<FAULT
#!/bin/sh
if [ /opt/rhythm/current -ef /opt/rhythm/releases/$bad_tag ]; then
    touch /var/lib/rhythm/rehearsal-fault-observed
    exit 1
fi
FAULT
chmod 0755 "$root/rehearsal-reject-start"
install -d /etc/systemd/system/rhythm.service.d
printf '[Service]\nExecStartPre=/opt/rhythm/rehearsal-reject-start\n' > /etc/systemd/system/rhythm.service.d/fixture.conf
systemctl daemon-reload
if deploy "$bad_tag" "$tag"; then die 'broken candidate reported success'; fi
[[ -f /var/lib/rhythm/rehearsal-fault-observed ]] || die 'candidate did not reach injected fault'
serving
echo 'PASS failed startup restored the serving release and its workout worker'
