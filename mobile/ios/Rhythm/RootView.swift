import RhythmCore
import SwiftUI

@MainActor struct RootView: View {
    let origin: WebOrigin
    @Environment(\.openURL) private var openURL
    @State private var session: DiaryWebSession?
    @State private var loading = true
    @State private var loadError: String?
    @State private var notice: String?
    @State private var export: DiaryExport?
    @State private var pendingExports: [DiaryExport] = []
    @State private var showingExporter = false

    var body: some View {
        ZStack {
            if let session {
                WebScreen(webView: session.webView)
                    .accessibilityHidden(loadError != nil)
            }
            if let loadError {
                ContentUnavailableView {
                    Label("Не удалось открыть Ритм", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(loadError)
                } actions: {
                    Button("Повторить") {
                        self.loadError = nil
                        loading = true
                        session?.reload()
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(.background)
            } else if loading {
                ProgressView("Открываем дневник…")
                    .padding().background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
            }
        }
        .task {
            guard session == nil else { return }
            let diary = DiaryWebSession(origin: origin, openExternal: { url in
                openURL(url) { accepted in
                    if !accepted { notice = "Не удалось открыть ссылку в браузере." }
                }
            }, onLoaded: {
                loading = false
                loadError = nil
            }, onLoadError: { message in
                loading = false
                loadError = message
            }, onExport: { file in
                pendingExports.append(file)
                presentNextExport()
            }, onExportError: { message in
                notice = "Не удалось скачать файл. " + message
            })
            session = diary
            await diary.start()
        }
        .sheet(isPresented: $showingExporter, onDismiss: {
            export?.discard()
            export = nil
            presentNextExport()
        }) {
            if let export { FileExporter(url: export.url) }
        }
        .alert("Ритм", isPresented: Binding(get: { notice != nil }, set: { if !$0 { notice = nil } })) {
            Button("Закрыть") { notice = nil }
        } message: {
            Text(notice ?? "")
        }
    }

    private func presentNextExport() {
        guard export == nil, !pendingExports.isEmpty else { return }
        export = pendingExports.removeFirst()
        showingExporter = true
    }
}
