workspace "Ритм" "Работающая веб-версия и Telegram Mini App на VPS в Астане, релиз v0.0.3." {
    model {
        athlete = person "Участник" "Планирует неделю, отмечает занятия и самочувствие, принимает следующий план."
        tg = softwareSystem "Telegram" "Клиент, WebApp SDK и Bot API." "External"
        ai = softwareSystem "DeepSeek" "По отдельному согласию обрабатывает запросы помощнику." "External"
        osm = softwareSystem "OpenStreetMap и Overpass" "Публичные тайлы и поиск залов по области." "External"
        directions = softwareSystem "Google Maps" "Открывает маршрут к выбранному залу по нажатию." "External"

        ritm = softwareSystem "Ритм" "Дневник активности и объяснимая адаптация недели." {
            web = container "Сайт и Mini App" "Показывает план и причину, принимает ввод. Один интерфейс для браузера и Telegram WebView." "HTML, CSS, JavaScript"
            edge = container "HTTPS-прокси" "Завершает TLS, применяет лимиты, передаёт запросы приложению." "Nginx"
            api = container "API и правила" "Валидирует записи, рассчитывает план, сохраняет принятые недели. Раздаёт встроенный клиент." "Go, net/http, Fx"
            db = container "База дневников" "Дневники, версии недель, связи друзей и транзакционные задания импорта." "PostgreSQL 16" "Database"
            worker = container "Воркер импорта" "Забирает задания, проверяет и применяет импорт тренировок." "Go, pgx"
            bot = container "Бот Ритма" "Обрабатывает команды и открывает Mini App." "Go, Telegram Bot API"
        }

        athlete -> ritm "Ведёт дневник и подтверждает новый план" "HTTPS"
        athlete -> tg "Открывает бота и Mini App" "Telegram"
        ritm -> tg "Предоставляет точку входа через бота" "HTTPS"
        ritm -> ai "Запрашивает дополнительный ответ помощника" "HTTPS"
        ritm -> osm "Запрашивает публичные картографические данные" "HTTPS"
        ritm -> directions "Открывает маршрут по выбору участника" "HTTPS"

        athlete -> web "Выбирает дни, записывает факт, принимает план" "Интерфейс браузера / WebView"
        web -> edge "Загружает сайт и вызывает API дневника" "HTTPS / JSON"
        edge -> api "Передаёт запросы клиента" "HTTP по loopback"
        api -> db "Читает дневник и атомарно записывает изменение" "SQL / pgx, Unix-сокет"
        worker -> db "Публикует outbox в очередь, забирает и завершает задания" "SQL / pgx, Unix-сокет"
        bot -> tg "Получает обновления и отвечает на команды" "HTTPS, long polling"
        web -> tg "Использует WebApp SDK и подписанные данные запуска" "JavaScript bridge / HTTPS"
        api -> ai "Передаёт согласованный контекст помощнику" "HTTPS / JSON"
        web -> osm "Загружает тайлы и ищет публичные залы" "HTTPS"
        web -> directions "Открывает ссылку на маршрут к залу" "HTTPS"
    }

    views {
        systemContext ritm "Context" "Роли и внешние системы рабочего веб-прототипа и Mini App." {
            include *
            autoLayout lr
        }
        container ritm "Container" "Граница Ритма, два клиентских режима, серверные процессы и внешние интерфейсы." {
            include *
            autoLayout lr
        }
        styles {
            element "Element" {
                color #ffffff
                background #26443c
            }
            element "Person" {
                shape Person
                background #233953
            }
            element "External" {
                background #636777
            }
            element "Container" {
                background #3e6457
            }
            element "Database" {
                shape Cylinder
                background #295947
            }
            relationship "Relationship" {
                color #435550
            }
        }
    }
}
