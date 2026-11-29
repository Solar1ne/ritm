import SwiftUI
import RhythmCore

@main @MainActor struct RhythmApp: App {
    private let origin: WebOrigin?

    init() {
        let address = Bundle.main.object(forInfoDictionaryKey: "RhythmBaseURL") as? String ?? ""
        #if DEBUG && targetEnvironment(simulator)
        let simulatorAddress = ProcessInfo.processInfo.environment["RHYTHM_SIMULATOR_URL"] ?? address
        origin = WebOrigin(simulatorAddress, allowSimulatorLoopback: true)
        #else
        origin = WebOrigin(address)
        #endif
    }

    var body: some Scene {
        WindowGroup {
            if let origin {
                RootView(origin: origin)
            } else {
                ContentUnavailableView("Сервер Ритма не настроен", systemImage: "network.slash",
                                       description: Text("Укажите HTTPS-адрес вашего сервера в параметре сборки RHYTHM_BASE_URL."))
            }
        }
    }
}
