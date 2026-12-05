# Isolated release verification and native bundle

`make qa-release` runs the complete release gate. It requires Go 1.25, cached Go modules, Node.js 24/npm, Python 3.11+, PostgreSQL **16**, and an installed Chrome channel. Install the locked Playwright and ESLint packages with `npm ci --ignore-scripts` and warm the offline build cache with `go -C backend mod download`. Missing PostgreSQL/browser prerequisites fail the gate; there is no reduced mode that reports release success. Staticcheck runs when installed and is explicitly reported as unavailable otherwise.

```sh
make qa-release QA_ARGS='--pg-bin /opt/homebrew/opt/postgresql@16/bin --evidence-dir /tmp/rhythm-release-evidence-new'
```

The evidence directory must be new. `source-manifest.json` records SHA-256 per allowlisted portable source/configuration file and a canonical aggregate fingerprint before testing; `source-manifest-after.json` must match after testing and cleanup. Any added, removed, or changed covered file fails QA. `result.json` records `sourceSHA256` and `sourceUnchanged: true` only for a successful stable run. Coverage includes `backend/`, `database/`, `frontend/`, `scripts/`, `deploy/` source/assets plus Go/npm manifests and root build/deployment configuration; the two CI/CD workflow files and the ESLint configuration are included. Tooling caches, generated evidence and iOS are outside this scope. Every eligible file under `frontend/static/` is covered regardless of extension or nested directory name, matching its `go:embed static` input boundary; names starting with `.` or `_` are excluded there. iOS platform verification needs separate evidence. Keep covered files stable throughout the gate. Omit it for a unique `/tmp/rhythm-release-evidence-*` directory. Configure Playwright with `--playwright-module /absolute/path/to/playwright` (or `PLAYWRIGHT_MODULE`). The default resolves the project’s installed `playwright` package. Ports **18081** (application) and **55440** (PostgreSQL) must be free. `--pg-port` changes only the disposable database port; account and first-run acceptance require application port 18081. Coordinate with anyone running local acceptance before starting the gate. It never stops an existing server to take a port.

The gate creates a unique temporary PostgreSQL cluster, loopback-only trust authentication, and two synthetic databases ending in `_test`: one for Go integration tests and one for application acceptance. It runs these stages sequentially:

1. `go -C backend test -race -count=1 ./...`, `go -C backend vet ./...`, and `staticcheck ./backend/...` when installed.
2. `npm test`, `npm run check`, and `python3 -m unittest discover -s scripts -p 'test_*.py'`.
3. `go run ./backend/cmd/rat -json`, build the server, apply migrations with `go run ./backend/cmd/db migrate`, and check PostgreSQL application health.
4. Browser suites cover first use, accounts, plans, diaries, history, imports, habits, weekly goals and trends, exercise media, nutrition, AI and the signed Telegram Mini App. The Mini App suite compares desktop/mobile navigation and the populated mobile web and Telegram views. See `BROWSER_SUITES` in [the release gate](../scripts/qa.py) for the executable list. Each suite writes its own evidence directory.

The AI suite uses explicit browser response fixtures. This gate does not establish live-provider availability or clinical efficacy. RAT measures its documented in-process synthetic scope.

Commands receive an allowlisted environment. The gate does not read `.local`, `.data`, environment files, existing databases, inherited database URLs, provider keys, bot tokens, session secrets, proxy settings, `GOFLAGS`, `NODE_OPTIONS`, or `PYTHONPATH`. HOME and temporary files are isolated. Only PATH, explicitly selected Playwright, and Go/staticcheck cache locations carry across. Go uses `GOPROXY=off`, `GOTOOLCHAIN=local`, and `GOENV=off`; the Makefile passes the current `go env GOMODCACHE` to the isolated build. The default build and Staticcheck caches are `/tmp/rhythm-go-cache` and `/tmp/rhythm-staticcheck-cache`. Populate the module cache separately if dependencies are unavailable.

