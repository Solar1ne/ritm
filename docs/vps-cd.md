# Выпуск и обновление «Ритма» на VPS

Push в ветку запускает пять проверок в GitHub Actions. Для выпуска команда ставит тег вида `v1.2.3` на выбранный коммит. GitHub повторяет проверки, репетирует установку и откат на Ubuntu 24.04 и публикует **тот самый архив**, который прошёл репетицию. На подключённом VPS таймер systemd получает новую версию по исходящему HTTPS. Для работы канала достаточно доступа на чтение к публичным GitHub Releases. [CI](../.github/workflows/api-contract.yml) · [Публикация](../.github/workflows/release.yml) · [Релизы](https://github.com/Solar1ne/ritm/releases).

Задание iOS запускает тесты Swift-пакета, собирает приложение и выполняет UI-тесты на iPhone Simulator. Результаты XCTest доступны в артефакте `ios-test-results`. На Mac с Xcode 16 или новее и установленным симулятором iPhone под iOS 17 или новее выполните следующие команды. Скрипт создаёт временное файловое хранилище и запускает API на свободном порту 18085. Для повторного запуска укажите новый каталог результатов.

```sh
swift test --package-path mobile/ios/RhythmCore
python3 scripts/ios_check.py --evidence-dir /tmp/ritm-ios-check
```

Сборка защиты работает на VPS в Астане. На 5 декабря проверены публичный HTTPS, PostgreSQL, API, воркер и бот. [Стенд](https://83.141.100.252/) · [Версия, контрольные суммы и активные службы](prototype/tests/evidence/release-v4.json). Следующая инструкция предназначена для отдельного чистого сервера. При переносе существующих пользователей сначала восстановите выбранную копию в отдельной БД и проверьте данные по [политике резервирования](database-backups.md).

## Первый запуск на чистом VPS

Требуются Ubuntu 24.04 **amd64**, systemd, локальная PostgreSQL 16 и архив выбранной версии. Архив можно собрать из исходников или получить из опубликованного GitHub Release. До подключения по SSH сверьте отпечаток ключа через консоль провайдера. Команды ниже выполняет администратор на новом сервере. Для установки служебных программ используйте доверенную копию этой версии репозитория. Размещайте приватную конфигурацию только на сервере.

1. Подготовьте отдельную роль, БД и каталоги. В этой конфигурации PostgreSQL проверяет системного пользователя через локальный Unix-сокет (peer).

   ```bash
   sudo apt-get update
   sudo apt-get install -y postgresql-16 python3 curl jq ca-certificates
   sudo systemctl enable --now postgresql@16-main.service
   sudo useradd --system --user-group --home-dir /var/lib/rhythm --no-create-home --shell /usr/sbin/nologin rhythm
   sudo -u postgres createuser --no-superuser --no-createdb --no-createrole rhythm
   sudo -u postgres createdb --owner=rhythm rhythm
   sudo install -d -m 0755 /opt/rhythm /opt/rhythm/releases
   sudo install -d -o root -g rhythm -m 0750 /etc/rhythm
   sudo install -d -o rhythm -g rhythm -m 0700 /var/lib/rhythm
   sudo install -d -o postgres -g postgres -m 0700 /var/backups/rhythm
   sudo install -o root -g root -m 0600 /dev/null /etc/rhythm/app.env
   sudo install -o root -g rhythm -m 0640 deploy/native/app.yml /etc/rhythm/app.yml
   sudoedit /etc/rhythm/app.yml /etc/rhythm/app.env
   ```

   В `/etc/rhythm/app.env` укажите путь к профилю. Здесь же задаются секреты интеграций, которые читает systemd.

   ```ini
   RHYTHM_CONFIG=/etc/rhythm/app.yml
   ```

   В `/etc/rhythm/app.yml` задайте `server.public_url` равным вашему фактическому публичному HTTPS-адресу. В [профиле VPS](../deploy/native/app.yml) указан Unix-сокет PostgreSQL и доверенный локальный прокси. На прокси настройте TLS, установку заголовка `X-Real-IP` и передачу запросов на `127.0.0.1:8080`. Для этого профиля оставьте адрес API `127.0.0.1:8080`, который используют прокси и проверка здоровья при обновлении. Файл YAML доступен для чтения группе `rhythm` и сохраняется между релизами. [Шаблон Nginx](../deploy/native/nginx.conf.template).

   На существующем сервере с более старым бинарником сохраните рабочие переменные в `app.env` на период возможного отката. После перехода на версию с поддержкой YAML удалите перенесённые значения из окружения при плановом перезапуске. Непустая переменная имеет приоритет над одноимённой настройкой файла.

2. Из корня проверенной копии репозитория установите инструменты администратора. Они обновляются вручную при изменении механизма деплоя. Устанавливаемый релиз содержит исполняемые файлы приложения, воркера, бота и Goose CLI проекта, а также файлы для эксплуатации.

   ```bash
   sudo install -o root -g root -m 0755 deploy/native/install-release.py /usr/local/sbin/rhythm-install-release
   sudo install -o root -g root -m 0755 deploy/native/pull-release.py /usr/local/sbin/rhythm-pull-release
   sudo install -o root -g root -m 0644 deploy/native/rhythm-update.{service,timer} /etc/systemd/system/
   ```

3. Выберите один источник архива. Для версии защиты из ветки `boss-3-prototype` используйте блок **«Архив сборки защиты v0.0.4 из исходников»** ниже. Для опубликованного GitHub Release задайте `TAG` равным его тегу и выполните следующий блок в Bash. Установщик проверяет контрольную сумму, состав архива и пригодность сервера для первой установки.

   ```bash
   (
     set -euo pipefail
     : "${TAG:?задайте TAG по странице GitHub Releases}"
     name="ritm-$TAG-linux-amd64.tar.gz"
     asset_dir=$(mktemp -d)
     api="https://api.github.com/repos/Solar1ne/ritm/releases/tags/$TAG"
     curl -fsSL --proto '=https' --proto-redir '=https' "$api" -o "$asset_dir/release.json"
     asset=$(jq -ce --arg tag "$TAG" --arg name "$name" '
       select(.tag_name == $tag and .draft == false and .prerelease == false)
       | [.assets[] | select(.name == $name and .state == "uploaded")] | select(length == 1) | .[0]
     ' "$asset_dir/release.json")
     digest=$(jq -er '.digest | select(test("^sha256:[0-9a-f]{64}$")) | ltrimstr("sha256:")' <<< "$asset")
     curl -fL --proto '=https' --proto-redir '=https' "$(jq -er .browser_download_url <<< "$asset")" -o "$asset_dir/$name"
     sudo install -d -m 0700 /var/lib/rhythm-update
     sudo install -o root -g root -m 0600 "$asset_dir/$name" "/var/lib/rhythm-update/$name"
     sudo /usr/local/sbin/rhythm-install-release --stage-initial --tag "$TAG" \
       --archive "/var/lib/rhythm-update/$name" --sha256 "$digest"
   )
   ```

   **Архив сборки защиты v0.0.4 из исходников.** Выполните шаги 1 и 2. Затем соберите пакет по инструкции защиты и перенесите файл `ritm-v0.0.4-linux-amd64.tar.gz` на новый сервер. Следующие команды выполняются в каталоге с архивом и завершают шаг 3. Установщик сверит SHA-256 и внутренний манифест перед созданием `/opt/rhythm/current`. После этого выполните шаг 4. [Сборка пакета](prototype/README.md#как-собрать-тот-же-linux-пакет) · [Контрольная сумма на рабочем VPS](prototype/tests/evidence/release-v4.json)

   ```bash
   TAG=v0.0.4
   name="ritm-${TAG}-linux-amd64.tar.gz"
   digest=f634d0507646b8076939893d969091f1c33c9e67f24b98d4cded3b46636bc898
   sudo install -d -m 0700 /var/lib/rhythm-update
   sudo install -o root -g root -m 0600 "$name" "/var/lib/rhythm-update/$name"
   sudo /usr/local/sbin/rhythm-install-release --stage-initial --tag "$TAG" \
     --archive "/var/lib/rhythm-update/$name" --sha256 "$digest"
   ```

4. Установите службы из проверенного релиза, выполните миграции, затем запустите API, воркер импорта и ежедневное резервирование. Перед открытием доступа убедитесь, что health возвращает `ok` и `postgresql`, свежий дамп создан и адрес снаружи отвечает по HTTPS. При первом запуске бота выполните [настройку Telegram](telegram-product.md).

   ```bash
   sudo install -m 0644 /opt/rhythm/current/deploy/rhythm{,-migrate,-workout-worker,-backup,-bot}.service /etc/systemd/system/
   sudo install -m 0644 /opt/rhythm/current/deploy/rhythm-backup.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl start rhythm-migrate.service
   sudo systemctl enable --now rhythm.service rhythm-workout-worker.service rhythm-backup.timer
   curl -fsS http://127.0.0.1:8080/api/health | jq -e '.status == "ok" and .storage == "postgresql"'
   sudo systemctl start rhythm-backup.service
   sudo -u postgres ls -lt /var/backups/rhythm
   ```

## Проверка первого входа по HTTPS

При первом открытии браузер одновременно запрашивает модули JavaScript и стили. Nginx даёт одному HTTP/2-соединению 32 потока. Публичные ресурсы используют отдельный лимит в 256 параллельных запросов на IP. Для API и входа остаётся общий лимит в 20 параллельных запросов на IP, а также отдельные ограничения частоты. Эти значения задаёт [шаблон Nginx](../deploy/native/nginx.conf.template).

Чтобы проверить путь через работающий прокси, запустите команду из корня проекта с установленными зависимостями Playwright, Chrome и WebKit. Она открывает «Мои встречи» в чистом гостевом сеансе каждого браузера и проверяет, что форма входа доступна и файлы интерфейса загрузились.

```sh
RHYTHM_URL=https://83.141.100.252 node scripts/public-boot-check.mjs
```

## Включение автоматических обновлений

После проверки первого запуска зарегистрируйте текущую версию. На уже работающем VPS сначала проверьте владельца и назначение `/opt/rhythm/current`, конфигурацию служб, рабочий бэкап и совместимость схемы. Если исторический каталог называется по дате, оператор задаёт нижнюю границу вручную по фактически установленной версии.

```bash
sudo /usr/local/sbin/rhythm-pull-release init --floor "$TAG"
sudo systemctl start rhythm-update.service
sudo systemctl enable --now rhythm-update.timer
systemctl list-timers rhythm-update.timer
journalctl -u rhythm-update.service -n 40 --no-pager
```

Таймер проверяет канал через две минуты после загрузки, затем каждые пять минут после завершения предыдущего запуска с дополнительной задержкой до 30 секунд. Подходит последний стабильный GitHub Release, опубликованный **после подключения** и с номером выше записанной версии. При нескольких выпусках между проверками сервер может сразу получить новейший. Миграции Goose должны поддерживать весь путь обновления. Доступ на создание релизов и тегов `v*` следует предоставить только ответственным за выпуск. [Таймер](../deploy/native/rhythm-update.timer) · [Выбор релиза и проверка SHA-256](../deploy/native/pull-release.py).

## Что происходит при выпуске

1. Ответственный выбирает следующий свободный тег `vX.Y.Z` и публикует его на проверенном коммите. В Actions проверьте пять заданий вызванного CI и результат `publish`. В Release появятся `ritm-vX.Y.Z-linux-amd64.tar.gz` и одноимённый файл `.sha256`.
2. VPS проверяет SHA-256 обоих файлов по метаданным GitHub и сверяет архив с контрольной суммой из файла. Установщик проверяет 16 файлов по внутреннему манифесту, берёт блокировку и записывает журнал с текущей версией и состоянием служб.
3. Установщик останавливает API, воркер и ранее работавшего бота. Служба бэкапа создаёт свежий дамп в `/var/backups/rhythm`. Установщик читает его через `pg_restore`, атомарно меняет символьную ссылку `current`, запускает Goose и службы. Во время этих операций возможен перерыв в обслуживании.
4. Успех требует трёх последовательных проверок работающих процессов из нового каталога и ответа API с PostgreSQL. Повтор для уже активной версии проверяет её состояние. Результат установки фиксируется в системном журнале и приватном файле `/var/lib/rhythm-update/channel.json`. [Установщик](../deploy/native/install-release.py).

В задании CI для Ubuntu сценарий проверяет сначала выключенный бот, затем явное включение через systemd, обновление работающего polling-процесса и откат после сбоя API. Отдельный HTTPS-сервис на loopback отвечает на запросы собранного бинарника с одноразовым тестовым токеном. Проверки сверяют путь запущенного процесса, новое обращение за обновлениями, содержимое конфигурации и права 0600 на `app.env`. [Сценарий репетиции](../scripts/rehearse-deployment.sh)

## Если выпуск не запустился

При ошибке установщик возвращает предыдущие бинарники и запускает прежние службы. После прерывания процесса следующий запуск сначала восстанавливает службы по журналу. Схема может уже содержать новые миграции, поэтому при выпуске требуется совместимость со старой версией приложения. Восстановление данных из бэкапа выполняют отдельно с учётом записей, поступивших после создания копии. По умолчанию дампы находятся на том же диске. Порядок внешнего копирования и проверочного восстановления описан в [политике бэкапов](database-backups.md).

```bash
readlink -f /opt/rhythm/current
systemctl status rhythm rhythm-workout-worker rhythm-update --no-pager
sudo journalctl -u rhythm-update -u rhythm-backup -u rhythm-migrate --since today
curl -fsS http://127.0.0.1:8080/api/health
sudo cat /var/lib/rhythm-update/channel.json
```

При записи `pending` или ручной смене `current` автоматическая установка приостанавливается. После проверки работающей версии, данных и журналов администратор выполняет `sudo /usr/local/sbin/rhythm-pull-release init --floor "$TAG" --reset` с подтверждённой нижней границей версии. Этот шаг открывает приём **будущих** публикаций. Для исправления сбойного выпуска команда выпускает новый тег.
