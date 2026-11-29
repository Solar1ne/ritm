import CoreGraphics
import XCTest

@MainActor final class SharedDiaryTests: XCTestCase {
    private let app = XCUIApplication()
    private var diary: XCUIElement { app.webViews.firstMatch }
    private var menu: XCUIElement {
        diary.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@ OR label == %@", "все разделы", "Ещё")).firstMatch
    }

    private func launchDiary() {
        continueAfterFailure = false
        app.launchEnvironment["RHYTHM_SIMULATOR_URL"] = "http://127.0.0.1:18085"
        app.launch()
        XCTAssertTrue(menu.waitForExistence(timeout: 30), "После запуска должен открыться общий дневник")
    }

    private func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element.waitForExistence(timeout: 10), "Нет элемента \(element)", file: file, line: line)
        for _ in 0..<8 where !element.isHittable {
            // Gesture inside the scrollable content, clear of the fixed bottom tabs.
            let upwards = element.frame.midY >= diary.frame.midY
            let start = diary.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: upwards ? 0.64 : 0.32))
            let end = diary.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: upwards ? 0.32 : 0.64))
            start.press(forDuration: 0.05, thenDragTo: end)
        }
        XCTAssertTrue(element.isHittable, "Элемент недоступен для нажатия", file: file, line: line)
        element.tap()
    }

    private func openSection(tab: String, menuTitle: String) {
        let shortcut = diary.links.matching(NSPredicate(format: "label == %@", tab)).firstMatch
        if shortcut.exists && shortcut.isHittable {
            tap(shortcut)
        } else {
            tap(menu)
            let link = diary.links.matching(NSPredicate(format: "label BEGINSWITH %@", menuTitle)).firstMatch
            tap(link)
        }
    }

    private func hasText(_ value: String, file: StaticString = #filePath, line: UInt = #line) {
        let element = diary.descendants(matching: .any).matching(NSPredicate(format: "label == %@", value)).firstMatch
        XCTAssertTrue(element.waitForExistence(timeout: 10), "Ожидался текст «\(value)»", file: file, line: line)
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
            ("О Ритме", "Как работает Ритм", "Привычки, которым есть место"),
            ("PoC", "Лаборатория PoC", "Лаборатория Ритма"),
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
        let technique = diary.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Смотреть технику")).firstMatch
        tap(technique)
        hasText("Как выполнять")
        tap(diary.buttons["Ключевые кадры"])
        let frame = diary.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Кадр 2")).firstMatch
        tap(frame)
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
            tap(diary.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Ваш опыт")).firstMatch)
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
        tap(diary.buttons["8 ч"])
        tap(diary.buttons["4 · Хорошо"])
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
        hasText("8 ч")
        hasText("4/10")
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
