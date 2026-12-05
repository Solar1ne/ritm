# Картографические ресурсы

| Файлы | Источник и условия |
| --- | --- |
| `leaflet-1.9.4/` | [Leaflet 1.9.4, официальный выпуск](https://github.com/Leaflet/Leaflet/releases/tag/v1.9.4). ES-модуль, CSS и изображения взяты из [пакета npm](https://registry.npmjs.org/leaflet/-/leaflet-1.9.4.tgz), проверенного по опубликованному SHA-512. Удалена финальная ссылка на отсутствующую карту исходного кода. Текст лицензии [BSD-2-Clause](leaflet-1.9.4/LICENSE.txt) входит в поставку. |
| `world-110m.geojson` | [Natural Earth v5.1.2, страны, масштаб 1:110 млн](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_110m_admin_0_countries.geojson). 177 исходных объектов. Оставлены русские названия, точки и приоритеты подписей. Координаты округлены до сотых долей градуса. Данные находятся в [общественном достоянии](https://www.naturalearthdata.com/about/terms-of-use/). |

Уличную подложку браузер получает напрямую с `tile.openstreetmap.org` при подробном масштабе. Запрашивается только видимая область, кэшированием управляют HTTP-заголовки сервиса. На изображениях передаётся только origin приложения в Referer. [Условия использования тайлов](https://operations.osmfoundation.org/policies/tiles/) · [Атрибуция OpenStreetMap](https://www.openstreetmap.org/copyright)