Every foreground command has a deadline. On failure, timeout, SIGINT, or SIGTERM, the runner stops its owned process groups and PostgreSQL cluster, then removes fixture data. It never terminates another invocation's application or database. Logs, screenshots, browser reports, RAT JSON output, and `result.json` remain in the evidence directory after fixture cleanup. `result.json` says `passed: true` only after every mandatory stage and cleanup succeeds. Read the failing stage's log; command lines and database DSNs are not echoed. A failed run is not release approval. Script unit tests can be run independently using the Python command above; they do not replace acceptance.

## Build a native release

After successful release QA:

```sh
make release OUTPUT=/tmp/rhythm-linux-amd64-new
cd /tmp/rhythm-linux-amd64-new
shasum -a 256 -c SHA256SUMS
```

`python3 scripts/release.py --output /absolute/new/path` is equivalent. An existing file, directory, or symlink destination is rejected. Failed builds remove only the newly created destination. This command only produces a reviewable artifact; it does not deploy, migrate a live database, switch symlinks, restart services, or create a Git commit.

The allowlist contains Linux amd64 `rhythm`, `rhythm-db`, `rhythm-bot` and `rhythm-workout-worker` (`CGO_ENABLED=0`, `-trimpath`, stripped symbols, `-buildvcs=false`), `SHA256SUMS`, and these files under `deploy/`:

- `backup.sh`
- `backup.py` (копируется из `scripts/backup.py`, требует Python 3.11+ на VPS)
- `nginx.conf.template`, `nginx-bootstrap.conf.template`
- `rhythm.service`, `rhythm-bot.service`, `rhythm-migrate.service`, `rhythm-workout-worker.service`
- `rhythm-backup.service`, `rhythm-backup.timer`
- `rhythm-certbot.service`, `rhythm-certbot.timer`

No repository metadata, environment files, dumps, caches, fixtures, test outputs, or arbitrary working-tree files are copied. The static application assets and migrations are embedded in the binaries. Source deployment files must be regular files without symlink redirection. The Go build works from a source export without `.git`. SHA256SUMS covers every bundle file except itself; verify it after transfer. Checksums establish integrity against the manifest, not authenticity; distribute it through the trusted release channel.

Follow [the VPS runbook](vps-deployment.md) for the reviewed deployment: back up PostgreSQL, install the bundle in a new `/opt/rhythm/releases/<timestamp>` directory, verify checksums, atomically switch `/opt/rhythm/current`, explicitly run `rhythm-migrate`, restart `rhythm`, and verify health. The `deploy/backup.sh` path matches the installed systemd unit. Keep the previous release for application rollback; database restore and migration compatibility require their own reviewed decision. The builder intentionally omits production secrets: `/etc/rhythm/app.env` remains provisioned separately.

The bundle contains four binaries, twelve deployment files and their `SHA256SUMS` manifest (16 entries). Enable `rhythm-bot.service` separately following [Telegram operations](telegram-product.md); provision its required runtime configuration through the private environment file. Building the bundle never reads Telegram credentials or starts polling.

For automated delivery and installation on the native VPS, follow the [CD runbook](vps-cd.md).

## Проверка Compose через HTTPS

Из корня проекта выполните `make compose-check`. Нужны Python 3, работающий локальный Docker Engine с Unix-сокетом, плагины Buildx и Docker Compose версии 2.24.4 или новее. При первой сборке Docker скачивает публичные образы и зависимости Go. При запуске через VM каталог проекта должен быть доступен для bind mount.

Команда собирает штатный Dockerfile, поднимает `compose.yaml` в отдельном проекте со случайным именем и генерирует временные пароли. Внешний порт Caddy привязан к `127.0.0.1`. Клиент проверяет сертификат для `localhost` по CA этого экземпляра Caddy. Тест сверяет все версии Goose, открывает главную и API, импортирует тренировку, дожидается воркера и повторяет запрос. В PostgreSQL должны остаться одно опубликованное событие outbox и одна обработка задания.

После прогона удаляются контейнеры, сеть, тома и локальные теги образов тестового проекта. Базовые образы и общий кэш сборки остаются в Docker. Для сохранения отчёта укажите новый файл в существующем каталоге.

```sh
make compose-check COMPOSE_CHECK_ARGS="--result /tmp/ritm-compose-check.json"
```

В GitHub Actions отчёт успешной проверки входит в артефакт `product-test-results`.
