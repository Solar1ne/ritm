# Карта спортивных залов

В стартовом каталоге 377 залов в 64 городах, 35 странах и территориях. В Москве 67 залов, в Санкт-Петербурге 54, в Алматы 20, в Калининграде 14, в Астане 10. Каталог поставляется вместе с приложением. Для поиска по названию, адресу или спортивному направлению достаточно соединения с «Ритмом». [Каталог залов](../frontend/static/gyms-world.json)

## Источники и условия использования

Данные залов © участники OpenStreetMap. При распространении каталога сохраняйте атрибуцию и условия Open Database License 1.0. Каждая карточка содержит ссылку на исходный объект. [Условия OpenStreetMap](https://www.openstreetmap.org/copyright) · [Лицензия ODbL](https://opendatacommons.org/licenses/odbl/1-0/)

Первую подборку собрали 1 декабря 2026 года. Для обновления 5 декабря взяли именованные узлы `leisure=fitness_centre` из региональных выгрузок, отобрали публичные залы в разных районах и сверили все 377 объектов с основным API OpenStreetMap. Залы с тегами `access=private` и `access=no` исключены. Отбор по координатам охватывает окрестности городов. Для отдельных филиалов одной сети сохраняется собственный идентификатор. [Geofabrik, Казахстан](https://download.geofabrik.de/asia/kazakhstan.html) · [Geofabrik, Калининградская область](https://download.geofabrik.de/russia/kaliningrad.html) · [BBBike, Москва](https://download.bbbike.org/osm/bbbike/Moscow/) · [BBBike, Санкт-Петербург](https://download.bbbike.org/osm/bbbike/SanktPetersburg/)

| Сведения в карточке | Заполнено | Источник в OpenStreetMap |
| --- | ---: | --- |
| Адрес | 197 | `addr:full`, улица или населённый пункт и номер дома |
| Часы работы | 231 | `opening_hours` |
| Сайт или страница клуба | 238 | `contact:website`, `website` |
| Телефон | 216 | `contact:phone`, `phone` |
| Спортивные направления | 97 | Распознанные значения `sport` |
| Доступность на коляске | 24 | `wheelchair=yes/limited/no` |

В карточке появляются сведения, указанные для конкретного объекта. Часы показаны по местному времени клуба. В дни праздников или перед первой поездкой расписание можно уточнить по ссылке или телефону. Кнопка маршрута передаёт выбранную точку картографическому сервису после нажатия.

## Как обновить каталог

Из корня проекта выполните команды ниже. Скрипт запрашивает узлы пакетами по 100, сверяет тип места и записывает отдельный файл. При отсутствующем или закрытом объекте команда завершается ошибкой с прямой ссылкой для проверки. Предыдущий каталог остаётся доступен, пока вы проверяете изменения. [Скрипт обновления](../scripts/update-gym-catalog.mjs) · [API OpenStreetMap](https://wiki.openstreetmap.org/wiki/API_v0.6)

```sh
gym_tmp=$(mktemp -d)
catalog=frontend/static/gyms-world.json
node scripts/update-gym-catalog.mjs "$catalog" "$gym_tmp/gyms-world.json"
diff -u "$catalog" "$gym_tmp/gyms-world.json"
```

После просмотра разницы скопируйте проверенный файл и запустите тесты.

```sh
cp "$gym_tmp/gyms-world.json" "$catalog"
npm test
```

Чтобы добавить зал, внесите в рабочую копию каталога его публичный OSM ID (например, `node/7966361477`), город и страну. Передайте этот файл первым аргументом скрипта. Название, координаты, контакты и расписание будут получены из OSM. Для отбора новых мест в Overpass Turbo выберите район на карте и выполните запрос. [Overpass Turbo](https://overpass-turbo.eu/)

```overpass
[out:json][timeout:20];
node["leisure"="fitness_centre"]["name"]({{bbox}});
out body;
```

## Справочник городов

Локальный поиск использует 7 342 точки из Natural Earth 1:10m Populated Places версии 5.1.2. Для Астаны и Алматы сохранены современные названия и прежние варианты для поиска. В индексе лежат русское и латинское названия, код страны и координаты центра. Несколько совпадений показываются с указанием страны. Данные Natural Earth находятся в общественном достоянии. [Описание набора](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-populated-places/) · [Условия использования](https://www.naturalearthdata.com/about/terms-of-use/)

Сборка индекса из той же версии:

```sh
curl -fsSL https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_populated_places.geojson -o /tmp/rhythm-populated-places.geojson
python3 scripts/build-gym-cities.py /tmp/rhythm-populated-places.geojson frontend/static/gym-cities.json
```

SHA-256 исходного GeoJSON — `9b8e3de09048ef00dfc70357dbb9fa324493f214b5e0ae4daf1aa79a8d10116b`. Центр города служит отправной точкой поиска, у каждого спортивного зала свои координаты из OSM.
