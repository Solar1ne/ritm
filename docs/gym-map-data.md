# Данные карты спортивных залов

Стартовый каталог содержит **196 залов в 42 городах**, охватывающих 35 стран и территорий на шести континентах. Для Москвы и Санкт-Петербурга сохранено по 12 залов. В России также представлены Екатеринбург, Казань, Новосибирск и Владивосток. Приложение загружает этот файл со своего сервера. Для просмотра стартовых отметок запрос к Overpass не требуется. [Каталог в JSON](../frontend/static/gyms-world.json)

**© OpenStreetMap contributors.** Каталог залов доступен по лицензии [Open Data Commons Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). При повторном использовании сохраняйте видимую атрибуцию и ссылку на лицензию. [Условия OpenStreetMap](https://www.openstreetmap.org/copyright)

## Откуда берутся отметки

1 декабря 2026 года команда взяла из OpenStreetMap именованные узлы с тегом `leisure=fitness_centre` в окрестностях выбранных городских центров. Время снимка Overpass — `2026-12-01T19:23:19Z`. Все 196 названий, координат, тегов назначения и доступных адресов дополнительно сверены по ID с основным API OpenStreetMap. [Что означает тег фитнес-центра](https://wiki.openstreetmap.org/wiki/Tag:leisure%3Dfitness_centre)

- `id` сохраняет тип и номер объекта OSM, например `node/913748052`. `source` открывает карточку именно этого объекта, включая историю правок. [Пример в Санкт-Петербурге](https://www.openstreetmap.org/node/913748052)
- `lat`, `lon` — широта и долгота узла в градусах. Точка указывает место, отмеченное картографом. Вход в здание может находиться с другой стороны.
- `name` — название на языке исходной записи. Команда добавила русские `city` и `country` для поиска. Для 101 зала заполнен `address` из двух тегов OSM — `addr:street` и `addr:housenumber`.
- Выборка охватывает несколько объектов на город. Команда отбирала залы по названию и спортивным тегам, убрала явно закрытые и частные объекты, а также площадки другого назначения. Полнота карты различается по городам. Посещение, часы работы, цены и условия входа уточняйте у клуба.

## Как обновить существующие отметки

Выполните из корня проекта с Python 3 и curl. Первая команда собирает публичные идентификаторы. Один запрос к основному API возвращает актуальные объекты. [Документация API OpenStreetMap](https://wiki.openstreetmap.org/wiki/API_v0.6)

```sh
gym_tmp=$(mktemp -d)
catalog=frontend/static/gyms-world.json
python3 - "$catalog" > "$gym_tmp/ids" <<'PY'
import json, sys
from pathlib import Path
gyms = json.loads(Path(sys.argv[1]).read_text())
print(",".join(gym["id"].split("/")[1] for gym in gyms), end="")
PY
curl --fail --show-error --silent --compressed --max-time 60 --get \
  --user-agent 'RitmGymMap/1.0 (+https://github.com/Solar1ne/ritm)' \
  --data-urlencode "nodes@$gym_tmp/ids" \
  https://api.openstreetmap.org/api/0.6/nodes.json -o "$gym_tmp/nodes.json"
```

Соберите кандидат на обновление. Отдельно проверьте различающиеся названия по одному адресу. Например, для Владимирского проспекта, 19 в Санкт-Петербурге действующее название подтверждает [сайт Crocus Fitness](https://crocusfitness.com/kontakty). При исчезновении точки, смене назначения или ограничении доступа команда укажет ID для ручной проверки. Исходный файл сохраняется до просмотра изменений.

```sh
python3 - "$catalog" "$gym_tmp/nodes.json" "$gym_tmp/gyms-world.json" <<'PY'
import json, sys
from pathlib import Path
catalog, response, candidate = map(Path, sys.argv[1:])
gyms = json.loads(catalog.read_text())
nodes = {f"node/{n['id']}": n for n in json.loads(response.read_text())["elements"]}
for gym in gyms:
    node = nodes.get(gym["id"])
    tags = node["tags"] if node else {}
    if (tags.get("leisure") != "fitness_centre" or not tags.get("name")
            or tags.get("access") in {"no", "private", "residents"}
            or any(tags.get(k) == "yes" for k in ("disused", "abandoned", "construction"))):
        raise SystemExit(f"Проверьте карточку {gym['source']}")
    gym.update(name=tags["name"], lat=node["lat"], lon=node["lon"])
    if tags.get("addr:street") and tags.get("addr:housenumber"):
        gym["address"] = tags["addr:street"] + ", " + tags["addr:housenumber"]
    else:
        gym.pop("address", None)
candidate.write_text(json.dumps(gyms, ensure_ascii=False, indent=2) + "\n")
PY
diff -u "$catalog" "$gym_tmp/gyms-world.json"
```

Просмотрите изменившиеся карточки через `source`. Проверьте город, если координаты заметно сдвинулись. После проверки перенесите изменения из файла-кандидата в каталог и обновите дату и размер выборки в этом документе.

## Как добавить город

В [Overpass Turbo](https://overpass-turbo.eu/) покажите на карте нужный квартал и выполните запрос ниже. Проверьте карточки объектов, отметки о доступе и статусе, а также положение точек в городе. Добавьте выбранные записи в JSON по существующему формату. У разных филиалов сети могут совпадать имена, уникальность проверьте по `id`.

```overpass
[out:json][timeout:20];
node["leisure"="fitness_centre"]["name"]({{bbox}});
out body;
```

## Справочник городов

Локальный поиск использует 7 342 точки из Natural Earth 1:10m Populated Places версии 5.1.2. В индексе лежат русское и латинское названия, код страны и координаты центра. Несколько совпадений показываются с указанием страны. Данные Natural Earth находятся в общественном достоянии. [Описание набора](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-populated-places/) · [Условия использования](https://www.naturalearthdata.com/about/terms-of-use/)

Сборка индекса из той же версии:

```sh
curl -fsSL https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_populated_places.geojson -o /tmp/rhythm-populated-places.geojson
python3 scripts/build-gym-cities.py /tmp/rhythm-populated-places.geojson frontend/static/gym-cities.json
```

SHA-256 исходного GeoJSON — `9b8e3de09048ef00dfc70357dbb9fa324493f214b5e0ae4daf1aa79a8d10116b`. Центр города служит отправной точкой поиска, у каждого спортивного зала свои координаты из OSM.
