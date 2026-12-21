import CoreGraphics
import XCTest

@MainActor final class SharedDiaryTests: XCTestCase {
    private let app = XCUIApplication()
    private var diary: XCUIElement { app.webViews.firstMatch }
    // WebKit exposes controls that open dialogs as Other on iOS 18.5.
    private var webElements: XCUIElementQuery { diary.descendants(matching: .any) }
    private func labeled(_ label: String) -> XCUIElement {
        webElements.matching(NSPredicate(format: "label == %@", label)).firstMatch
    }
    private var menu: XCUIElement { labeled("Ещё, все разделы") }

    private func failWithHierarchy(_ message: String, file: StaticString, line: UInt) {
        let hierarchy = XCTAttachment(string: app.debugDescription)
        hierarchy.name = "Дерево доступности — " + message
        hierarchy.lifetime = .keepAlways
        add(hierarchy)
        XCTFail(message, file: file, line: line)
    }

    private func launchDiary() {
        continueAfterFailure = false
        app.launchEnvironment["RHYTHM_SIMULATOR_URL"] = "http://127.0.0.1:18085"
        app.launch()
        if !menu.waitForExistence(timeout: 30) {
            failWithHierarchy("После запуска отсутствует меню дневника", file: #filePath, line: #line)
        }
    }

    private func tap(_ element: XCUIElement, clearOfTabs: Bool = false, file: StaticString = #filePath, line: UInt = #line) {
        guard element.waitForExistence(timeout: 10) else {
            failWithHierarchy("Элемент для нажатия не найден", file: file, line: line)
            return
        }
        // WebKit can report a control as hittable when its center sits on the fixed tab bar.
        func blockedByTabs() -> Bool {
            guard clearOfTabs, element.exists, !element.frame.isEmpty else { return false }
            return element.frame.midY > diary.frame.maxY - 120
        }
        for _ in 0..<8 where !element.isHittable || blockedByTabs() {
            // Gesture inside the scrollable content, clear of the fixed bottom tabs.
            let upwards = element.frame.midY >= diary.frame.midY
            let start = diary.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: upwards ? 0.64 : 0.32))
            let end = diary.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: upwards ? 0.32 : 0.64))
            start.press(forDuration: 0.05, thenDragTo: end)
        }
        guard element.isHittable, !blockedByTabs() else {
            failWithHierarchy("Элемент недоступен для нажатия: " + element.label, file: file, line: line)
            return
        }
        element.tap()
    }

    private func openSection(tab: String, menuTitle: String) {
        let tabBar = webElements.matching(NSPredicate(format: "label BEGINSWITH %@", "Основная навигация")).firstMatch
        let shortcut = tabBar.links.matching(NSPredicate(format: "label == %@", tab)).firstMatch
        if shortcut.exists && shortcut.isHittable {
            tap(shortcut)
        } else {
            tap(menu)
            let sections = webElements.matching(NSPredicate(format: "label BEGINSWITH %@", "Все разделы Ритма")).firstMatch
            let link = sections.links.matching(NSPredicate(format: "label BEGINSWITH %@", menuTitle)).firstMatch
            tap(link)
        }
    }

    private func hasText(_ value: String, file: StaticString = #filePath, line: UInt = #line) {
        if !labeled(value).waitForExistence(timeout: 10) {
            failWithHierarchy("Ожидался текст «\(value)»", file: file, line: line)
        }
    }

    func testAllDiarySectionsAreReachable() {
        launchDiary()
        // The overview can show the welcome screen or the saved profile.
        openSection(tab: "Сегодня", menuTitle: "Сегодня")
        let overview = diary.buttons.matching(NSPredicate(format: "label IN %@", ["Создать мой план", "Отметить день"])).firstMatch
        XCTAssertTrue(overview.waitForExistence(timeout: 10))
        let sections = [
            ("План", "План недели", "План недели"),
            ("Дневник", "Мой дневник", "Мой дневник"),
            ("Прогресс", "Прогресс", "Ваш прогресс"),
            ("Привычки", "Привычки", "Мои привычки"),
            ("Движение", "Моё движение", "Записать тренировку"),
            ("Техника", "Упражнения", "Найти упражнение"),
            ("Замеры", "Измерения", "Картина вашего самочувствия"),
            ("Питание", "Питание", "Питание в вашем ритме"),
            ("Помощник", "Помощник", "AI пока не подключён"),
            ("О Ритме", "Как работает Ритм", "Задайте свой ритм"),
            ("PoC", "Лаборатория Ритма", "Лаборатория Ритма"),
        ]
        for (tab, title, content) in sections {
            XCTContext.runActivity(named: title) { _ in
                openSection(tab: tab, menuTitle: title)
                hasText(content)
            }
        }
    }

    func testOpensSharedDiaryAndExerciseTechnique() {
        launchDiary()
        openSection(tab: "Техника", menuTitle: "Упражнения")
        let exercisePrefix = "Смотреть технику: "
        let technique = webElements.matching(NSPredicate(format: "label BEGINSWITH %@", exercisePrefix)).firstMatch
        XCTAssertTrue(technique.waitForExistence(timeout: 10))
        let exercise = technique.label.dropFirst(exercisePrefix.count)
        tap(technique)
        hasText("Как выполнять")
        tap(labeled("Ключевые кадры"))
        let framePrefix = "Кадр 2. "
        let frame = webElements.matching(NSPredicate(format: "label BEGINSWITH %@", framePrefix)).firstMatch
        XCTAssertTrue(frame.waitForExistence(timeout: 10))
        let checkpoint = frame.label.dropFirst(framePrefix.count)
        tap(frame)
        hasText("\(exercise). \(checkpoint).")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Ключевой кадр упражнения на iPhone"
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    func testProfileAndCheckInSurviveRelaunch() throws {
        launchDiary()
        openSection(tab: "План", menuTitle: "План недели")
        let settings = diary.buttons.matching(NSPredicate(format: "label IN %@", ["Настроить", "Создать мой план"])).firstMatch
        tap(settings)
        let name = diary.textFields.firstMatch
        tap(name)
        if let value = name.value as? String, value != name.placeholderValue, !value.isEmpty {
            name.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: value.count))
        }
        let uniqueName = "QA-" + UUID().uuidString.prefix(8)
        name.typeText(uniqueName)
        // Blur the keyboard before scrolling the form on smaller iPhones.
        let keyboardDone = app.toolbars.buttons.matching(NSPredicate(format: "label IN %@", ["Готово", "Done"])).firstMatch
        if keyboardDone.exists && keyboardDone.isHittable {
            tap(keyboardDone)
        } else {
            tap(labeled("Ваш опыт"))
        }
        let saveButtons = diary.buttons.matching(NSPredicate(format: "label IN %@", ["Создать мой план", "Сохранить настройки"]))
        // WebKit can expose the page's identically named button before the shared dialog.
        let formSubmit = try XCTUnwrap(saveButtons.allElementsBoundByIndex.last)
        tap(formSubmit)
        let dismissed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: name)
        XCTAssertEqual(XCTWaiter.wait(for: [dismissed], timeout: 10), .completed)
        openSection(tab: "Сегодня", menuTitle: "Сегодня")
        hasText("Привет, " + uniqueName)

        openSection(tab: "Дневник", menuTitle: "Мой дневник")
        tap(diary.buttons["Добавить отметку"].firstMatch)
        tap(labeled("8 ч"))
        tap(labeled("4 · Хорошо"))
        let saveCheckIn = diary.buttons["Сохранить отметку"]
        tap(saveCheckIn)
        let saved = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: saveCheckIn)
        XCTAssertEqual(XCTWaiter.wait(for: [saved], timeout: 10), .completed)
        hasText("Моё самочувствие")

        app.terminate()
        launchDiary()
        hasText("Привет, " + uniqueName)
        openSection(tab: "Дневник", menuTitle: "Мой дневник")
        hasText("Моё самочувствие")
        // WebKit may read the adjacent sleep and fatigue chips as one label.
        let combined = webElements.matching(NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@", "8 ч", "4/10")).firstMatch
        if !combined.exists {
            hasText("8 ч")
            hasText("4/10")
        }
        tap(diary.buttons["Изменить"].firstMatch, clearOfTabs: true)
        for label in ["8 ч", "4 · Хорошо"] {
            // The journal row also exposes «8 ч» as plain text. The saved choice is the pressed preset.
            let preset = diary.switches.matching(NSPredicate(format: "label == %@", label)).firstMatch
            let control = preset.waitForExistence(timeout: 10)
                ? preset
                : diary.buttons.matching(NSPredicate(format: "label == %@", label)).firstMatch
            XCTAssertTrue(control.waitForExistence(timeout: 2))
            let value = control.value.map { String(describing: $0) }
            XCTAssertTrue(control.isSelected || value == "1", "После открытия записи должна сохраниться отметка «\(label)»")
        }
    }

    func testAssistantAnswersWithoutAIProvider() {
        launchDiary()
        openSection(tab: "Помощник", menuTitle: "Помощник")
        hasText("AI пока не подключён")
        tap(diary.buttons["Что у меня сегодня?"])
        // A guest's first question opens profile onboarding and resumes the same question after save.
        let createProfile = diary.buttons["Создать мой план"].firstMatch
        if createProfile.waitForExistence(timeout: 2) { tap(createProfile) }
        let plan = diary.links.matching(NSPredicate(format: "label BEGINSWITH %@", "Открыть мой план")).firstMatch
        tap(plan)
        hasText("План недели")
    }
}
