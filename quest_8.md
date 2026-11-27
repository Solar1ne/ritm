# Квест 8. Фоновый импорт тренировок в «Ритме»

Занятие 21 ноября 2026 года. Очно работали Лепехов Александр Александрович и Карагюлян Армен Андраникович. Дата проверки — 28 ноября 2026 года.

Пользователь загружает CSV или TCX в разделе «Моё движение». Он может закрыть страницу, пока Go-воркер разбирает файл. При следующем открытии страницы пользователь видит число добавленных тренировок и дубликатов или причину отказа. [Код решения на GitHub](https://github.com/Solar1ne/ritm/tree/quest-8-workout-import-outbox) · [Полный протокол прогона](https://github.com/Solar1ne/ritm/blob/quest-8-workout-import-outbox/docs/evidence/quest-8-2026-11-28/result.json)

## Как повторить защиту

Из корня этой ветки запустите одну команду. Требуются Go 1.25+, Python 3 и PostgreSQL 16 с утилитами сервера и клиента. На новой машине Go скачает зависимости при первой сборке. Команду выполняют от обычного пользователя.

```sh
make quest-8-check
```

Стенд поднимает отдельную PostgreSQL с приватным Unix-сокетом и API на свободном порту localhost. Он создаёт тестовый дневник и запускает отдельные процессы relay и воркеров. Перед каждым сценарием строка `expected` описывает ожидание. Строки `enqueued`, `published`, `worker`, `reclaimed` и `verified` показывают фактические переходы. В конце появится `PASS Quest 8` и путь к `result.json`. Рядом сохраняются журналы процессов. Стенд сам останавливает процессы и удаляет временную БД.

Если PostgreSQL 16 находится вне стандартного пути, передайте каталог утилит через `make quest-8-check QUEST_ARGS="--pg-bin $(pg_config --bindir)"`. Для короткой защиты можно независимо показать каждый сценарий. Каждая команда создаёт свой чистый стенд.

```sh
make quest-8-check QUEST_ARGS="--scenario normal"
make quest-8-check QUEST_ARGS="--scenario crash"
make quest-8-check QUEST_ARGS="--scenario stale"
make quest-8-check QUEST_ARGS="--scenario outbox"
```

## Что происходит с заданием

Очередь расположена в PostgreSQL, где уже хранится дневник. Это позволяет зафиксировать тренировки и итог задания одним `COMMIT`. Отдельный внешний брокер для этого сценария не требуется.

| Состояние | Что сохранено и кто продолжает |
|---|---|
| `pending` | API проверил сессию, размер, формат и ревизию. Файл и событие outbox записаны. Клиент получил `202 Accepted`, `jobId` и путь для чтения статуса в заголовке `Location`. |
| `queued` | Relay опубликовал задание в очередь PostgreSQL и проставил `published_at`. Обе записи входят в одну транзакцию. |
| `processing` | Воркер забрал задание, увеличил `attempt`, получил новый `claim_token` и срок владения `lease_until`. Запрос с `FOR UPDATE SKIP LOCKED` выбирает доступную строку. После фиксации захвата воркер разбирает файл без удержания транзакции. |
| `done` | В одной транзакции сохранены изменения текущего дневника, числа `imported` и `duplicates`, а также `process_count = 1`. Исходный файл удалён из строки задания. |
| `failed` | Для окончательной ошибки, например некорректного CSV, сохраняется `errorCode`. Пользователь видит ошибку в истории импорта. Частичные тренировки не записываются. |

`jobId` указывает на одно задание во всех попытках. В этой схеме одному заданию соответствует одно событие, поэтому `eventId` имеет то же значение. Исполнителя конкретной попытки определяют `worker_id`, `attempt` и закрытый `claim_token`. Статус и историю может читать владелец дневника. Повтор POST с тем же `requestId` и прежним телом возвращает прежнее задание, пока квитанция хранится. [Миграция](https://github.com/Solar1ne/ritm/blob/quest-8-workout-import-outbox/database/migrations/20261128090000_workout_import_outbox.sql) · [Операции PostgreSQL](https://github.com/Solar1ne/ritm/blob/quest-8-workout-import-outbox/backend/internal/postgresstore/import_jobs.go) · [Воркер](https://github.com/Solar1ne/ritm/tree/quest-8-workout-import-outbox/backend/cmd/workout-worker)

## Обычный запуск и две проверки сбоя

Ниже результаты одного общего прогона на тестовом дневнике. Каждый сценарий ставил новое задание с отдельным ID тренировки. Внутри каждого сценария повтор запроса постановки проверял идемпотентность. После остановки или задержки воркера повторной постановки не было.

| Прогон и `jobId` | Ожидание перед запуском | Что произошло в БД и журнале |
|---|---|---|
| Обычный · `7f068566-f0a3-438c-9ca3-c7b6e270507f` | Пока relay остановлен, файл ожидает. После публикации один воркер добавит тренировку. | `pending → queued → processing → done`. В журнале `normal-W1`, попытка 1. В дневнике было 0 тренировок, стала 1. |
| Остановка до сохранения · `24c0388a-07d3-42dc-990f-b766e37ddae2` | Первый процесс завершится сразу после захвата. После истечения lease второй заберёт тот же ID. | `crash-W1` завершился с кодом 75 на попытке 1. Данные ещё в очереди, `processCount=0`. Через 1,5 с задание стало доступно. `crash-W2` получил новый токен на попытке 2. Итог `done`, `processCount=1`, тренировок было 1, стало 2. |
| Запоздалый владелец · `85417e91-3c5e-46a2-a960-f57e41747466` | Первый воркер задержится на 7 с при lease 1,5 с. Второй успеет завершить то же задание. Запись первого будет отвергнута. | `stale-W2` завершил попытку 2, в дневнике стало 3 тренировки вместо 2. Затем `stale-W1` получил `stale_owner` и код 3. После этого проверены неизменность квитанции, ревизии и всего списка тренировок. |

Фрагмент журнала процесса для второго сбоя. Для компактности оставлены поля события, ID, исполнителя и попытки. Полный протокол содержит также состояние до и после каждого прогона.

```text
claimed      job_id=85417e91-3c5e-46a2-a960-f57e41747466 worker_id=stale-W1 attempt=1
claimed      job_id=85417e91-3c5e-46a2-a960-f57e41747466 worker_id=stale-W2 attempt=2
completed    job_id=85417e91-3c5e-46a2-a960-f57e41747466 worker_id=stale-W2 attempt=2 process_count=1
stale_owner  job_id=85417e91-3c5e-46a2-a960-f57e41747466 worker_id=stale-W1 attempt=1
```

Истечение lease открывает возможность повторной выдачи. Право применить результат проверяется отдельно: совпадают ID и токен, статус равен `processing`, время PostgreSQL ещё не достигло `lease_until`. Проверка повторяется при завершении транзакции с записью дневника. Если право утрачено, запись дневника также откатывается. Поэтому разбор файла может повториться, а применённый эффект остаётся один.

## Явный transactional outbox и границы сбоя

1. **Постановка.** В одной транзакции API вставляет файл и команду в `rhythm_workout_import_jobs` и событие с устойчивым ID в `rhythm_import_outbox`. Если вставка события завершается ошибкой, откатывается и задание. Если API завершился после `COMMIT`, но до отправки HTTP-ответа, повтор с исходным `requestId` находит ту же квитанцию.
2. **Публикация.** Relay выбирает неопубликованное событие, переводит задание в `queued` и обновляет `published_at` в той же БД. Откат оставляет событие ожидающим. Если процесс остановился после `COMMIT`, следующий relay увидит отметку публикации. Окно между подтверждением внешнего брокера и записью отметки здесь отсутствует.
3. **Применение результата.** После захвата возможны повторные попытки. Доступ к актуальному дневнику, итоговая проверка владения и перевод в `done` находятся в одной транзакции. Сохранённые параллельные правки других полей дневника учитываются при импорте.

**Дополнительный опыт с outbox.** Для задания `c40dfdfe-a60e-4379-b9f1-98b615fe7f24` временной роли relay разрешили перевод задания в очередь, но запретили обновление таблицы outbox. PostgreSQL вернул `permission denied for table rhythm_import_outbox` на `UPDATE … SET published_at`. Запрос статуса и чтение БД затем показали `pending`, `published=false`, `attempt=0`. Relay с штатными правами опубликовал событие. Повтор relay сохранил одну запись события. Воркер добавил четвёртую тренировку, `processCount=1`. Интеграционный тест отдельно прерывает вставку события в исходной транзакции и проверяет отсутствие задания после отката. [Проверки PostgreSQL](https://github.com/Solar1ne/ritm/blob/quest-8-workout-import-outbox/backend/internal/postgresstore/import_jobs_test.go)

## Команды для ручного показа

Для отдельного демонстрационного экземпляра запустите PostgreSQL и API по [README](https://github.com/Solar1ne/ritm/blob/quest-8-workout-import-outbox/README.md). Оставьте регулярный воркер выключенным, если хотите рассмотреть переходы вручную. В браузере создайте профиль и откройте **Моё движение → Импорт тренировок → Импортировать в фоне**. Ниже тот же путь через API. Нужны `curl` и `jq`. Команды создают новую синтетическую гостевую сессию на localhost.

```sh
base=http://127.0.0.1:8080
demo_dir=$(mktemp -d)
curl -fsS -c "$demo_dir/cookies" "$base/api/state" > "$demo_dir/state.json"
binding=$(jq -r '.sessionBinding' "$demo_dir/state.json")
rev=$(jq -r '.revision' "$demo_dir/state.json")
post() {
  curl -fsS -b "$demo_dir/cookies" -H "Origin: $base" -H "X-Rhythm-Session: $binding" \
    -H 'Content-Type: application/json' --data-binary @- "$base$1"
}
jq -n --argjson r "$rev" '{revision:$r,profile:{name:"Демо квеста",goal:"tone",experience:"beginner",days:[0,2,4],minutes:30}}' |
  post /api/profile > "$demo_dir/profile.json"
jq '{revision,format:"csv",requestId:"quest8-defense-1",completePlanned:false,
     content:("id,date,kind,minutes\nwalk-1," + .today + ",walking,24\n")}' "$demo_dir/profile.json" |
  post /api/import > "$demo_dir/job.json"
job=$(jq -r '.jobId' "$demo_dir/job.json")
status() { curl -fsS -b "$demo_dir/cookies" -H "X-Rhythm-Session: $binding" "$base/api/import/jobs/$job" | jq; }
status
python3 scripts/dev.py worker --once --role=relay --worker-id=demo-relay
status
python3 scripts/dev.py worker --once --role=worker --worker-id=demo-worker
status
```

На первом вызове `status` ожидается `pending`, на втором — `queued`, на последнем — `done`, `imported=1` и `processCount=1`. Для рабочего приложения `make worker` обслуживает обе роли непрерывно. В Docker Compose сервис `worker` запускается после Goose. Вариант с файловым хранилищем сохраняет прежний синхронный импорт. Для показа квеста используется PostgreSQL.

Контрольная проверка публикуемой ветки прошла на PostgreSQL 16. Успешны `go test -race`, `go vet`, `staticcheck`, 139 тестов веб-интерфейса и 10 браузерных наборов в Chrome. Отдельно выполнены команды ручного показа из этого отчёта и проверка восстановления БД квеста 7. [Протокол релизной проверки](https://github.com/Solar1ne/ritm/blob/quest-8-workout-import-outbox/docs/evidence/quest-8-2026-11-28/release-qa.json).
